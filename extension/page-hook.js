(function installCianFullMapHook() {
  'use strict';

  const core = window.CianFullMapCore;
  if (!core) {
    return;
  }

  // Move settings saved under the former name once, before any of them are read.
  try {
    core.migrateLegacyStorage(window.localStorage);
  } catch (_) {}

  // The master switch lives in page localStorage so this MAIN-world hook can
  // read it before Cian bootstraps. When off, install NOTHING: no URL/history
  // cleaning, no fetch/XHR interception, no config patch and no map capture.
  try {
    if (!core.normalizeEnabled(window.localStorage.getItem(core.ENABLED_STORAGE_KEY))) {
      return;
    }
  } catch (_) {
    // If storage is unavailable, keep the extension's previous permissive
    // behaviour rather than accidentally disabling regionless prices.
  }

  const INSTALL_FLAG = '__cianFullMapHookV1';
  if (window[INSTALL_FLAG]) {
    return;
  }

  try {
    Object.defineProperty(window, INSTALL_FLAG, {
      value: true,
      configurable: false,
      enumerable: false
    });
  } catch (_) {
    window[INSTALL_FLAG] = true;
  }

  const ROOT_ATTR = 'data-cian-full-map';
  const ACTIVE_EVENT = 'cian-full-map:active';
  const STRIPPED_EVENT = 'cian-full-map:stripped';
  const FULL_VIEWPORT_COVERAGE = 0.72;
  const priceZoom = (function readPriceZoom() {
    try {
      return core.normalizePriceZoom(window.localStorage.getItem(core.PRICE_ZOOM_STORAGE_KEY));
    } catch (_) {
      return core.DEFAULT_PRICE_ZOOM;
    }
  })();
  const clusterSensitivity = (function readClusterSensitivity() {
    try {
      return core.normalizeClusterSensitivity(window.localStorage.getItem(core.CLUSTER_SENSITIVITY_STORAGE_KEY));
    } catch (_) {
      return core.DEFAULT_CLUSTER_SENSITIVITY;
    }
  })();
  const showAllPrices = (function readShowAllPrices() {
    try {
      return core.normalizeShowAllPrices(window.localStorage.getItem(core.SHOW_ALL_PRICES_STORAGE_KEY));
    } catch (_) {
      return false;
    }
  })();
  const labelScale = (function readLabelScale() {
    try {
      return core.normalizeLabelScale(window.localStorage.getItem(core.LABEL_SCALE_STORAGE_KEY));
    } catch (_) {
      return core.DEFAULT_LABEL_SCALE;
    }
  })();
  let yandexMap = null;

  // The URL center can lag behind the map: Cian shifts the map once after the
  // first render while leaving the address unchanged for a moment. Price label
  // placement must use the real map center, otherwise labels computed for the
  // old center look missing on the first load and only appear after a reload.
  function wrapYandexMaps(ymaps) {
    try {
      if (!ymaps || typeof ymaps.Map !== 'function' || ymaps.Map.__cianFullMapWrapped) {
        return;
      }

      const OriginalMap = ymaps.Map;
      function WrappedMap() {
        const instance = new OriginalMap(...arguments);
        yandexMap = instance;
        attachYandexMapActivity(instance);
        return instance;
      }
      WrappedMap.__cianFullMapWrapped = true;
      WrappedMap.prototype = OriginalMap.prototype;
      Object.setPrototypeOf(WrappedMap, OriginalMap);
      ymaps.Map = WrappedMap;
    } catch (_) {
      // Fallback: use the URL center if Yandex changes its loader internals.
    }
  }

  (function installYandexMapCapture() {
    let storedYmaps;
    try {
      Object.defineProperty(window, 'ymaps', {
        configurable: true,
        enumerable: true,
        get() {
          return storedYmaps;
        },
        set(value) {
          storedYmaps = value;
          wrapYandexMaps(value);
        }
      });
    } catch (_) {
      // Polling below still captures the constructor when the loader assigns it.
    }

    let polls = 0;
    const timer = window.setInterval(function pollYandexMaps() {
      polls += 1;
      try {
        if (window.ymaps) {
          wrapYandexMaps(window.ymaps);
        }
      } catch (_) {
        // Keep waiting for the loader.
      }
      if ((window.ymaps && window.ymaps.Map && window.ymaps.Map.__cianFullMapWrapped) || polls > 500) {
        window.clearInterval(timer);
      }
    }, 30);
  })();

  function markActive() {
    const root = document.documentElement;

    if (root) {
      root.setAttribute(ROOT_ATTR, 'active');
    } else {
      document.addEventListener('readystatechange', markActive, { once: true });
    }

    try {
      window.dispatchEvent(new Event(ACTIVE_EVENT));
    } catch (_) {
      // A page with an unusual Event implementation should not break the map.
    }
  }

  function notifyStripped(url) {
    try {
      window.dispatchEvent(new CustomEvent(STRIPPED_EVENT, { detail: { url: String(url) } }));
    } catch (_) {
      // Informational only.
    }
  }

  // declarativeNetRequest normally removes ?region= before the HTML request.
  // If the navigation rule was bypassed (e.g. an extension update on an open tab),
  // reload once with a clean URL so server-rendered state has no selected region.
  if (window.top === window) {
    const cleanStartUrl = core.cleanMapUrl(window.location.href);
    if (cleanStartUrl) {
      window.location.replace(cleanStartUrl);
      return;
    }
  }

  markActive();

  // The price-distance setting lives in Cian's SSR config. Patch the map
  // entries as soon as the page assigns window._cianConfig, before the map
  // bundle reads initialState. detailsVisiblePrecision switches Cian's own
  // detailed price balloons on at a smaller zoom instead of adding a foreign
  // label layer on top of the map.
  function patchMapConfigEntries(entries) {
    if (!Array.isArray(entries)) {
      return false;
    }

    const stateEntry = entries.find(entry => entry && entry.key === 'initialState');
    if (!stateEntry || !stateEntry.value || typeof stateEntry.value !== 'object') {
      return false;
    }

    const precision = core.getPricePrecision(priceZoom);
    if (stateEntry.value.detailsVisiblePrecision === precision) {
      return false;
    }

    stateEntry.value.detailsVisiblePrecision = precision;
    return true;
  }

  function wrapCianConfig(config) {
    if (!config || typeof config !== 'object') {
      return config;
    }

    if (config.__cianFullMapPriceConfigHooked) {
      patchMapConfigEntries(config['map-search-frontend']);
      return config;
    }

    let mapEntries = config['map-search-frontend'];
    if (Array.isArray(mapEntries)) {
      patchMapConfigEntries(mapEntries);
    }

    try {
      Object.defineProperty(config, 'map-search-frontend', {
        configurable: true,
        enumerable: true,
        get() {
          return mapEntries;
        },
        set(value) {
          mapEntries = value;
          if (Array.isArray(value)) {
            patchMapConfigEntries(value);
          }
        }
      });
      Object.defineProperty(config, '__cianFullMapPriceConfigHooked', {
        value: true,
        configurable: true,
        enumerable: false
      });
    } catch (_) {
      // The polling fallback below still patches arrays in place.
    }

    return config;
  }

  let currentCianConfig;

  function ensurePriceConfig() {
    try {
      const config = window._cianConfig;
      if (!config || typeof config !== 'object') {
        return;
      }

      if (!config.__cianFullMapPriceConfigHooked) {
        currentCianConfig = wrapCianConfig(config);
      } else {
        patchMapConfigEntries(config['map-search-frontend']);
      }
    } catch (_) {
      // A config parsing issue must never take the map down.
    }
  }

  try {
    currentCianConfig = wrapCianConfig(window._cianConfig);
    Object.defineProperty(window, '_cianConfig', {
      configurable: true,
      enumerable: true,
      get() {
        return currentCianConfig;
      },
      set(value) {
        currentCianConfig = wrapCianConfig(value);
      }
    });
  } catch (_) {
    // Another global may already have made the config non-configurable.
  }

  ensurePriceConfig();
  let priceConfigAttempts = 0;
  const priceConfigTimer = window.setInterval(function waitForPriceConfig() {
    ensurePriceConfig();
    priceConfigAttempts += 1;
    if (priceConfigAttempts > 600) {
      window.clearInterval(priceConfigTimer);
    }
  }, 20);

  // Keep Cian's SPA history free of region as well. Without this its own
  // filter events can put region back into the address bar and query state.
  // Like fetch, the methods can be wrapped later by Cian's analytics/SDK, so
  // re-wrap a replacement with a new function instead of using a getter (a
  // getter would make Cian's wrapper capture us and recurse back into it).
  const installedHistory = Object.create(null);

  function ensureHistoryGuards() {
    ['pushState', 'replaceState'].forEach(function wrapHistory(method) {
      const current = history[method];
      if (typeof current !== 'function' || current === installedHistory[method]) {
        return;
      }

      const next = current;
      const wrapper = function cianFullMapHistory(state, title, url) {
        if (url !== undefined && url !== null) {
          const cleanUrl = core.cleanMapUrl(url, window.location.href);
          if (cleanUrl !== null) {
            url = cleanUrl;
          }
        }

        return next.call(this, state, title, url);
      };

      installedHistory[method] = wrapper;

      try {
        history[method] = wrapper;
      } catch (_) {
        // History is still cleaned by normalizeCurrentLocation and the API guard.
      }
    });
  }

  ensureHistoryGuards();

  function normalizeCurrentLocation() {
    const cleanUrl = core.cleanMapUrl(window.location.href);
    if (cleanUrl === null) {
      return;
    }

    try {
      history.replaceState(history.state, '', cleanUrl);
    } catch (_) {
      // The next fetch guard still keeps the data regionless.
    }
  }

  // Capture phase matters: it cleans the address before Cian's own popstate
  // handler reads it when the visitor goes Back/Forward to an old region URL.
  window.addEventListener('popstate', normalizeCurrentLocation, true);
  window.addEventListener('hashchange', normalizeCurrentLocation, true);
  window.addEventListener('pageshow', normalizeCurrentLocation);

  let installedFetch = null;

  function parseJson(text) {
    try {
      return JSON.parse(text);
    } catch (_) {
      return null;
    }
  }

  const priceLabelPlacement = { key: null, anchors: [], zoom: null };

  function readPricingLayout(payload) {
    let mapRect = null;

    try {
      const selectors = [
        '.ymaps-2-1-79-map',
        '.ymaps-2-1-79-map-bg',
        '.ymaps-3-0-map',
        '.ymaps-3-0-map-bg'
      ];

      for (const selector of selectors) {
        const element = document.querySelector(selector);
        if (!element) {
          continue;
        }

        const rect = element.getBoundingClientRect();
        if (rect.width > 150 && rect.height > 150) {
          mapRect = { left: rect.left, top: rect.top, width: rect.width, height: rect.height };
          break;
        }
      }
    } catch (_) {
      // Fallback below.
    }

    if (!mapRect) {
      mapRect = { left: 0, top: 0, width: window.innerWidth, height: window.innerHeight };
    }

    let center = null;
    try {
      if (yandexMap && typeof yandexMap.getCenter === 'function') {
        const mapCenter = yandexMap.getCenter();
        if (Array.isArray(mapCenter) && mapCenter.length === 2
          && Number.isFinite(Number(mapCenter[0])) && Number.isFinite(Number(mapCenter[1]))) {
          center = { lat: Number(mapCenter[0]), lng: Number(mapCenter[1]) };
        }
      }
    } catch (_) {
      // Fall back to the address bar below.
    }

    if (!center) {
    try {
      const centerParam = new URL(window.location.href).searchParams.get('center');
      if (centerParam) {
        const parts = centerParam.split(',').map(Number);
        if (parts.length === 2 && parts.every(Number.isFinite)) {
          center = { lat: parts[0], lng: parts[1] };
        }
      }
    } catch (_) {
      // Fallback below.
    }
    }

    if (!center && payload && Array.isArray(payload.bbox) && payload.bbox[0]) {
      const bbox = payload.bbox[0];
      if (bbox.topLeft && bbox.bottomRight) {
        center = {
          lat: (Number(bbox.topLeft.lat) + Number(bbox.bottomRight.lat)) / 2,
          lng: (Number(bbox.topLeft.lng) + Number(bbox.bottomRight.lng)) / 2
        };
      }
    }

    return { mapRect, center };
  }

  function makePriceLabelPlacement(payload) {
    const key = core.getPriceLabelStateKey(payload);
    const layout = readPricingLayout(payload);
    const zoom = Number(payload.currentZoom !== undefined ? payload.currentZoom : payload.zoom);

    if (priceLabelPlacement.key !== key || priceLabelPlacement.zoom !== zoom) {
      priceLabelPlacement.key = key;
      priceLabelPlacement.zoom = zoom;
      priceLabelPlacement.anchors = [];
    } else if (
      core.getRequestViewportCoverage(payload, layout.center, layout.mapRect) >= FULL_VIEWPORT_COVERAGE
    ) {
      // Full-viewport cluster response (filter/zoom-precision reset): Cian
      // replaces its feature set, so old occupied label positions must not
      // suppress labels for the fresh data.
      priceLabelPlacement.anchors = [];
    }

    return {
      key,
      anchors: priceLabelPlacement.anchors,
      mapRect: layout.mapRect,
      center: layout.center,
      clusterSensitivity,
      labelScale
    };
  }

  // After the user stops moving the map, Cian can leave some densely packed
  // groups under-labelled until the next manual gesture. Two short follow-up
  // passes re-request the full viewport with a new occupancy layout, spreading
  // the extra work out instead of doing everything at once.
  const PRICE_REFINEMENT_DELAYS = [550, 1200];
  const priceRefinement = {
    generation: 0,
    timers: [],
    forcing: false,
    forcedGeneration: -1,
    watchdog: null,
    releaseTimer: null,
    lastMapSignature: ''
  };
  let cianMapStore = null;
  let lastCianStoreLookup = 0;
  let savedYandexSetBounds = null;
  let yandexSetBoundsGuardTimer = null;

  function clearPriceRefinementTimers() {
    for (const timer of priceRefinement.timers) {
      window.clearTimeout(timer);
    }
    priceRefinement.timers = [];
  }

  function priceRefinementAllowed() {
    if (priceZoom === core.DEFAULT_PRICE_ZOOM) {
      return false;
    }
    try {
      return !yandexMap || Number(yandexMap.getZoom()) >= core.getPriceLevel(priceZoom).zoom;
    } catch (_) {
      return true;
    }
  }

  function schedulePriceRefinement() {
    if (!priceRefinementAllowed()) {
      return;
    }

    clearPriceRefinementTimers();
    if (priceRefinement.watchdog) {
      window.clearTimeout(priceRefinement.watchdog);
      priceRefinement.watchdog = null;
    }
    if (priceRefinement.releaseTimer) {
      window.clearTimeout(priceRefinement.releaseTimer);
      priceRefinement.releaseTimer = null;
    }
    if (priceRefinement.forcing) {
      // A real user response arrived during a forced pass: abandon its slot
      // and restart the debounce from the new activity.
      priceRefinement.forcing = false;
    }

    priceRefinement.generation += 1;
    const generation = priceRefinement.generation;
    for (const delay of PRICE_REFINEMENT_DELAYS) {
      const timer = window.setTimeout(function runScheduledPriceRefinement() {
        runPriceRefinementPass(generation);
      }, delay);
      priceRefinement.timers.push(timer);
    }
  }

  function handleYandexMapActivity() {
    try {
      if (priceZoom === core.DEFAULT_PRICE_ZOOM || !cianMapStore || !yandexMap) {
        return;
      }
      const center = yandexMap.getCenter();
      const zoom = Number(yandexMap.getZoom());
      if (!Array.isArray(center) || center.length < 2) {
        return;
      }
      const signature = `${zoom}|${Number(center[0]).toFixed(5)}|${Number(center[1]).toFixed(5)}`;
      if (signature === priceRefinement.lastMapSignature) {
        return;
      }
      priceRefinement.lastMapSignature = signature;
      schedulePriceRefinement();
    } catch (_) {
      // Map events are an optimisation; normal response scheduling still works.
    }
  }

  function attachYandexMapActivity(instance) {
    try {
      instance.events.add('boundschange', handleYandexMapActivity);
    } catch (_) {
      // The map API may still be initialising its event manager.
    }
  }

  function findCianMapStore() {
    if (cianMapStore) {
      return cianMapStore;
    }
    const now = Date.now();
    if (now - lastCianStoreLookup < 1000) {
      return null;
    }
    lastCianStoreLookup = now;

    try {
      const seenRoots = new Set();
      const visited = new Set();
      for (const element of document.querySelectorAll('body *')) {
        for (const key of Object.keys(element)) {
          if (!key.startsWith('__reactContainer') && !key.startsWith('__reactFiber')) {
            continue;
          }
          let root = element[key];
          if (!root || visited.has(root)) {
            continue;
          }
          while (root.return) {
            root = root.return;
          }
          if (seenRoots.has(root)) {
            continue;
          }
          seenRoots.add(root);

          const stack = [root];
          while (stack.length > 0 && visited.size < 80000) {
            const fiber = stack.pop();
            if (!fiber || visited.has(fiber)) {
              continue;
            }
            visited.add(fiber);
            const props = fiber.memoizedProps;
            if (props && typeof props === 'object') {
              for (const propKey of ['store', 'reduxStore', 'value']) {
                const candidate = props[propKey];
                if (candidate && typeof candidate.getState === 'function'
                  && typeof candidate.dispatch === 'function') {
                  const state = candidate.getState();
                  if (state && state.mapBounds && state.results && state.features) {
                    cianMapStore = candidate;
                    return cianMapStore;
                  }
                }
              }
            }
            if (fiber.sibling) {
              stack.push(fiber.sibling);
            }
            if (fiber.child) {
              stack.push(fiber.child);
            }
          }
        }
      }
    } catch (_) {
      // React internals are best-effort; refinement is optional.
    }

    return cianMapStore;
  }

  function guardYandexSetBounds() {
    try {
      if (!savedYandexSetBounds && yandexMap && typeof yandexMap.setBounds === 'function') {
        savedYandexSetBounds = yandexMap.setBounds;
        yandexMap.setBounds = function cianFullMapGuardedSetBounds() {
          // Swallow only the programmatic restore triggered by our temporary
          // mapBounds dispatch below. User dragging/zooming never calls
          // setBounds, so the map stays exactly where the user left it.
          return Promise.resolve();
        };
      }
      if (yandexSetBoundsGuardTimer) {
        window.clearTimeout(yandexSetBoundsGuardTimer);
      }
      yandexSetBoundsGuardTimer = window.setTimeout(function restoreYandexSetBounds() {
        try {
          if (savedYandexSetBounds && yandexMap) {
            yandexMap.setBounds = savedYandexSetBounds;
          }
        } catch (_) {}
        savedYandexSetBounds = null;
        yandexSetBoundsGuardTimer = null;
      }, 1200);
      return true;
    } catch (_) {
      // If setBounds cannot be wrapped, cancel this pass rather than risk a snap.
      return false;
    }
  }

  function runPriceRefinementPass(generation, retry = 0) {
    if (generation !== priceRefinement.generation || !priceRefinementAllowed()) {
      return;
    }
    if (priceRefinement.forcing) {
      // The previous refinement burst is still winding down. Try the same
      // pass shortly instead of stacking a second refresh on top of it.
      if (retry < 8) {
        const timer = window.setTimeout(function retryPriceRefinement() {
          runPriceRefinementPass(generation, retry + 1);
        }, 350);
        priceRefinement.timers.push(timer);
      }
      return;
    }

    const store = findCianMapStore();
    if (!store) {
      return;
    }

    let state;
    try {
      state = store.getState();
    } catch (_) {
      return;
    }
    if (!state || !state.mapBounds || !state.results || !state.features) {
      return;
    }
    const precisionFeatures = state.features[state.mapBounds.precision];
    if (!precisionFeatures || !precisionFeatures.tiles) {
      return;
    }

    try {
      priceRefinement.forcing = true;
      priceRefinement.forcedGeneration = generation;
      try {
        const center = yandexMap.getCenter();
        priceRefinement.lastMapSignature = `${Number(yandexMap.getZoom())}|${Number(center[0]).toFixed(5)}|${Number(center[1]).toFixed(5)}`;
      } catch (_) {
        // A same-bounds event will be ignored by signature comparison below.
      }
      if (priceRefinement.watchdog) {
        window.clearTimeout(priceRefinement.watchdog);
      }
      priceRefinement.watchdog = window.setTimeout(function releaseStuckRefinement() {
        if (priceRefinement.forcedGeneration === generation && priceRefinement.forcing) {
          priceRefinement.forcing = false;
        }
      }, 3000);

      // Delete only the tile-cache keys in Cian's mutable state. Visible
      // features (pins, clusters, price labels, counts) stay untouched, so
      // nothing disappears while the fresh full-viewport request is in
      // flight. Cian's next fetchClusters effect sees every visible tile as
      // missing and reloads them; the response merges into the same features.
      const tileCache = precisionFeatures.tiles;
      for (const tileKey of Object.keys(tileCache)) {
        delete tileCache[tileKey];
      }
      if (Object.keys(tileCache).length > 0) {
        // A frozen/observable state can ignore deletes: skip rather than
        // clearing visible markers through a synthetic reducer action.
        priceRefinement.forcing = false;
        return;
      }

      // Build the replacement mapBounds from the map's CURRENT viewport, not
      // from the lagging Redux snapshot. MapBoundsUpdater will react to a new
      // store object by calling map.setBounds(...); for this short window that
      // method is guarded (see guardYandexSetBounds) so the restore call is a
      // no-op. The map therefore stays at the viewport the user is dragging
      // to, even if they keep moving during refinement.
      let actualZoom = null;
      let actualCenter = null;
      let actualBounds = null;
      try {
        actualZoom = Number(yandexMap.getZoom());
        actualCenter = yandexMap.getCenter();
        actualBounds = yandexMap.getBounds();
      } catch (_) {
        // Cancel below if the map API is unavailable.
      }
      if (!Number.isFinite(actualZoom) || !Array.isArray(actualCenter) || actualCenter.length < 2
        || !Array.isArray(actualBounds) || actualBounds.length < 2) {
        priceRefinement.forcing = false;
        return;
      }
      if (!guardYandexSetBounds()) {
        priceRefinement.forcing = false;
        return;
      }
      priceRefinement.lastMapSignature = `${actualZoom}|${Number(actualCenter[0]).toFixed(5)}|${Number(actualCenter[1]).toFixed(5)}`;
      store.dispatch({
        type: 'mapBounds/changed',
        payload: {
          zoom: actualZoom,
          precision: core.zoomPrecisionBucket(actualZoom),
          center: Array.isArray(actualCenter) ? actualCenter.slice() : actualCenter,
          bounds: Array.isArray(actualBounds)
            ? actualBounds.map(pair => (Array.isArray(pair) ? pair.slice() : pair))
            : actualBounds
        }
      });
    } catch (_) {
      priceRefinement.forcing = false;
    }
  }

  function annotateRefinementPlan(plan) {
    if (!plan) {
      return;
    }
    if (priceRefinement.forcing && priceRefinement.forcedGeneration === priceRefinement.generation) {
      plan.isRefinement = true;
      plan.refinementGeneration = priceRefinement.generation;
    }
  }

  function finishPriceRefinementPlan(plan) {
    if (plan && plan.isRefinement && plan.refinementGeneration === priceRefinement.forcedGeneration) {
      if (priceRefinement.watchdog) {
        window.clearTimeout(priceRefinement.watchdog);
        priceRefinement.watchdog = null;
      }
      if (priceRefinement.releaseTimer) {
        window.clearTimeout(priceRefinement.releaseTimer);
      }
      // Keep the burst marked for half a second after the last response. A
      // same-bounds update from Cian can schedule one trailing request; it
      // must belong to this refinement and must not start another cycle.
      priceRefinement.releaseTimer = window.setTimeout(function finishPriceRefinementBurst() {
        if (priceRefinement.forcedGeneration === plan.refinementGeneration) {
          priceRefinement.forcing = false;
          priceRefinement.releaseTimer = null;
        }
      }, 500);
    }
  }

  function makeResponsePlan(requestUrl, payload) {
    if (
      !payload ||
      !core.isClusterRequest(requestUrl) ||
      (!core.shouldThinClusterPrices(payload, priceZoom)
        && !core.shouldPromotePeaPrices(payload, priceZoom))
    ) {
      return null;
    }

    const plan = { payload, requestUrl };
    annotateRefinementPlan(plan);
    return plan;
  }

  async function thinResponsePrices(response, plan) {
    try {
      if (!response || !response.ok) {
        return response;
      }

      const contentType = (response.headers.get('content-type') || '').toLowerCase();
      if (contentType && !contentType.includes('json')) {
        return response;
      }

      const data = await response.clone().json();
      const placement = makePriceLabelPlacement(plan.payload);
      let packed;
      if (showAllPrices) {
        const converted = core.promoteAllPriceLabels(data);
        packed = { changed: converted.changed, anchors: [], selectedCount: converted.count };
      } else {
        packed = core.shouldThinClusterPrices(plan.payload, priceZoom)
          ? core.packPriceLabels(data, plan.payload, placement)
          : core.promotePeaPrices(data, plan.payload, placement);
      }
      if (placement.key === priceLabelPlacement.key) {
        priceLabelPlacement.anchors = packed.anchors;
      }

      if (!packed.changed) {
        return response;
      }

      const headers = new Headers(response.headers);
      headers.delete('content-length');
      headers.delete('content-encoding');
      headers.delete('etag');
      const nextResponse = new Response(JSON.stringify(data), {
        status: response.status,
        statusText: response.statusText,
        headers
      });
      // Cian's response wrapper calls new URL(response.url). A Response made
      // with the constructor has an empty url; restore the real request URL.
      try {
        Object.defineProperty(nextResponse, 'url', { value: plan.requestUrl, configurable: true });
      } catch (_) {
        // Best effort: Cian's wrapper uses response.url when constructing its model.
      }
      return nextResponse;
    } catch (_) {
      // If Cian changes its response shape, keep its original response intact.
      return response;
    }
  }

  function fetchWithResponsePlan(nextFetch, input, init, responsePlan) {
    const promise = nextFetch.call(window, input, init);
    if (!responsePlan) {
      return promise;
    }

    return promise.then(async response => {
      try {
        return await thinResponsePrices(response, responsePlan);
      } finally {
        finishPriceRefinementPlan(responsePlan);
        if (response && response.ok && !responsePlan.isRefinement) {
          schedulePriceRefinement();
        }
      }
    }, error => {
      finishPriceRefinementPlan(responsePlan);
      throw error;
    });
  }

  function makeFetchWrapper(nextFetch) {
    return function cianFullMapFetch(input, init) {
      let responsePlan = null;

      try {
        const requestUrl = input instanceof Request
          ? input.url
          : (typeof input === 'string' || input instanceof URL ? String(input) : '');

        if (requestUrl && init && typeof init.body === 'string') {
          const cleanBody = core.sanitizeRequestJson(init.body, requestUrl);

          if (cleanBody !== null) {
            init = Object.assign({}, init, { body: cleanBody });
            notifyStripped(requestUrl);
          }

          responsePlan = makeResponsePlan(requestUrl, parseJson(init.body));
        } else if (
          typeof Request !== 'undefined' &&
          input instanceof Request &&
          input.method !== 'GET' &&
          input.method !== 'HEAD' &&
          !(init && init.body !== undefined)
        ) {
          // Cian's http client currently sends a Request object. Clone its
          // JSON body and pass a clean Request down the SDK's native fast path.
          return (async function fetchWithCleanRequestBody() {
            try {
              const rawBody = await input.clone().text();
              const cleanBody = core.sanitizeRequestJson(rawBody, input.url);
              let nextInput = input;
              let nextInit = init;
              let payloadText = rawBody;

              if (cleanBody !== null) {
                const baseRequest = new Request(input, init);
                nextInput = new Request(baseRequest, { body: cleanBody });
                nextInit = undefined;
                payloadText = cleanBody;
                notifyStripped(input.url);
              }

              const plan = makeResponsePlan(input.url, parseJson(payloadText));
              return fetchWithResponsePlan(nextFetch, nextInput, nextInit, plan);
            } catch (_) {
              // Fall through to the original request untouched.
            }

            return nextFetch.call(window, input, init);
          })();
        }
      } catch (_) {
        // Never break a site request because of the guard.
      }

      return fetchWithResponsePlan(nextFetch, input, init, responsePlan);
    };
  }

  // Cian installs its own fetch wrapper after our document_start script. The
  // wrapper uses a different (native) path for fetch(Request) calls, which is
  // exactly how its http client sends map JSON bodies. Re-wrap any replacement
  // so the outermost guard sees Request bodies before that fast path does.
  // A fresh wrapper is created for each replacement (never the same function),
  // so wrapping a wrapper captured by Cian cannot recurse.
  function installFetchGuardAccessor(nextFetch) {
    installedFetch = makeFetchWrapper(nextFetch);

    try {
      // A setter gives us the exact moment a Cian SDK installs its wrapper.
      // We immediately create a fresh outer wrapper, so code that reads
      // window.fetch right after the assignment can never capture the old
      // wrapper and bypass Request-body sanitising / far-mode thinning.
      Object.defineProperty(window, 'fetch', {
        configurable: true,
        enumerable: true,
        get() {
          return installedFetch;
        },
        set(value) {
          if (typeof value === 'function') {
            installedFetch = makeFetchWrapper(value);
          }
        }
      });
    } catch (_) {
      window.fetch = installedFetch;
    }
  }

  function ensureFetchGuard() {
    ensureHistoryGuards();

    const currentFetch = window.fetch;
    if (typeof currentFetch !== 'function' || currentFetch === installedFetch) {
      return;
    }

    // Fallback for a replacement via Object.defineProperty or an environment
    // where the accessor above could not be installed.
    installFetchGuardAccessor(currentFetch);
  }

  installFetchGuardAccessor(window.fetch);

  // Keep the check cheap but present: Cian's SDKs can replace fetch after
  // DOMContentLoaded and on lazy-loaded microfrontends too.
  window.setInterval(ensureFetchGuard, 150);

  // Same-origin code in this bundle uses fetch, but cover XHR too in case
  // Cian migrates an endpoint to XMLHttpRequest.
  if (typeof XMLHttpRequest !== 'undefined') {
    const xhrProto = XMLHttpRequest.prototype;
    const nativeOpen = xhrProto.open;
    const nativeSend = xhrProto.send;

    xhrProto.open = function cianFullMapXhrOpen(method, url) {
      try {
        this.__cianFullMapUrl = String(url);
      } catch (_) {
        // Ignore exotic XHR-like objects.
      }

      return nativeOpen.apply(this, arguments);
    };

    xhrProto.send = function cianFullMapXhrSend(body) {
      try {
        if (typeof body === 'string' && this.__cianFullMapUrl) {
          const cleanBody = core.sanitizeRequestJson(body, this.__cianFullMapUrl);
          if (cleanBody !== null) {
            body = cleanBody;
            notifyStripped(this.__cianFullMapUrl);
          }
        }
      } catch (_) {
        // The original XHR path remains authoritative.
      }

      return nativeSend.call(this, body);
    };
  }
})();
