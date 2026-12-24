import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = path.join(root, 'extension');
const core = require(path.join(extensionDir, 'shared', 'core.js'));

const manifest = JSON.parse(fs.readFileSync(path.join(extensionDir, 'manifest.json'), 'utf8'));
const rules = JSON.parse(fs.readFileSync(path.join(extensionDir, 'rules.json'), 'utf8'));

let passed = 0;
let failed = 0;

function test(name, fn) {
  try {
    fn();
    passed += 1;
    console.log(`  PASS  ${name}`);
  } catch (error) {
    failed += 1;
    console.error(`  FAIL  ${name}`);
    console.error(String(error.stack || error));
  }
}

function applyDnrRule(url) {
  for (const rule of rules) {
    const match = new RegExp(rule.condition.regexFilter).exec(url);
    if (!match) {
      continue;
    }

    return rule.action.redirect.regexSubstitution.replace(/\\(\d)/g, (_, digit) => match[Number(digit)] || '');
  }

  return null;
}

console.log('\nCianFullMap — static tests\n');

test('manifest is a minimal MV3 extension', () => {
  assert.equal(manifest.manifest_version, 3);
  assert.equal(manifest.name, 'CianFullMap');
  assert.equal(manifest.short_name, 'CianFullMap');
  assert.equal(manifest.action.default_title, 'CianFullMap');
  assert.deepEqual(manifest.permissions, ['declarativeNetRequest', 'storage']);
  assert.deepEqual(manifest.host_permissions, ['https://*.cian.ru/*']);
  assert.equal(manifest.background.service_worker, 'background.js');
  assert.ok(manifest.content_scripts.some(script => script.world === 'MAIN'));
  assert.ok(manifest.declarative_net_request.rule_resources[0].enabled);
});

test('manifest injects the page hook and the compact price control', () => {
  assert.equal(manifest.content_scripts.length, 2);
  assert.deepEqual(manifest.content_scripts[0].js, ['shared/core.js', 'page-hook.js']);
  assert.equal(manifest.content_scripts[0].world, 'MAIN');
  assert.deepEqual(manifest.content_scripts[1].js, ['shared/core.js', 'content/price-control.js']);
  assert.equal(fs.existsSync(path.join(extensionDir, 'content', 'status.js')), false);
});

test('every file referenced by the manifest exists', () => {
  const referenced = new Set([
    ...Object.values(manifest.icons),
    manifest.action.default_popup,
    manifest.background.service_worker,
    ...Object.values(manifest.action.default_icon),
    ...manifest.content_scripts.flatMap(script => script.js)
  ]);

  for (const resource of rules) {
    assert.ok(resource);
  }

  for (const relative of referenced) {
    assert.ok(fs.existsSync(path.join(extensionDir, relative)), `Missing manifest asset: ${relative}`);
  }
});

test('extension icons have the declared PNG dimensions', () => {
  for (const size of [16, 32, 48, 128]) {
    const file = path.join(extensionDir, 'icons', `icon${size}.png`);
    const png = fs.readFileSync(file);
    assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10]);
    assert.equal(png.readUInt32BE(16), size);
    assert.equal(png.readUInt32BE(20), size);
  }
});

test('cleanMapUrl removes only the region query parameter', () => {
  assert.equal(
    core.cleanMapUrl('https://www.cian.ru/map/?center=55.7%2C49.1&deal_type=sale&region=1&zoom=11'),
    'https://www.cian.ru/map/?center=55.7%2C49.1&deal_type=sale&zoom=11'
  );
  assert.equal(
    core.cleanMapUrl('https://www.cian.ru/map/?region=4777&room1=1&zoom=10'),
    'https://www.cian.ru/map/?room1=1&zoom=10'
  );
  assert.equal(core.cleanMapUrl('https://www.cian.ru/map/?room1=1&region=4777'), 'https://www.cian.ru/map/?room1=1');
  assert.equal(core.cleanMapUrl('https://www.cian.ru/map/?region=4777'), 'https://www.cian.ru/map/');
  assert.equal(core.cleanMapUrl('https://cian.ru/map/?region=4777&zoom=9#layer'), 'https://cian.ru/map/?zoom=9#layer');
});

test('cleanMapUrl supports relative history URLs', () => {
  assert.equal(
    core.cleanMapUrl('?center=55.7%2C37.6&region=1&zoom=11', 'https://www.cian.ru/map/'),
    'https://www.cian.ru/map/?center=55.7%2C37.6&zoom=11'
  );
  assert.equal(
    core.cleanMapUrl('/map/?region=4593', 'https://www.cian.ru/map/?zoom=8'),
    'https://www.cian.ru/map/'
  );
});

test('cleanMapUrl leaves unrelated pages, hosts and queries alone', () => {
  assert.equal(core.cleanMapUrl('https://www.cian.ru/map/?zoom=11'), null);
  assert.equal(core.cleanMapUrl('https://www.cian.ru/cat.php?region=1'), null);
  assert.equal(core.cleanMapUrl('https://www.cian.ru/map-novostroyki/?region=1'), null);
  assert.equal(core.cleanMapUrl('https://example.com/map/?region=1'), null);
  assert.equal(core.cleanMapUrl('not a url'), null);
});

const REGION = { type: 'terms', value: [4777] };

test('sanitizeRequestJson removes region from a viewport cluster request', () => {
  const original = {
    zoom: 11,
    currentZoom: 11,
    bbox: [{ bottomRight: { lat: 55.5, lng: 49.7 }, topLeft: { lat: 55.9, lng: 48.5 } }],
    jsonQuery: {
      _type: 'flatsale',
      engine_version: { type: 'term', value: 2 },
      room: { type: 'terms', value: [1] },
      region: REGION
    },
    extended: true,
    subdomain: 'www'
  };
  const cleaned = JSON.parse(
    core.sanitizeRequestJson(JSON.stringify(original), 'https://api.cian.ru/search-offers-index-map/v1/get-clusters-for-map/')
  );

  assert.equal(cleaned.jsonQuery.region, undefined);
  assert.deepEqual(cleaned.jsonQuery.room, original.jsonQuery.room);
  assert.deepEqual(cleaned.jsonQuery.engine_version, original.jsonQuery.engine_version);
  assert.deepEqual(cleaned.bbox, original.bbox);
  assert.equal(cleaned.zoom, 11);
});

test('sanitizeRequestJson removes region from get-meta without requiring bbox', () => {
  const body = JSON.stringify({
    jsonQuery: { _type: 'flatsale', engine_version: { type: 'term', value: 2 }, region: REGION }
  });
  const cleaned = JSON.parse(
    core.sanitizeRequestJson(body, 'https://api.cian.ru/search-offers-index/v2/get-meta/')
  );

  assert.equal(cleaned.jsonQuery.region, undefined);
});

test('sanitizeRequestJson keeps region on a no-bbox updateBounds cluster call', () => {
  const body = JSON.stringify({
    currentZoom: 11,
    jsonQuery: { _type: 'flatsale', engine_version: { type: 'term', value: 2 }, region: REGION },
    extended: false,
    subdomain: 'www'
  });

  assert.equal(
    core.sanitizeRequestJson(body, 'https://api.cian.ru/search-offers-index-map/v1/get-clusters-for-map/'),
    null
  );
});

test('sanitizeRequestJson returns null when nothing needs changing', () => {
  const noRegion = JSON.stringify({ jsonQuery: { _type: 'flatsale', room: { type: 'terms', value: [2] } } });

  assert.equal(core.sanitizeRequestJson(noRegion, 'https://api.cian.ru/search-offers-index/v2/get-meta/'), null);
  assert.equal(core.sanitizeRequestJson('not json', 'https://api.cian.ru/search-offers-index/v2/get-meta/'), null);
  assert.equal(
    core.sanitizeRequestJson(JSON.stringify({ jsonQuery: { region: REGION } }), 'https://example.com/search-offers-index/v2/get-meta/'),
    null
  );
});

test('DNR rule 1 removes a region parameter that is followed by another parameter', () => {
  assert.equal(
    applyDnrRule('https://www.cian.ru/map/?center=55.7963%2C49.1082&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=11'),
    'https://www.cian.ru/map/?center=55.7963%2C49.1082&deal_type=sale&engine_version=2&offer_type=flat&zoom=11'
  );
  assert.equal(
    applyDnrRule('https://www.cian.ru/map/?region=1&zoom=11'),
    'https://www.cian.ru/map/?zoom=11'
  );
  assert.equal(
    applyDnrRule('https://cian.ru/map/?room1=1&region=4593&zoom=9'),
    'https://cian.ru/map/?room1=1&zoom=9'
  );
});

test('DNR rule 2 removes a trailing region parameter', () => {
  assert.equal(
    applyDnrRule('https://www.cian.ru/map/?center=55.79%2C49.1&deal_type=sale&region=4777'),
    'https://www.cian.ru/map/?center=55.79%2C49.1&deal_type=sale'
  );
  assert.equal(applyDnrRule('https://www.cian.ru/map/?region=4777'), 'https://www.cian.ru/map/');
});

test('DNR rules do not touch non-map pages or non-region parameters', () => {
  assert.equal(applyDnrRule('https://www.cian.ru/cat.php?deal_type=sale&region=1'), null);
  assert.equal(applyDnrRule('https://www.cian.ru/map/?center=55.7%2C37.6&zoom=11'), null);
  assert.equal(applyDnrRule('https://www.cian.ru/map-novostroyki?region=1'), null);
  assert.equal(applyDnrRule('https://www.cian.ru/map-novostroyki/?region=1'), null);
  assert.equal(applyDnrRule('https://example.com/map/?region=1'), null);
});

test('DNR uses only main-frame GET redirects with unique ids', () => {
  assert.equal(new Set(rules.map(rule => rule.id)).size, rules.length);

  for (const rule of rules) {
    assert.equal(rule.action.type, 'redirect');
    assert.deepEqual(rule.condition.resourceTypes, ['main_frame']);
    assert.deepEqual(rule.condition.requestMethods, ['get']);
    assert.ok(rule.priority > 0);
  }
});

test('price distance presets map to Cian zoom-precision buckets', () => {
  assert.deepEqual(core.PRICE_DISTANCE_LEVELS.map(level => level.zoom), [9, 11, 4]);
  assert.deepEqual(core.PRICE_DISTANCE_LEVELS.map(level => level.title), ['Стандарт', 'Далеко', 'Вся Россия']);
  assert.equal(core.normalizePriceZoom('11'), 11);
  assert.equal(core.normalizePriceZoom('8'), 11);
  assert.equal(core.normalizePriceZoom('6'), 11);
  assert.equal(core.normalizePriceZoom('4'), 4);
  assert.equal(core.normalizePriceZoom('999'), 9);
  assert.equal(core.normalizePriceZoom(null), 9);
  assert.equal(core.getPricePrecision(9), 9);
  assert.equal(core.getPricePrecision(11), 6);
  assert.equal(core.getPricePrecision(4), 3);
  assert.equal(core.getPriceLevel('8').title, 'Далеко');
  assert.equal(core.getPriceLevel('11').hint, 'Цены с масштаба 11 — видно больше районов');
  assert.equal(core.getPriceLevel('4').title, 'Вся Россия');
  assert.equal(core.getPriceLevel('4').hint, 'Цены с масштаба 4 — на обзоре всей страны');
});

test('master switch is enabled by default and only explicit off values disable it', () => {
  assert.equal(core.normalizeEnabled(null), true);
  assert.equal(core.normalizeEnabled(undefined), true);
  assert.equal(core.normalizeEnabled('1'), true);
  assert.equal(core.normalizeEnabled(''), true);
  assert.equal(core.normalizeEnabled('0'), false);
  assert.equal(core.normalizeEnabled(0), false);
  assert.equal(core.normalizeEnabled(false), false);
  assert.equal(core.normalizeEnabled('false'), false);
  assert.equal(core.ENABLED_STORAGE_KEY, 'cianFullMap.enabled');
});

test('legacy settings keys migrate without overwriting new values', () => {
  const memory = new Map([
    ['cianAllRegions.enabled', '0'],
    ['cianAllRegions.priceZoom', '4'],
    ['cianAllRegions.clusterSensitivity', '160'],
    ['cianAllRegions.showAllPrices', '1'],
    ['cianAllRegions.labelScale', '70'],
    ['cianFullMap.priceZoom', '11']
  ]);
  const storage = {
    getItem(key) { return memory.has(key) ? memory.get(key) : null; },
    setItem(key, value) { memory.set(key, String(value)); },
    removeItem(key) { memory.delete(key); }
  };

  assert.equal(core.migrateLegacyStorage(storage), true);
  assert.equal(storage.getItem('cianFullMap.enabled'), '0');
  assert.equal(storage.getItem('cianFullMap.priceZoom'), '11');
  assert.equal(storage.getItem('cianFullMap.clusterSensitivity'), '160');
  assert.equal(storage.getItem('cianFullMap.showAllPrices'), '1');
  assert.equal(storage.getItem('cianFullMap.labelScale'), '70');
  for (const key of ['enabled', 'priceZoom', 'clusterSensitivity', 'showAllPrices', 'labelScale']) {
    assert.equal(storage.getItem(`cianAllRegions.${key}`), null);
  }
  assert.equal(core.migrateLegacyStorage(storage), false);
  assert.equal(core.migrateLegacyStorage(null), false);
});

test('master switch disables DNR through the background and stops the page hook early', () => {
  const background = fs.readFileSync(path.join(extensionDir, 'background.js'), 'utf8');
  assert.match(background, /updateEnabledRulesets/);
  assert.match(background, /regionless_map_navigation/);
  assert.match(background, /cianFullMap\.enabled/);
  const pageHook = fs.readFileSync(path.join(extensionDir, 'page-hook.js'), 'utf8');
  const earlyReturn = pageHook.indexOf('core.normalizeEnabled(window.localStorage.getItem(core.ENABLED_STORAGE_KEY))');
  assert.ok(earlyReturn > 0);
  assert.ok(earlyReturn < pageHook.indexOf('const INSTALL_FLAG'));
  const content = fs.readFileSync(path.join(extensionDir, 'content', 'price-control.js'), 'utf8');
  assert.match(content, /cian-full-map:set-enabled/);
  assert.match(content, /ci-power/);
});

test('patchMapConfig lowers detailsVisiblePrecision before the map boots', () => {
  const config = {
    'map-search-frontend': [{ key: 'initialState', value: { detailsVisiblePrecision: 9 } }]
  };
  const state = config['map-search-frontend'][0].value;

  assert.equal(core.patchMapConfig(config, '11'), true);
  assert.equal(state.detailsVisiblePrecision, 6);
  assert.equal(core.patchMapConfig(config, '11'), false);
  assert.equal(core.patchMapConfig(config, '8'), false);
  assert.equal(state.detailsVisiblePrecision, 6);
  assert.equal(core.patchMapConfig(config, '4'), true);
  assert.equal(state.detailsVisiblePrecision, 3);
  assert.equal(core.patchMapConfig(config, '4'), false);
  assert.equal(core.patchMapConfig(config, '8'), true);
  assert.equal(state.detailsVisiblePrecision, 6);
  assert.equal(core.patchMapConfig(config, '9'), true);
  assert.equal(state.detailsVisiblePrecision, 9);
  assert.equal(core.patchMapConfig(null, '11'), false);
  assert.equal(core.patchMapConfig({}, '11'), false);
});

test('buildYandexMapsUrl transfers current center, zoom and a center pin', () => {
  assert.equal(
    core.buildYandexMapsUrl('https://www.cian.ru/map/?center=55.7963%2C49.1082&zoom=11&region=1'),
    'https://yandex.ru/maps/?ll=49.1082%2C55.7963&z=11&pt=49.1082%2C55.7963%2Cpm2rdm'
  );
  assert.equal(
    core.buildYandexMapsUrl('https://www.cian.ru/map/?center=43.5855%2C39.7231&zoom=6.4'),
    'https://yandex.ru/maps/?ll=39.7231%2C43.5855&z=6&pt=39.7231%2C43.5855%2Cpm2rdm'
  );
  assert.match(core.buildYandexMapsUrl('https://www.cian.ru/map/?center=55.7%2C37.6&zoom=99'), /[?&]z=21(?:&|$)/);
  assert.equal(core.buildYandexMapsUrl('https://www.cian.ru/map/?zoom=11'), null);
  assert.equal(core.buildYandexMapsUrl('https://www.cian.ru/map/?center=not-a-center&zoom=11'), null);
  assert.equal(core.buildYandexMapsUrl('https://www.cian.ru/map/?center=55.7%2C37.6&zoom=nope'), null);
  assert.equal(core.buildYandexMapsUrl('not a url'), null);
});

test('cluster sensitivity levels limit how many largest groups get prices', () => {
  assert.deepEqual(core.CLUSTER_SENSITIVITY_LEVELS.map(level => level.limit), [30, 80, 160, 200, 240]);
  assert.equal(core.normalizeClusterSensitivity('160'), 160);
  assert.equal(core.normalizeClusterSensitivity('17'), 80);
  assert.equal(core.normalizeClusterSensitivity(null), 80);
  assert.equal(core.getClusterSensitivityLevel(240).title, '240 групп');
});

test('far-mode thinning applies only to allowed zoom range of the far preset', () => {
  const bbox = [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }];
  const payload = { zoom: 11, currentZoom: 11, bbox };

  assert.equal(core.shouldThinClusterPrices(payload, '9'), false);
  assert.equal(core.shouldThinClusterPrices(payload, '11'), true);
  assert.equal(core.shouldThinClusterPrices({ ...payload, currentZoom: 8, zoom: 8 }, '11'), false);
  assert.equal(core.shouldThinClusterPrices({ ...payload, currentZoom: 15 }, '11'), false);
  assert.equal(core.shouldThinClusterPrices({ ...payload, bbox: undefined }, '11'), false);
  assert.equal(core.shouldThinClusterPrices(null, '11'), false);
  const russia = { ...payload, zoom: 4, currentZoom: 4 };
  assert.equal(core.shouldThinClusterPrices(russia, '4'), true);
  assert.equal(core.shouldThinClusterPrices({ ...russia, zoom: 3, currentZoom: 3 }, '4'), false);
  assert.equal(core.shouldThinClusterPrices(russia, '9'), false);
});

test('price label geometry centers a balloon above its pin', () => {
  const mapRect = { left: 0, top: 0, width: 1440, height: 900 };
  const rect = core.getPriceLabelRect(55.75, 37.62, 8, { lat: 55.75, lng: 37.62 }, mapRect);
  assert.equal(Math.round(rect.px), 720);
  assert.equal(Math.round(rect.py), 450);
  assert.equal(Math.round(rect.left), 654);
  assert.equal(Math.round(rect.right), 786);
  assert.equal(Math.round(rect.top), 405);
  assert.equal(Math.round(rect.bottom), 445);
});

test('price-label state key follows query and precision bucket', () => {
  const queryA = { engine_version: { type: 'term', value: 2 }, room: { type: 'terms', value: [1] } };
  const queryB = { room: { type: 'terms', value: [1] }, engine_version: { type: 'term', value: 2 } };
  const queryC = { engine_version: { type: 'term', value: 2 }, room: { type: 'terms', value: [2] } };

  assert.equal(core.getPriceLabelStateKey({ currentZoom: 8, jsonQuery: queryA }), core.getPriceLabelStateKey({ currentZoom: 10, jsonQuery: queryB }));
  assert.notEqual(core.getPriceLabelStateKey({ currentZoom: 10, jsonQuery: queryA }), core.getPriceLabelStateKey({ currentZoom: 11, jsonQuery: queryA }));
  assert.notEqual(core.getPriceLabelStateKey({ currentZoom: 8, jsonQuery: queryA }), core.getPriceLabelStateKey({ currentZoom: 8, jsonQuery: queryC }));
});

test('packPriceLabels fills free room, prefers larger groups and keeps dots for losers', () => {
  const data = {
    filtered: [
      { coordinates: { lat: 55.75, lng: 37.62 }, count: 5, minPrice: 5000000 },
      { coordinates: { lat: 55.751, lng: 37.621 }, count: 9, minPrice: 6000000 },
      { coordinates: { lat: 55.75, lng: 39.27 }, count: 2, minPrice: 1000000 },
      { coordinates: { lat: 54.80, lng: 37.62 }, count: 3, minPrice: 2000000 }
    ]
  };
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 }
  };

  const packed = core.packPriceLabels(data, payload, placement);
  assert.equal(packed.changed, true);
  assert.equal(packed.selectedCount, 3);
  assert.equal(packed.anchors.length, 3);
  assert.equal(data.filtered[0].minPrice, undefined);
  assert.equal(data.filtered[0].count, 5);
  assert.equal(data.filtered[0].coordinates.lat, 55.75);
  assert.equal(data.filtered[1].minPrice, 6000000);
  assert.equal(data.filtered[2].minPrice, 1000000);
  assert.equal(data.filtered[3].minPrice, 2000000);
});

test('packPriceLabels respects previously occupied labels and the visible map edge', () => {
  const data = {
    filtered: [
      { coordinates: { lat: 55.75, lng: 39.27 }, count: 20, minPrice: 1000000 },
      { coordinates: { lat: 55.75, lng: 41.0 }, count: 2, minPrice: 2000000 },
      { coordinates: { lat: 55.75, lng: 30.0 }, count: 99, minPrice: 3000000 }
    ]
  };
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [{ lat: 55.75, lng: 39.29 }, { lat: 10, lng: 10 }],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 }
  };

  const packed = core.packPriceLabels(data, payload, placement);
  assert.equal(packed.changed, true);
  assert.equal(data.filtered[0].minPrice, undefined, 'overlapping occupied anchor must keep its space reserved');
  assert.equal(data.filtered[1].minPrice, 2000000, 'free on-screen space must receive another label');
  assert.equal(data.filtered[2].minPrice, undefined, 'off-screen candidate must not keep a label');
  assert.equal(packed.anchors.length, 2);
  assert.deepEqual(packed.anchors[0], { lat: 55.75, lng: 39.29 });
});

test('packPriceLabels leaves an unpriced response untouched', () => {
  const data = { filtered: [{ coordinates: { lat: 55.75, lng: 37.62 }, count: 5 }] };
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [{ lat: 55.0, lng: 38.0 }],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 }
  };

  const packed = core.packPriceLabels(data, payload, placement);
  assert.equal(packed.changed, false);
  assert.equal(packed.selectedCount, 0);
  assert.deepEqual(packed.anchors, placement.anchors);
});

test('packPriceLabels limits labels to the chosen number of largest groups', () => {
  const coordinates = [];
  const counts = [];
  const latitudes = [-20, -10, 0, 10, 20];
  const longitudes = [-21, -15, -9, -3, 3, 9, 15, 21];
  for (let row = 0; row < latitudes.length; row += 1) {
    for (let column = 0; column < longitudes.length; column += 1) {
      coordinates.push({ lat: latitudes[row], lng: longitudes[column] });
      counts.push((row * longitudes.length + column + 1) * 10);
    }
  }
  const makeData = () => ({
    filtered: coordinates.map((point, index) => ({
      coordinates: point,
      count: counts[index],
      minPrice: 1000000 * (index + 1)
    }))
  });
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const base = {
    anchors: [],
    center: { lat: 0, lng: 0 },
    mapRect: { left: 0, top: 0, width: 8000, height: 8000 }
  };

  const allGroups = makeData();
  assert.equal(core.packPriceLabels(allGroups, payload, { ...base, clusterSensitivity: 240 }).selectedCount, 40);

  const topThirty = makeData();
  const packed = core.packPriceLabels(topThirty, payload, { ...base, clusterSensitivity: 30 });
  assert.equal(packed.selectedCount, 30);
  assert.equal(packed.anchors.length, 30);
  for (let index = 0; index < 10; index += 1) {
    assert.equal(topThirty.filtered[index].minPrice, undefined);
  }
  for (let index = 10; index < 40; index += 1) {
    assert.ok(topThirty.filtered[index].minPrice > 0);
  }
});

test('packPriceLabels turns winning pea clusters into detailed priced pins', () => {
  const data = {
    filtered: [
      { coordinates: { lat: 55.75, lng: 37.62 }, count: 9, minPrice: 6000000, pinType: 'peas' },
      { coordinates: { lat: 55.7501, lng: 37.6201 }, count: 2, minPrice: 5000000, pinType: 'peas' },
      { coordinates: { lat: 55.75, lng: 39.27 }, count: 3, minPrice: 1000000, pinType: 'peas' }
    ]
  };
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 },
    clusterSensitivity: 80
  };

  const packed = core.packPriceLabels(data, payload, placement);
  assert.equal(packed.selectedCount, 2);
  assert.equal(data.filtered[0].pinType, 'detailed');
  assert.equal(data.filtered[0].minPrice, 6000000);
  assert.equal(data.filtered[1].pinType, 'peas');
  assert.equal(data.filtered[1].minPrice, undefined);
  assert.equal(data.filtered[2].pinType, 'detailed');
});

test('high-zoom pea promotion adds labels without removing native dots or prices', () => {
  const data = {
    filtered: [
      { coordinates: { lat: 55.75, lng: 37.62 }, count: 1, minPrice: 5000000, pinType: 'peas' },
      { coordinates: { lat: 55.7501, lng: 37.6201 }, count: 9, minPrice: 6000000, pinType: 'peas' },
      { coordinates: { lat: 55.75, lng: 39.27 }, count: 5, minPrice: 1000000, pinType: 'peas' },
      { coordinates: { lat: 55.75, lng: 38.5 }, count: 100, minPrice: 2000000, pinType: 'peas' },
      { coordinates: { lat: 55.75, lng: 38.5 }, count: 4, minPrice: 3000000, pinType: 'detailed' },
      { coordinates: { lat: 55.75, lng: 41.0 }, count: 2, minPrice: 4000000, pinType: 'peas' }
    ]
  };
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 },
    clusterSensitivity: 80
  };

  const promoted = core.promotePeaPrices(data, payload, placement);
  assert.equal(promoted.changed, true);
  assert.equal(promoted.selectedCount, 4);
  assert.equal(promoted.anchors.length, 4);
  assert.equal(data.filtered[1].pinType, 'detailed');
  assert.equal(data.filtered[2].pinType, 'detailed');
  assert.equal(data.filtered[3].pinType, 'detailed');
  assert.equal(data.filtered[5].pinType, 'detailed');
  // Lower-count overlapping pea stays a dot; the price itself is not removed.
  assert.equal(data.filtered[0].pinType, 'peas');
  assert.equal(data.filtered[0].minPrice, 5000000);
  // Native labels are left untouched, but stale native boxes no longer block
  // promoted pea labels after features are merged on zooming back.
  assert.equal(data.filtered[4].pinType, 'detailed');
  assert.equal(data.filtered[4].minPrice, 3000000);
});

test('pea promotion runs only in far modes at zoom 15 and above', () => {
  const bbox = [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }];
  const high = { zoom: 16, currentZoom: 16, bbox };

  assert.equal(core.shouldPromotePeaPrices(high, '11'), true);
  assert.equal(core.shouldPromotePeaPrices(high, '4'), true);
  assert.equal(core.shouldPromotePeaPrices(high, '9'), false);
  assert.equal(core.shouldPromotePeaPrices({ ...high, currentZoom: 14 }, '11'), false);
  assert.equal(core.shouldPromotePeaPrices({ ...high, bbox: undefined }, '11'), false);
  assert.equal(core.shouldThinClusterPrices(high, '11'), false);
});

test('packPriceLabels releases stale anchors for features resent by the server', () => {
  const makeData = () => ({
    filtered: [
      { coordinates: { lat: 55.75, lng: 37.62 }, count: 9, minPrice: 6000000 },
      { coordinates: { lat: 55.7501, lng: 37.6201 }, count: 2, minPrice: 5000000 }
    ]
  });
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 },
    clusterSensitivity: 80
  };
  const first = makeData();
  const firstPacked = core.packPriceLabels(first, payload, placement);
  assert.equal(firstPacked.selectedCount, 1);
  assert.equal(firstPacked.anchors.length, 1);

  const fresh = makeData();
  const secondPacked = core.packPriceLabels(fresh, payload, { ...placement, anchors: firstPacked.anchors });
  assert.equal(fresh.filtered[0].minPrice, 6000000, 'the resent winner must keep its price');
  assert.equal(secondPacked.selectedCount, 1);
  assert.equal(secondPacked.anchors.length, 1);
  assert.equal(fresh.filtered[1].minPrice, undefined);
});

test('promotePeaPrices re-promotes a pea feature resent after panning away and back', () => {
  const makeData = () => ({
    filtered: [{ coordinates: { lat: 55.75, lng: 37.62 }, count: 9, minPrice: 6000000, pinType: 'peas' }]
  });
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 },
    clusterSensitivity: 80
  };
  const first = makeData();
  const firstPromotion = core.promotePeaPrices(first, payload, placement);
  assert.equal(first.filtered[0].pinType, 'detailed');
  assert.equal(firstPromotion.anchors.length, 1);

  const fresh = makeData();
  const secondPromotion = core.promotePeaPrices(fresh, payload, { ...placement, anchors: firstPromotion.anchors });
  assert.equal(secondPromotion.changed, true);
  assert.equal(fresh.filtered[0].pinType, 'detailed');
  assert.equal(secondPromotion.anchors.length, 1);
});

test('promoteAllPriceLabels converts every priced pea without dropping any price', () => {
  const data = {
    filtered: [
      { coordinates: { lat: 55.75, lng: 37.62 }, count: 3, minPrice: 5000000, pinType: 'peas' },
      { coordinates: { lat: 55.751, lng: 37.621 }, count: 9, minPrice: 6000000, pinType: 'peas' },
      { coordinates: { lat: 55.75, lng: 38.0 }, count: 4, minPrice: 7000000, pinType: 'detailed' },
      { coordinates: { lat: 55.75, lng: 39.0 }, count: 7, minPrice: null, pinType: 'peas' }
    ]
  };
  const result = core.promoteAllPriceLabels(data);
  assert.equal(result.changed, true);
  assert.equal(result.count, 2);
  assert.equal(data.filtered[0].pinType, 'detailed');
  assert.equal(data.filtered[1].pinType, 'detailed');
  assert.equal(data.filtered[2].pinType, 'detailed');
  assert.equal(data.filtered[3].pinType, 'peas');
  assert.equal(data.filtered[0].minPrice, 5000000);
  assert.equal(data.filtered[1].minPrice, 6000000);
  assert.equal(core.normalizeShowAllPrices('1'), true);
  assert.equal(core.normalizeShowAllPrices('0'), false);
  assert.equal(core.normalizeShowAllPrices(null), false);
});

test('smaller label scale frees room for more price labels', () => {
  assert.deepEqual(core.LABEL_SCALE_LEVELS, [100, 85, 70, 55]);
  assert.equal(core.normalizeLabelScale('70'), 70);
  assert.equal(core.normalizeLabelScale('13'), 100);
  assert.equal(core.getPriceLabelLayout({ labelScale: 55 }).width, 73);
  assert.equal(core.getPriceLabelLayout({ labelScale: 100 }).width, 132);

  const makeData = () => ({
    filtered: [
      { coordinates: { lat: 55.75, lng: 37.62 }, count: 9, minPrice: 6000000 },
      { coordinates: { lat: 55.75, lng: 38.17 }, count: 2, minPrice: 5000000 }
    ]
  });
  const payload = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 56, lng: 37 }, bottomRight: { lat: 55, lng: 43 } }]
  };
  const placement = {
    anchors: [],
    center: { lat: 55.75, lng: 37.62 },
    mapRect: { left: 0, top: 0, width: 1440, height: 900 },
    clusterSensitivity: 80
  };
  const fullSize = makeData();
  assert.equal(core.packPriceLabels(fullSize, payload, { ...placement, labelScale: 100 }).selectedCount, 1);
  const compact = makeData();
  assert.equal(core.packPriceLabels(compact, payload, { ...placement, labelScale: 55 }).selectedCount, 2);
});

test('request coverage distinguishes full-viewport reloads from panning strips', () => {
  const mapRect = { left: 0, top: 0, width: 1440, height: 900 };
  const center = { lat: 55.75, lng: 37.62 };
  const full = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 57.4, lng: 33.3 }, bottomRight: { lat: 54.1, lng: 41.9 } }]
  };
  const strip = {
    zoom: 8,
    currentZoom: 8,
    bbox: [{ topLeft: { lat: 57.4, lng: 37.62 }, bottomRight: { lat: 54.1, lng: 38.0 } }]
  };

  assert.ok(core.getRequestViewportCoverage(full, center, mapRect) > 0.95);
  assert.ok(core.getRequestViewportCoverage(strip, center, mapRect) < 0.15);
  assert.equal(core.getRequestViewportCoverage({ zoom: 8 }, center, mapRect), 0);
});

test('extension source does not reference remote scripts', () => {
  const files = [
    'shared/core.js',
    'page-hook.js',
    'content/price-control.js',
    'popup/popup.html',
    'popup/popup.css',
    'popup/popup.js'
  ];

  for (const relative of files) {
    const source = fs.readFileSync(path.join(extensionDir, relative), 'utf8');
    assert.doesNotMatch(source, /<script[^>]+src=["']https?:/i, `Remote script in ${relative}`);
    assert.doesNotMatch(source, /\b(?:fetch|XMLHttpRequest)\s*\(\s*["']https?:/i, `Own network call in ${relative}`);
  }
});

console.log(`\n${passed} passed, ${failed} failed\n`);
process.exitCode = failed ? 1 : 0;
