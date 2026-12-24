(function initCianFullMapCore(root, factory) {
  'use strict';

  const api = factory();

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
    return;
  }

  try {
    Object.defineProperty(root, 'CianFullMapCore', {
      value: api,
      configurable: true,
      enumerable: false
    });
  } catch (_) {
    root.CianFullMapCore = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCore() {
  'use strict';

  const MAP_PATH = /^\/map\/?$/;
  const CIAN_HOST = /(^|\.)cian\.ru$/i;
  // search-offers, search-offers-index, search-offers-index-map, search-offers-map, ...
  const SEARCH_API_PATH = /^\/search-offers(?:\/|-)/;
  const CLUSTERS_PATH = /\/get-clusters-for-map\/?$/;
  const DEFAULT_BASE = 'https://www.cian.ru/';
  const ENABLED_STORAGE_KEY = 'cianFullMap.enabled';
  const PRICE_ZOOM_STORAGE_KEY = 'cianFullMap.priceZoom';
  const DEFAULT_PRICE_ZOOM = 9;
  const FAR_PRICE_ZOOM = 11;
  const PRICE_DISTANCE_LEVELS = Object.freeze([
    Object.freeze({ zoom: 9, precision: 9, title: 'Стандарт', hint: 'Цены с масштаба 9 — как в Циан' }),
    Object.freeze({ zoom: FAR_PRICE_ZOOM, precision: 6, title: 'Далеко', hint: 'Цены с масштаба 11 — видно больше районов' }),
    Object.freeze({ zoom: 4, precision: 3, title: 'Вся Россия', hint: 'Цены с масштаба 4 — на обзоре всей страны' })
  ]);
  const PRICE_DISTANCE_ZOOMS = Object.freeze(PRICE_DISTANCE_LEVELS.map(level => level.zoom));
  const CLUSTER_SENSITIVITY_STORAGE_KEY = 'cianFullMap.clusterSensitivity';
  const DEFAULT_CLUSTER_SENSITIVITY = 80;
  const CLUSTER_SENSITIVITY_LEVELS = Object.freeze([
    Object.freeze({ limit: 30, title: '30 групп', hint: 'До 30 самых крупных групп — меньше ценников' }),
    Object.freeze({ limit: 80, title: '80 групп', hint: 'До 80 самых крупных групп' }),
    Object.freeze({ limit: 160, title: '160 групп', hint: 'До 160 самых крупных групп' }),
    Object.freeze({ limit: 200, title: '200 групп', hint: 'До 200 самых крупных групп' }),
    Object.freeze({ limit: 240, title: '240 групп', hint: 'До 240 самых крупных групп — больше ценников' })
  ]);
  const SHOW_ALL_PRICES_STORAGE_KEY = 'cianFullMap.showAllPrices';
  const LABEL_SCALE_STORAGE_KEY = 'cianFullMap.labelScale';
  const DEFAULT_LABEL_SCALE = 100;
  const LABEL_SCALE_LEVELS = Object.freeze([100, 85, 70, 55]);
  // Approximate footprint of one native Cian price balloon in CSS pixels.
  // The packer greedily fills free screen space with these rectangles instead
  // of using a coarse geographic grid (which left whole city districts empty).
  const PRICE_LABEL_LAYOUT = Object.freeze({
    width: 132,
    height: 40,
    gap: 5,
    edgePadding: 5,
    maxLabels: 260
  });

  function parseUrl(raw, base) {
    try {
      return new URL(String(raw), base || DEFAULT_BASE);
    } catch (_) {
      return null;
    }
  }

  // Settings were stored under the old cianAllRegions.* prefix before the
  // extension was renamed. Copy them once without overwriting newer values.
  function migrateLegacyStorage(storage) {
    if (!storage || typeof storage.getItem !== 'function' || typeof storage.setItem !== 'function') {
      return false;
    }

    const keys = [
      ENABLED_STORAGE_KEY,
      PRICE_ZOOM_STORAGE_KEY,
      CLUSTER_SENSITIVITY_STORAGE_KEY,
      SHOW_ALL_PRICES_STORAGE_KEY,
      LABEL_SCALE_STORAGE_KEY
    ];
    const currentPrefix = 'cianFullMap.';
    const legacyPrefix = 'cianAllRegions.';
    let migrated = false;

    for (const key of keys) {
      try {
        const legacyKey = legacyPrefix + key.slice(currentPrefix.length);
        const legacyValue = storage.getItem(legacyKey);
        if (legacyValue === null || legacyValue === undefined) {
          continue;
        }
        if (storage.getItem(key) === null) {
          storage.setItem(key, legacyValue);
        }
        migrated = true;
        if (typeof storage.removeItem === 'function') {
          storage.removeItem(legacyKey);
        }
      } catch (_) {
        // Keep the legacy value if this browser refuses one of the writes.
      }
    }

    return migrated;
  }

  /**
   * Returns a region-free URL only for a Cian map URL that actually has
   * a `region` query parameter. Returns null when no rewrite is needed.
   */
  function cleanMapUrl(rawUrl, baseUrl) {
    const url = parseUrl(rawUrl, baseUrl);

    if (!url || !CIAN_HOST.test(url.hostname) || !MAP_PATH.test(url.pathname)) {
      return null;
    }

    if (!url.searchParams.has('region')) {
      return null;
    }

    url.searchParams.delete('region');
    return url.href;
  }

  function isCianSearchApi(rawUrl) {
    const url = parseUrl(rawUrl);
    return Boolean(url && CIAN_HOST.test(url.hostname) && SEARCH_API_PATH.test(url.pathname));
  }

  function isClusterRequest(rawUrl) {
    const url = parseUrl(rawUrl);
    return Boolean(url && CLUSTERS_PATH.test(url.pathname));
  }

  /**
   * Removes jsonQuery.region from a Cian search API JSON body.
   *
   * Region-specific viewport requests (ones that have a bbox) become
   * country-wide viewport requests. Cian's special "relocate to region"
   * request has no bbox; leaving it alone avoids a worldwide bbox response
   * if the visitor uses Cian's own region picker after the extension loaded.
   *
   * Returns the rewritten JSON string, or null when nothing was changed.
   */
  function sanitizeRequestJson(body, requestUrl) {
    if (typeof body !== 'string' || !isCianSearchApi(requestUrl)) {
      return null;
    }

    let payload;
    try {
      payload = JSON.parse(body);
    } catch (_) {
      return null;
    }

    if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
      return null;
    }

    const jsonQuery = payload.jsonQuery;
    if (!jsonQuery || typeof jsonQuery !== 'object' || Array.isArray(jsonQuery)) {
      return null;
    }

    if (!Object.prototype.hasOwnProperty.call(jsonQuery, 'region')) {
      return null;
    }

    const hasViewport = Array.isArray(payload.bbox) && payload.bbox.length > 0;
    if (isClusterRequest(requestUrl) && !hasViewport) {
      // updateBounds request caused by picking a region / geo filter: keep it valid.
      return null;
    }

    delete jsonQuery.region;
    return JSON.stringify(payload);
  }

  function normalizePriceZoom(raw) {
    if (raw === null || raw === undefined || raw === '') {
      return DEFAULT_PRICE_ZOOM;
    }
    const zoom = Number(raw);
    if (PRICE_DISTANCE_ZOOMS.includes(zoom)) {
      return zoom;
    }
    // Old versions had more far levels (8/6/4). Keep such users in the
    // remaining far mode instead of silently dropping back to Standard.
    return Number.isFinite(zoom) && zoom < 9
      ? FAR_PRICE_ZOOM
      : DEFAULT_PRICE_ZOOM;
  }

  function normalizeEnabled(raw) {
    // Enabled by default. Only an explicit false-like value switches the
    // whole extension off; corrupted/missing storage must not disable it.
    return !(raw === false || raw === 0 || raw === '0' || raw === 'false');
  }

  function getPriceLevel(raw) {
    const zoom = normalizePriceZoom(raw);
    return PRICE_DISTANCE_LEVELS.find(level => level.zoom === zoom);
  }

  function getPricePrecision(raw) {
    return getPriceLevel(raw).precision;
  }

  function normalizeClusterSensitivity(raw) {
    const limit = Number(raw);
    return CLUSTER_SENSITIVITY_LEVELS.some(level => level.limit === limit)
      ? limit
      : DEFAULT_CLUSTER_SENSITIVITY;
  }

  function getClusterSensitivityLevel(raw) {
    const limit = normalizeClusterSensitivity(raw);
    return CLUSTER_SENSITIVITY_LEVELS.find(level => level.limit === limit);
  }

  function normalizeShowAllPrices(raw) {
    return raw === true || raw === 1 || raw === '1' || raw === 'true';
  }

  function normalizeLabelScale(raw) {
    const percent = Number(raw);
    return LABEL_SCALE_LEVELS.includes(percent) ? percent : DEFAULT_LABEL_SCALE;
  }

  function getPriceLabelLayout(placement) {
    const scale = normalizeLabelScale(placement && placement.labelScale) / 100;
    if (scale === 1) {
      return PRICE_LABEL_LAYOUT;
    }
    return {
      ...PRICE_LABEL_LAYOUT,
      width: Math.round(PRICE_LABEL_LAYOUT.width * scale),
      height: Math.round(PRICE_LABEL_LAYOUT.height * scale)
    };
  }

  /**
   * Converts the current Cian map view (center=lat,lng & zoom=N) to a Yandex
   * Maps URL: ll is its center in lng,lat order, z is the same base zoom, and
   * pt puts a placemark on the exact center that the visitor was viewing.
   * Returns null when the page URL has no valid view coordinates.
   */
  function buildYandexMapsUrl(locationHref) {
    let url;
    try {
      url = new URL(String(locationHref));
    } catch (_) {
      return null;
    }

    const center = url.searchParams.get('center');
    const zoomRaw = url.searchParams.get('zoom');
    if (!center || zoomRaw === null) {
      return null;
    }

    const parts = center.split(',').map(Number);
    const lat = parts[0];
    const lng = parts[1];
    const zoom = Number(zoomRaw);
    if (
      parts.length !== 2
      || !Number.isFinite(lat)
      || !Number.isFinite(lng)
      || !Number.isFinite(zoom)
      || Math.abs(lat) > 85.05112878
      || Math.abs(lng) > 180
    ) {
      return null;
    }

    const z = Math.max(0, Math.min(21, Math.round(zoom)));
    const ll = `${lng},${lat}`;
    const params = new URLSearchParams({ ll, z: String(z), pt: `${ll},pm2rdm` });
    return `https://yandex.ru/maps/?${params.toString()}`;
  }

  /**
   * Cian reads detailsVisiblePrecision from its SSR initialState at boot. It is
   * the minimum zoom-precision bucket at which detailed price balloons are
   * enabled for normal map clusters. Lowering it lets the native Cian layout
   * draw prices at a smaller (farther-out) zoom; default 9 keeps native order.
   */
  function patchMapConfig(rawConfig, rawPriceZoom) {
    const entries = rawConfig && rawConfig['map-search-frontend'];

    if (!Array.isArray(entries)) {
      return false;
    }

    const stateEntry = entries.find(entry => entry && entry.key === 'initialState');
    if (!stateEntry || !stateEntry.value || typeof stateEntry.value !== 'object') {
      return false;
    }

    const precision = getPricePrecision(rawPriceZoom);
    if (stateEntry.value.detailsVisiblePrecision === precision) {
      return false;
    }

    stateEntry.value.detailsVisiblePrecision = precision;
    return true;
  }

  /**
   * Far modes (farther than "Стандарт") use native detailed balloons below zoom
   * 15 too. Thin labels in those responses so the map stays readable.
   */
  function shouldThinClusterPrices(payload, rawPriceZoom) {
    const level = getPriceLevel(rawPriceZoom);
    if (level.precision === 9) {
      return false;
    }

    if (!payload || !Array.isArray(payload.bbox) || payload.bbox.length === 0) {
      return false;
    }

    const zoom = Number(payload.currentZoom !== undefined ? payload.currentZoom : payload.zoom);
    return Number.isFinite(zoom) && zoom >= level.zoom && zoom < 15;
  }

  /**
   * At zoom 15+ Cian normally switches to detailed pins, but some clusters
   * inside a residential complex keep pinType "peas" and never receive a
   * balloon. In far modes those groups are promoted selectively instead.
   */
  function shouldPromotePeaPrices(payload, rawPriceZoom) {
    if (normalizePriceZoom(rawPriceZoom) === DEFAULT_PRICE_ZOOM) {
      return false;
    }

    if (!payload || !Array.isArray(payload.bbox) || payload.bbox.length === 0) {
      return false;
    }

    const zoom = Number(payload.currentZoom !== undefined ? payload.currentZoom : payload.zoom);
    return Number.isFinite(zoom) && zoom >= 15;
  }

  function zoomPrecisionBucket(zoom) {
    const rounded = Math.round(Number(zoom) || 0);
    if (rounded <= 5) return 3;
    if (rounded <= 7) return 4;
    if (rounded <= 10) return 5;
    if (rounded <= 12) return 6;
    if (rounded <= 14) return 7;
    return 9;
  }

  function stableSerialize(value) {
    if (Array.isArray(value)) {
      return `[${value.map(stableSerialize).join(',')}]`;
    }
    if (value && typeof value === 'object') {
      return `{${Object.keys(value).sort().map(key => `${JSON.stringify(key)}:${stableSerialize(value[key])}`).join(',')}}`;
    }
    return JSON.stringify(value);
  }

  /**
   * A placement state (occupied label anchors) is valid for one search query
   * and one zoom precision bucket: Cian keeps tiles cached at that granularity.
   */
  function getPriceLabelStateKey(requestPayload) {
    const zoom = Number(requestPayload && (requestPayload.currentZoom !== undefined
      ? requestPayload.currentZoom
      : requestPayload.zoom));
    return `${zoomPrecisionBucket(zoom)}|${stableSerialize(requestPayload && requestPayload.jsonQuery || null)}`;
  }

  function projectLatLngToWorld(lat, lng, zoom) {
    const safeLat = Math.max(-85.05112878, Math.min(85.05112878, lat));
    const world = 256 * Math.pow(2, Math.max(0, Math.min(20, zoom)));
    const sinLat = Math.sin(safeLat * Math.PI / 180);
    return {
      x: (lng + 180) / 360 * world,
      y: (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * world
    };
  }

  /**
   * Estimated native price-balloon rectangle for a pin at lat/lng. Coordinates
   * are CSS pixels in the same viewport as mapRect (getBoundingClientRect).
   */
  function getPriceLabelRect(lat, lng, zoom, center, mapRect, layout = PRICE_LABEL_LAYOUT) {
    if (!center || !mapRect) {
      return null;
    }

    const centerWorld = projectLatLngToWorld(center.lat, center.lng, zoom);
    const pinWorld = projectLatLngToWorld(lat, lng, zoom);
    const px = mapRect.left + mapRect.width / 2 + (pinWorld.x - centerWorld.x);
    const py = mapRect.top + mapRect.height / 2 + (pinWorld.y - centerWorld.y);

    return {
      left: px - layout.width / 2,
      right: px + layout.width / 2,
      top: py - layout.gap - layout.height,
      bottom: py - layout.gap,
      px,
      py
    };
  }

  function priceLabelRectsOverlap(first, second) {
    return first.left < second.right && first.right > second.left
      && first.top < second.bottom && first.bottom > second.top;
  }

  function isPriceLabelInsideMap(rect, mapRect, edgePadding) {
    return rect.left >= mapRect.left + edgePadding
      && rect.right <= mapRect.left + mapRect.width - edgePadding
      && rect.top >= mapRect.top + edgePadding
      && rect.bottom <= mapRect.top + mapRect.height - edgePadding;
  }

  /**
   * Share of the visible map area covered by the request bbox (0..1).
   * Cian sends a full-viewport bbox after filter/precision resets (clean=true),
   * and a narrower missing-tiles strip when panning incrementally. The label
   * placement cache must be restarted on a full-viewport response, otherwise
   * occupied positions from a previous search can hide all new price labels.
   */
  function getRequestViewportCoverage(requestPayload, center, mapRect) {
    const bbox = requestPayload && Array.isArray(requestPayload.bbox) ? requestPayload.bbox[0] : null;
    if (!bbox || !bbox.topLeft || !bbox.bottomRight || !center || !mapRect) {
      return 0;
    }

    const zoom = Number(requestPayload.currentZoom !== undefined ? requestPayload.currentZoom : requestPayload.zoom);
    if (!Number.isFinite(zoom)) {
      return 0;
    }

    const northWest = getPriceLabelRect(bbox.topLeft.lat, bbox.topLeft.lng, zoom, center, mapRect);
    const southEast = getPriceLabelRect(bbox.bottomRight.lat, bbox.bottomRight.lng, zoom, center, mapRect);
    if (!northWest || !southEast) {
      return 0;
    }

    const left = Math.min(northWest.px, southEast.px);
    const right = Math.max(northWest.px, southEast.px);
    const top = Math.min(northWest.py, southEast.py);
    const bottom = Math.max(northWest.py, southEast.py);
    const overlapWidth = Math.max(0, Math.min(right, mapRect.left + mapRect.width) - Math.max(left, mapRect.left));
    const overlapHeight = Math.max(0, Math.min(bottom, mapRect.top + mapRect.height) - Math.max(top, mapRect.top));
    const mapArea = mapRect.width * mapRect.height;
    return mapArea > 0 ? Math.min(1, overlapWidth * overlapHeight / mapArea) : 0;
  }

  /**
   * Greedy screen-space packing of native Cian price balloons.
   *
   * Candidates are tried by descending cluster count. A candidate keeps its
   * minPrice (and therefore gets a native Cian price label) only when its
   * estimated rectangle is inside the map and does not intersect an already
   * placed or previously occupied label. This fills all free room around large
   * groups instead of limiting the map to one label per coarse grid cell.
   *
   * Every other candidate loses minPrice in place, so its pin remains visible
   * as a dot without an overlapping balloon. The returned anchors list is kept
   * by page-hook across responses and passed back in placement.anchors.
   */
  function packPriceLabels(data, requestPayload, placement) {
    const existingAnchors = placement && Array.isArray(placement.anchors) ? placement.anchors : [];
    const unchanged = { changed: false, anchors: existingAnchors.slice(), selectedCount: 0 };

    if (!data || typeof data !== 'object' || !requestPayload || !placement) {
      return unchanged;
    }

    const zoom = Number(requestPayload.currentZoom !== undefined ? requestPayload.currentZoom : requestPayload.zoom);
    const { center, mapRect } = placement;
    if (!Number.isFinite(zoom) || !center || !mapRect) {
      return unchanged;
    }
    const layout = getPriceLabelLayout(placement);

    const anchorRects = existingAnchors
      .map(anchor => ({ anchor, rect: getPriceLabelRect(anchor.lat, anchor.lng, zoom, center, mapRect, layout) }))
      .filter(item => item.rect);
    const mapBoundsRect = {
      left: mapRect.left,
      right: mapRect.left + mapRect.width,
      top: mapRect.top,
      bottom: mapRect.top + mapRect.height
    };
    // After long panning sessions anchors far behind the screen would slow
    // down every following response. Keep only anchors near the current map.
    const anchorMarginX = layout.width * 2;
    const anchorMarginY = layout.height * 3;
    const anchorBoundsRect = {
      left: mapRect.left - anchorMarginX,
      right: mapRect.left + mapRect.width + anchorMarginX,
      top: mapRect.top - anchorMarginY,
      bottom: mapRect.top + mapRect.height + anchorMarginY
    };
    const activeAnchorRects = anchorRects.filter(item => priceLabelRectsOverlap(item.rect, anchorBoundsRect));
    let activeAnchors = activeAnchorRects.map(item => item.anchor);
    let occupied = activeAnchorRects.map(item => item.rect);
    let visibleOccupiedCount = occupied.filter(rect => priceLabelRectsOverlap(rect, mapBoundsRect)).length;

    const candidates = [];
    const clusterSensitivity = normalizeClusterSensitivity(placement.clusterSensitivity);
    let order = 0;

    for (const key of ['extended', 'filtered']) {
      const clusters = data[key];
      if (!Array.isArray(clusters)) {
        continue;
      }

      for (const cluster of clusters) {
        if (!cluster || !cluster.coordinates || !(Number(cluster.minPrice) > 0)) {
          continue;
        }

        const lat = Number(cluster.coordinates.lat);
        const lng = Number(cluster.coordinates.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          continue;
        }

        candidates.push({
          cluster,
          lat,
          lng,
          count: Number(cluster.count) || 0,
          order: order++
        });
      }
    }

    if (candidates.length === 0) {
      return unchanged;
    }

    // A fresh response can contain features that were winners in a previous
    // placement (for example after panning away and back). Release those old
    // anchors before re-evaluating, otherwise the feature collides with its
    // own previous label and is stripped forever.
    const retainedAnchorRects = activeAnchorRects.filter(item => !candidates.some(candidate => (
      Math.abs(Number(item.anchor.lat) - candidate.lat) < 0.000001
      && Math.abs(Number(item.anchor.lng) - candidate.lng) < 0.000001
    )));
    if (retainedAnchorRects.length !== activeAnchorRects.length) {
      activeAnchors = retainedAnchorRects.map(item => item.anchor);
      occupied = retainedAnchorRects.map(item => item.rect);
      visibleOccupiedCount = occupied.filter(rect => priceLabelRectsOverlap(rect, mapBoundsRect)).length;
    }

    candidates.sort((first, second) => second.count - first.count || first.order - second.order);

    // The slider limits how many price labels (picked from the largest groups
    // first) may be placed: 80 (maximum), 30, 20, 12 or only the top 6.
    // Keep scanning smaller groups when a large one is off-screen or its
    // label collides with an already placed label.
    const labelBudget = Math.min(PRICE_LABEL_LAYOUT.maxLabels, clusterSensitivity);

    const winners = new Set();
    const chosenAnchors = [];

    for (const candidate of candidates) {
      if (visibleOccupiedCount + chosenAnchors.length >= labelBudget) {
        break;
      }

      const rect = getPriceLabelRect(candidate.lat, candidate.lng, zoom, center, mapRect, layout);
      if (!rect || !isPriceLabelInsideMap(rect, mapRect, layout.edgePadding)) {
        continue;
      }

      if (occupied.some(other => priceLabelRectsOverlap(rect, other))) {
        continue;
      }

      winners.add(candidate.cluster);
      occupied.push(rect);
      chosenAnchors.push({ lat: candidate.lat, lng: candidate.lng });
    }

    let changed = false;
    for (const candidate of candidates) {
      if (!winners.has(candidate.cluster)) {
        delete candidate.cluster.minPrice;
        changed = true;
      } else if (isPeaCluster(candidate.cluster)) {
        // A pea pin ignores minPrice in Cian's BalloonManager. Winners become
        // detailed so the selected price is actually shown as a balloon.
        promotePeaCluster(candidate.cluster);
        changed = true;
      }
    }

    return {
      changed,
      anchors: activeAnchors.concat(chosenAnchors),
      selectedCount: chosenAnchors.length
    };
  }

  function isPeaCluster(cluster) {
    return Boolean(cluster && (cluster.pinType === 'peas' || cluster.type === 'peas'));
  }

  function promotePeaCluster(cluster) {
    if (cluster.pinType === 'peas') {
      cluster.pinType = 'detailed';
    }
    if (cluster.type === 'peas') {
      cluster.type = 'detailed';
    }
  }

  /**
   * At high zoom Cian marks clusters inside a residential complex as
   * pinType: 'peas'. Its own BalloonManager intentionally skips every 'peas'
   * feature, so even a cluster with minPrice stays an unlabeled green dot.
   * Far modes promote only the groups that fit the same collision layout to
   * the native detailed pin type, which lets Cian draw its normal price
   * balloon. Nothing is removed from the response here: all existing dots and
   * native labels stay, we only add labels to the selected pea groups.
   */
  function promotePeaPrices(data, requestPayload, placement) {
    const existingAnchors = placement && Array.isArray(placement.anchors) ? placement.anchors : [];
    const unchanged = { changed: false, anchors: existingAnchors.slice(), selectedCount: 0 };

    if (!data || typeof data !== 'object' || !requestPayload || !placement) {
      return unchanged;
    }

    const zoom = Number(requestPayload.currentZoom !== undefined ? requestPayload.currentZoom : requestPayload.zoom);
    const { center, mapRect } = placement;
    if (!Number.isFinite(zoom) || !center || !mapRect) {
      return unchanged;
    }
    const layout = getPriceLabelLayout(placement);

    const anchorRects = existingAnchors
      .map(anchor => ({ anchor, rect: getPriceLabelRect(anchor.lat, anchor.lng, zoom, center, mapRect, layout) }))
      .filter(item => item.rect);
    const mapBoundsRect = {
      left: mapRect.left,
      right: mapRect.left + mapRect.width,
      top: mapRect.top,
      bottom: mapRect.top + mapRect.height
    };
    const anchorBoundsRect = {
      left: mapRect.left - layout.width * 2,
      right: mapRect.left + mapRect.width + layout.width * 2,
      top: mapRect.top - layout.height * 3,
      bottom: mapRect.top + mapRect.height + layout.height * 3
    };
    const activeAnchorRects = anchorRects.filter(item => priceLabelRectsOverlap(item.rect, anchorBoundsRect));
    let activeAnchors = activeAnchorRects.map(item => item.anchor);
    let occupied = activeAnchorRects.map(item => item.rect);
    let visibleOccupiedCount = occupied.filter(rect => priceLabelRectsOverlap(rect, mapBoundsRect)).length;

    const candidates = [];
    let order = 0;
    for (const key of ['extended', 'filtered']) {
      const clusters = data[key];
      if (!Array.isArray(clusters)) {
        continue;
      }
      for (const cluster of clusters) {
        if (!cluster || !cluster.coordinates || !(Number(cluster.minPrice) > 0) || cluster.isPulsedGlow) {
          continue;
        }
        const lat = Number(cluster.coordinates.lat);
        const lng = Number(cluster.coordinates.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
          continue;
        }

        if (!isPeaCluster(cluster)) {
          // Native non-pea labels are left untouched. We intentionally do not
          // reserve their rectangles: after zooming/returning Cian merges old
          // and new features and over-reserving stale native boxes used to
          // hide most freshly promoted labels. Slight overlap is acceptable.
          continue;
        }

        candidates.push({
          cluster,
          lat,
          lng,
          count: Number(cluster.count) || 0,
          order: order++
        });
      }
    }

    if (candidates.length === 0) {
      return unchanged;
    }

    // Same as packPriceLabels: a feature resent by the server must be free to
    // win a price label again rather than colliding with its old anchor.
    const retainedAnchorRects = activeAnchorRects.filter(item => !candidates.some(candidate => (
      Math.abs(Number(item.anchor.lat) - candidate.lat) < 0.000001
      && Math.abs(Number(item.anchor.lng) - candidate.lng) < 0.000001
    )));
    activeAnchors = retainedAnchorRects.map(item => item.anchor);
    occupied = retainedAnchorRects.map(item => item.rect);
    visibleOccupiedCount = retainedAnchorRects
      .filter(item => priceLabelRectsOverlap(item.rect, mapBoundsRect)).length;

    candidates.sort((first, second) => second.count - first.count || first.order - second.order);
    const clusterSensitivity = normalizeClusterSensitivity(placement.clusterSensitivity);
    const labelBudget = Math.min(PRICE_LABEL_LAYOUT.maxLabels, clusterSensitivity);
    const chosenAnchors = [];

    for (const candidate of candidates) {
      if (visibleOccupiedCount + chosenAnchors.length >= labelBudget) {
        break;
      }
      const rect = getPriceLabelRect(candidate.lat, candidate.lng, zoom, center, mapRect, layout);
      if (!rect || !isPriceLabelInsideMap(rect, mapRect, layout.edgePadding)) {
        continue;
      }
      if (occupied.some(other => priceLabelRectsOverlap(rect, other))) {
        continue;
      }
      promotePeaCluster(candidate.cluster);
      occupied.push(rect);
      chosenAnchors.push({ lat: candidate.lat, lng: candidate.lng });
    }

    return {
      changed: chosenAnchors.length > 0,
      anchors: activeAnchors.concat(chosenAnchors),
      selectedCount: chosenAnchors.length
    };
  }

  /**
   * "All prices" mode: do not choose winners and do not check collisions.
   * Every returned group keeps its minPrice, and every priced pea group is
   * converted to a detailed pin so its price balloon is actually drawn.
   * Overlaps are expected; the caller may also reduce the CSS label scale.
   */
  function promoteAllPriceLabels(data) {
    if (!data || typeof data !== 'object') {
      return { changed: false, count: 0 };
    }
    let changed = false;
    let count = 0;
    for (const key of ['extended', 'filtered']) {
      const clusters = data[key];
      if (!Array.isArray(clusters)) {
        continue;
      }
      for (const cluster of clusters) {
        if (!cluster || !cluster.coordinates || !(Number(cluster.minPrice) > 0)) {
          continue;
        }
        if (isPeaCluster(cluster)) {
          promotePeaCluster(cluster);
          changed = true;
          count += 1;
        }
      }
    }
    return { changed, count };
  }

  return Object.freeze({
    MAP_PATH,
    CIAN_HOST,
    ENABLED_STORAGE_KEY,
    PRICE_ZOOM_STORAGE_KEY,
    DEFAULT_PRICE_ZOOM,
    PRICE_DISTANCE_LEVELS,
    PRICE_DISTANCE_ZOOMS,
    CLUSTER_SENSITIVITY_STORAGE_KEY,
    DEFAULT_CLUSTER_SENSITIVITY,
    CLUSTER_SENSITIVITY_LEVELS,
    SHOW_ALL_PRICES_STORAGE_KEY,
    LABEL_SCALE_STORAGE_KEY,
    DEFAULT_LABEL_SCALE,
    LABEL_SCALE_LEVELS,
    migrateLegacyStorage,
    cleanMapUrl,
    isCianSearchApi,
    isClusterRequest,
    sanitizeRequestJson,
    normalizePriceZoom,
    normalizeEnabled,
    getPriceLevel,
    getPricePrecision,
    normalizeClusterSensitivity,
    getClusterSensitivityLevel,
    normalizeShowAllPrices,
    normalizeLabelScale,
    getPriceLabelLayout,
    buildYandexMapsUrl,
    patchMapConfig,
    shouldThinClusterPrices,
    shouldPromotePeaPrices,
    zoomPrecisionBucket,
    getPriceLabelStateKey,
    getPriceLabelRect,
    getRequestViewportCoverage,
    packPriceLabels,
    promotePeaPrices,
    promoteAllPriceLabels
  });
});
