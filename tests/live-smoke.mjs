/**
 * Live smoke test for the unpacked extension in Google Chrome.
 *
 * Usage (Windows, Google Chrome installed):
 *   node tests/live-smoke.mjs
 *
 * Optional: CHROME_PATH, SMOKE_CDP_PORT.
 * The test uses a dedicated temporary profile and a window positioned off-screen.
 * It makes read-only GET/POST requests to Cian's public map, so it needs network access.
 */

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionDir = process.env.SMOKE_EXTENSION_DIR
  ? path.resolve(process.env.SMOKE_EXTENSION_DIR)
  : path.join(root, 'extension');
const docsDir = path.join(root, 'docs');
const chromePath = process.env.CHROME_PATH || 'C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe';
const port = Number(process.env.SMOKE_CDP_PORT || 9341);
const profileDir = fs.mkdtempSync(path.join(os.tmpdir(), 'cian-full-map-smoke-'));

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

async function waitFor(read, { timeout = 30000, interval = 250, label = 'condition' } = {}) {
  const startedAt = Date.now();
  let lastError = null;

  while (Date.now() - startedAt < timeout) {
    try {
      const value = await read();
      if (value) {
        return value;
      }
    } catch (error) {
      lastError = error;
    }
    await sleep(interval);
  }

  throw new Error(`Timed out waiting for ${label}${lastError ? `: ${lastError.message}` : ''}`);
}

async function getJson(url) {
  const response = await fetch(url);
  if (!response.ok) {
    throw new Error(`HTTP ${response.status} for ${url}`);
  }
  return response.json();
}

async function connect(url) {
  const ws = new WebSocket(url);
  await new Promise((resolve, reject) => {
    ws.addEventListener('open', resolve, { once: true });
    ws.addEventListener('error', reject, { once: true });
  });

  let sequence = 0;
  const pending = new Map();
  const listeners = new Set();

  ws.addEventListener('message', event => {
    const message = JSON.parse(event.data);

    if (message.id) {
      const entry = pending.get(message.id);
      if (entry) {
        pending.delete(message.id);
        if (message.error) {
          entry.reject(new Error(message.error.message || JSON.stringify(message.error)));
        } else {
          entry.resolve(message.result);
        }
      }
      return;
    }

    for (const listener of [...listeners]) {
      try {
        const result = listener(message);
        if (result && typeof result.catch === 'function') {
          result.catch(() => {});
        }
      } catch {
        // A listener must never break the CDP stream.
      }
    }
  });

  ws.addEventListener('close', () => {
    for (const entry of pending.values()) {
      entry.reject(new Error('CDP connection closed'));
    }
    pending.clear();
  });

  return {
    ws,
    send(method, params = {}) {
      return new Promise((resolve, reject) => {
        const id = ++sequence;
        pending.set(id, { resolve, reject });
        ws.send(JSON.stringify({ id, method, params }));
      });
    },
    on(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    close() {
      try {
        ws.close();
      } catch {
        // Already closed.
      }
    }
  };
}

const STATE_EXPR = `(() => {
  try {
    const text = document.body ? document.body.innerText : '';
    const countMatch = text.match(/[0-9\\s\\u00a0]+объект[а-я]* списком/);
    const control = document.getElementById('cian-full-map-control');
    const fab = control ? control.shadowRoot.querySelector('.ci-fab') : null;
    let detailsVisiblePrecision = null;
    try {
      const entries = window._cianConfig && window._cianConfig['map-search-frontend'];
      const initialState = Array.isArray(entries) ? entries.find(entry => entry && entry.key === 'initialState') : null;
      detailsVisiblePrecision = initialState && initialState.value ? initialState.value.detailsVisiblePrecision : null;
    } catch (_) {}
    let storedPriceZoom = null;
    try { storedPriceZoom = localStorage.getItem('cianFullMap.priceZoom'); } catch (_) {}
    let storedClusterSensitivity = null;
    try { storedClusterSensitivity = localStorage.getItem('cianFullMap.clusterSensitivity'); } catch (_) {}
    let storedShowAllPrices = null;
    try { storedShowAllPrices = localStorage.getItem('cianFullMap.showAllPrices'); } catch (_) {}
    let storedLabelScale = null;
    try { storedLabelScale = localStorage.getItem('cianFullMap.labelScale'); } catch (_) {}
    let storedEnabled = null;
    try { storedEnabled = localStorage.getItem('cianFullMap.enabled'); } catch (_) {}
    let powerText = null;
    let controlsDisabled = null;
    let ymapsHref = null;
    let ymapsDisabled = null;
    try {
      const power = control ? control.shadowRoot.querySelector('#ci-power') : null;
      powerText = power ? power.textContent : null;
      const controls = control ? [...control.shadowRoot.querySelectorAll('#ci-range, #ci-cluster-range, #ci-size-range, #ci-all-toggle')] : [];
      controlsDisabled = controls.length === 4 ? controls.every(node => node.disabled) : null;
      const link = control ? control.shadowRoot.querySelector('#ci-ymaps-link') : null;
      ymapsHref = link ? link.getAttribute('href') : null;
      ymapsDisabled = link ? link.classList.contains('ci-ymaps-disabled') : null;
    } catch (_) {}
    let hookInstalled = false;
    try { hookInstalled = Boolean(window.__cianFullMapHookV1); } catch (_) {}
    let pinScale = null;
    try {
      const pin = [...document.querySelectorAll('[data-testid="pin"], [data-testid="newbuilding-main-pin"], [data-testid="promo-pin"]')]
        .find(node => node.getBoundingClientRect().width > 0);
      pinScale = pin ? getComputedStyle(pin).scale : null;
    } catch (_) {}
    return JSON.stringify({
      url: location.href,
      ready: document.readyState,
      timeOrigin: performance.timeOrigin,
      attr: document.documentElement.getAttribute('data-cian-full-map'),
      control: Boolean(control),
      controlExpanded: fab ? fab.getAttribute('aria-expanded') : null,
      storedPriceZoom,
      storedClusterSensitivity,
      storedShowAllPrices,
      storedLabelScale,
      storedEnabled,
      powerText,
      controlsDisabled,
      ymapsHref,
      ymapsDisabled,
      hookInstalled,
      pinScale,
      detailsVisiblePrecision,
      countText: countMatch ? countMatch[0] : null,
      count: countMatch ? Number(countMatch[0].replace(/\\D/g, '')) : 0,
      prices: (text.match(/от\\s+[0-9,.]+\\s+(?:млн|млрд|тыс\\.?)/g) || []).slice(0, 200),
      title: document.title
    });
  } catch (error) {
    return JSON.stringify({ error: String(error) });
  }
})()`;

// Cian has two room-filter renderings: the older DropdownSelect with
// [data-name="SelectOption"] and a chip picker with buttons "1", "2", ... .
// Count visible one-room controls in whichever picker is currently open.
const ROOM_OPTIONS_COUNT_EXPR = `(() => {
  const legacy = document.querySelectorAll('[data-name="SelectOption"]').length;
  if (legacy > 0) return legacy;
  const control = [...document.querySelectorAll('button[aria-expanded="true"]')]
    .find(node => node.innerText.trim() === 'Комнатность');
  if (!control) return 0;
  return [...document.querySelectorAll('button,[role="button"],[role="option"],label')]
    .filter(node => node !== control && node.getBoundingClientRect().width > 0 && node.innerText.trim() === '1').length;
})()`;

async function pageInfo() {
  const targets = await getJson(`http://127.0.0.1:${port}/json/list`);
  return targets.find(target => target.type === 'page' && target.url.includes('cian.ru/map'));
}

async function evaluateOnPage(expression, awaitPromise = false) {
  const target = await pageInfo();
  if (!target) {
    return null;
  }

  const client = await connect(target.webSocketDebuggerUrl);
  try {
    const result = await client.send('Runtime.evaluate', { expression, awaitPromise, returnByValue: true });
    if (result.exceptionDetails) {
      throw new Error(result.exceptionDetails.text || 'Evaluation failed');
    }
    return result.result ? result.result.value : null;
  } finally {
    client.close();
  }
}

async function readState() {
  let raw;
  try {
    raw = await evaluateOnPage(STATE_EXPR);
  } catch {
    return null;
  }
  if (!raw) {
    return null;
  }
  lastMapState = JSON.parse(raw);
  return lastMapState;
}

async function waitForMapReady(label, { requirePrices = true, predicate = null } = {}) {
  try {
    return await waitFor(async () => {
      const state = await readState();
      if (state && state.ready === 'complete' && state.control && state.attr === 'active'
        && state.count > 0 && (!requirePrices || state.prices.length > 0)
        && (!predicate || predicate(state))) {
        return state;
      }
      return null;
    }, { timeout: 40000, interval: 500, label });
  } catch (error) {
    console.error('Last map state:', JSON.stringify(lastMapState));
    throw error;
  }
}

async function waitForPricesSettled(label, { predicate = null, stableMs = 1900, timeout = 55000 } = {}) {
  let previousKey = null;
  let stableSince = 0;
  try {
    return await waitFor(async () => {
      const state = await readState();
      if (!state || state.ready !== 'complete' || !state.control || state.attr !== 'active'
        || state.count <= 0 || state.prices.length === 0
        || (predicate && !predicate(state))) {
        previousKey = null;
        return null;
      }
      const key = `${state.timeOrigin}|${state.prices.length}|${state.count}|${state.storedPriceZoom}|${state.detailsVisiblePrecision}`;
      if (key !== previousKey) {
        previousKey = key;
        stableSince = Date.now();
        return null;
      }
      return Date.now() - stableSince >= stableMs ? state : null;
    }, { timeout, interval: 250, label });
  } catch (error) {
    console.error('Last map state while waiting for settled prices:', JSON.stringify(lastMapState));
    throw error;
  }
}

function assertNoRegionInUrl(state) {
  const url = new URL(state.url);
  assert.equal(url.searchParams.has('region'), false, `URL still has region: ${state.url}`);
}

function assertNoRegionInPostData(record) {
  assert.ok(record.postData, `POST without body: ${record.url}`);
  const payload = JSON.parse(record.postData);
  if (payload && payload.jsonQuery) {
    assert.equal(Object.hasOwn(payload.jsonQuery, 'region'), false, `region leaked in ${record.url}`);
  }
}

function clusterResponse(records) {
  const record = [...records].reverse().find(item => item.url.includes('/get-clusters-for-map/') && item.body);
  assert.ok(record, 'No get-clusters-for-map response captured');
  return JSON.parse(record.body);
}

function attachApiRecorder(client) {
  const byRequestId = new Map();
  const records = [];
  const timers = new Set();

  const stop = client.on(message => {
    if (message.method === 'Network.requestWillBeSent') {
      const request = message.params.request;
      if (request.method !== 'POST' || !request.url.includes('api.cian.ru/search-offers')) {
        return;
      }

      const record = {
        requestId: message.params.requestId,
        url: request.url,
        postData: request.postData || null,
        status: null,
        body: null
      };
      byRequestId.set(record.requestId, record);
      records.push(record);
      return;
    }

    if (message.method === 'Network.responseReceived') {
      const record = byRequestId.get(message.params.requestId);
      if (record) {
        record.status = message.params.response.status;
      }
      return;
    }

    if (message.method === 'Network.loadingFinished') {
      const record = byRequestId.get(message.params.requestId);
      if (!record) {
        return;
      }

      const promise = client.send('Network.getResponseBody', { requestId: record.requestId })
        .then(result => {
          record.body = result.base64Encoded ? Buffer.from(result.body, 'base64').toString('utf8') : result.body;
        })
        .catch(() => {
          record.body = null;
        });
      timers.add(promise);
      promise.finally(() => timers.delete(promise));
    }
  });

  return {
    records,
    clear() {
      records.length = 0;
      byRequestId.clear();
    },
    async settle(ms = 800) {
      await sleep(ms);
      await Promise.all([...timers]);
    },
    stop
  };
}

async function dismissSiteToasts(client) {
  try {
    await client.send('Runtime.evaluate', {
      expression: `(() => {
        const close = [...document.querySelectorAll('[aria-label="Закрыть"], [aria-label="Закрыть уведомление"]')]
          .filter(node => node.getBoundingClientRect().width > 0);
        close.forEach(node => node.click());
      })()`,
      returnByValue: true
    });
  } catch {
    // Cosmetic only.
  }
}

async function captureScreenshot(client, filename) {
  const shot = await client.send('Page.captureScreenshot', { format: 'png' });
  fs.mkdirSync(docsDir, { recursive: true });
  fs.writeFileSync(path.join(docsDir, filename), Buffer.from(shot.data, 'base64'));
}

async function setPriceRangeThroughUi(client, index) {
  const openResult = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const host = document.getElementById('cian-full-map-control');
      if (!host) return JSON.stringify({ error: 'no price control' });
      const shadow = host.shadowRoot;
      const fab = shadow.querySelector('.ci-fab');
      if (fab.getAttribute('aria-expanded') !== 'true') fab.click();
      const range = shadow.querySelector('#ci-range');
      const block = range.closest('.ci-block');
      return JSON.stringify({
        expanded: fab.getAttribute('aria-expanded'),
        value: range.value,
        max: range.max,
        caption: block.querySelector('.ci-cluster-caption').textContent,
        ticks: [...block.querySelectorAll('.ci-ticks span')].map(node => node.textContent.trim())
      });
    })()`,
    returnByValue: true
  });
  const before = JSON.parse(openResult.result.value);
  assert.equal(before.error, undefined);
  assert.equal(before.expanded, 'true', 'The round price control did not open');
  assert.equal(before.max, '2');

  const changeResult = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const shadow = document.getElementById('cian-full-map-control').shadowRoot;
      const range = shadow.querySelector('#ci-range');
      range.value = '${index}';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      const valueAfterInput = range.value;
      range.dispatchEvent(new Event('change', { bubbles: true }));
      return JSON.stringify({ valueAfterInput, disabled: range.disabled });
    })()`,
    returnByValue: true
  });

  return { before, applied: JSON.parse(changeResult.result.value) };
}

async function setClusterRangeThroughUi(client, index) {
  const openResult = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const host = document.getElementById('cian-full-map-control');
      if (!host) return JSON.stringify({ error: 'no price control' });
      const shadow = host.shadowRoot;
      const fab = shadow.querySelector('.ci-fab');
      if (fab.getAttribute('aria-expanded') !== 'true') fab.click();
      const range = shadow.querySelector('#ci-cluster-range');
      const block = range.closest('.ci-block');
      return JSON.stringify({
        expanded: fab.getAttribute('aria-expanded'),
        value: range.value,
        max: range.max,
        caption: block.querySelector('.ci-cluster-caption').textContent,
        ticks: [...block.querySelectorAll('.ci-ticks span')].map(node => node.textContent.trim()),
        hasDescription: Boolean(block.querySelector('.ci-default-note')),
        hasAllPricesInSameBlock: Boolean(block.querySelector('#ci-all-toggle')),
        panelNote: Boolean(shadow.querySelector('.ci-note')),
        panelSubtitle: Boolean(shadow.querySelector('.ci-panel-heading span'))
      });
    })()`,
    returnByValue: true
  });
  const before = JSON.parse(openResult.result.value);
  assert.equal(before.error, undefined);
  assert.equal(before.expanded, 'true', 'The round price control did not open');
  assert.equal(before.max, '4');

  const changeResult = await client.send('Runtime.evaluate', {
    expression: `(() => {
      const shadow = document.getElementById('cian-full-map-control').shadowRoot;
      const range = shadow.querySelector('#ci-cluster-range');
      range.value = '${index}';
      range.dispatchEvent(new Event('input', { bubbles: true }));
      const valueAfterInput = range.value;
      range.dispatchEvent(new Event('change', { bubbles: true }));
      return JSON.stringify({ valueAfterInput, disabled: range.disabled });
    })()`,
    returnByValue: true
  });

  return { before, applied: JSON.parse(changeResult.result.value) };
}

let chrome = null;
let browser = null;
let page = null;
let passed = 0;
const results = [];
let lastMapState = null;

async function check(name, fn) {
  await fn();
  passed += 1;
  results.push(`PASS  ${name}`);
  console.log(`  PASS  ${name}`);
}

async function main() {
  if (!fs.existsSync(chromePath)) {
    throw new Error(`Chrome not found at ${chromePath}. Set CHROME_PATH.`);
  }

  console.log('\nCianFullMap — live smoke test\n');
  console.log(`Chrome: ${chromePath}`);
  console.log(`Profile: ${profileDir}\n`);

  chrome = spawn(chromePath, [
    `--remote-debugging-port=${port}`,
    `--user-data-dir=${profileDir}`,
    '--enable-unsafe-extension-debugging',
    '--no-first-run',
    '--no-default-browser-check',
    '--disable-background-networking',
    '--disable-component-update',
    '--disable-sync',
    '--window-size=1440,1000',
    '--window-position=-2400,-2400',
    '--lang=ru-RU',
    'about:blank'
  ], { stdio: 'ignore', windowsHide: false });

  const version = await waitFor(async () => {
    try {
      return await getJson(`http://127.0.0.1:${port}/json/version`);
    } catch {
      return null;
    }
  }, { timeout: 20000, interval: 300, label: 'Chrome DevTools port' });

  browser = await connect(version.webSocketDebuggerUrl);
  const loaded = await browser.send('Extensions.loadUnpacked', { path: extensionDir });
  assert.ok(loaded.id, 'Extensions.loadUnpacked did not return an extension id');

  const extensionInfo = await waitFor(async () => {
    const list = await browser.send('Extensions.getExtensions');
    return (list.extensions || []).find(item => item.id === loaded.id && item.enabled) || null;
  }, { timeout: 8000, label: 'unpacked extension to become enabled' });

  console.log(`Extension: ${extensionInfo.name} ${extensionInfo.version} (${extensionInfo.id})\n`);

  // A fresh tab navigates to a region-bound URL. The DNR rule must strip the
  // region before the HTML request, so the page boots with all-Russia state.
  const kazanTarget = await browser.send('Target.createTarget', {
    url: 'https://www.cian.ru/map/?center=55.7963%2C49.1082&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=11'
  });
  await browser.send('Target.activateTarget', { targetId: kazanTarget.targetId });

  let state = await waitForMapReady('Kazan map opened from region=1 URL');

  await check('DNR removes region before the map boots', () => {
    assertNoRegionInUrl(state);
    assert.equal(new URL(state.url).pathname, '/map/');
    assert.equal(state.attr, 'active');
    assert.equal(state.control, true, 'The compact price control must be present');
    assert.equal(state.controlExpanded, 'false');
    assert.equal(state.storedPriceZoom, null);
    assert.equal(state.detailsVisiblePrecision, 9);
  });

  await check('Prices show for Kazan although URL asked for region=1', () => {
    const url = new URL(state.url);
    assert.ok(Math.abs(Number(url.searchParams.get('center').split(',')[0]) - 55.7963) < 0.02);
    assert.ok(state.count > 10000, `Unexpected all-Russia map count: ${state.countText} (${state.count})`);
    assert.ok(state.prices.length >= 3, `Expected multiple price labels, got ${JSON.stringify(state.prices)}`);
  });

  // Reload while recording API bodies: every viewport POST must be regionless.
  const target = await pageInfo();
  page = await connect(target.webSocketDebuggerUrl);
  const api = attachApiRecorder(page);
  await page.send('Network.enable', {
    maxResourceBufferSize: 20 * 1024 * 1024,
    maxTotalBufferSize: 80 * 1024 * 1024
  });
  await page.send('Page.enable');
  await page.send('Runtime.enable');
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Page.setWebLifecycleState', { state: 'active' });
  await page.send('Page.reload', { ignoreCache: false });
  await waitFor(async () => api.records.some(record => record.body && record.url.includes('/get-clusters-for-map/')),
    { timeout: 30000, interval: 300, label: 'regionless cluster response after reload' });
  state = await waitForMapReady('map after reload');
  await api.settle(1000);
  await dismissSiteToasts(page);
  await captureScreenshot(page, 'screenshot-kazan.png');

  await check('Every map API POST after reload has no jsonQuery.region', () => {
    const posts = api.records.filter(record => record.postData);
    assert.ok(posts.length >= 2, 'Expected at least promo + cluster POSTs');
    for (const record of posts) {
      assertNoRegionInPostData(record);
    }
    assert.ok(posts.some(record => record.url.includes('/get-clusters-for-map/')));
    assert.ok(posts.some(record => record.url.includes('/get-newbuilding-promo-pins-for-map/')));
  });

  await check('All-Russia cluster response carries viewport pins', () => {
    const payload = clusterResponse(api.records);
    assert.equal(payload.jsonQuery.region, undefined);
    const pins = (payload.filtered || []).length + (payload.extended || []).length;
    assert.ok(pins > 50, `Expected viewport pins, got ${pins}`);
    assert.ok(payload.filtered.length > 0);
    assert.ok(payload.filtered.every(pin => typeof pin.coordinates.lat === 'number' && typeof pin.minPrice === 'number'));
    assert.ok(payload.offersCount > 100000, `Expected Russia-wide offersCount, got ${payload.offersCount}`);
    assert.ok(Math.abs(payload.bbox.topLeft.lng - 48.515624999999986) < 0.2);
  });

  // Drag the map east. The viewport must trigger a new, regionless request and
  // update the all-Russia list count without any region-picker action.
  const baselineClusterPayload = clusterResponse(api.records);
  api.clear();
  const beforePan = state;
  const viewport = JSON.parse(await (async () => {
    const r = await page.send('Runtime.evaluate', {
      expression: 'JSON.stringify({ width: innerWidth, height: innerHeight })',
      returnByValue: true
    });
    return r.result.value;
  })());
  const x0 = Math.round(viewport.width * 0.62);
  const y0 = Math.round(viewport.height * 0.5);
  const x1 = Math.round(viewport.width * 0.16);
  const y1 = y0 - 70;

  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x0, y: y0 });
  await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x0, y: y0, button: 'left', buttons: 1, clickCount: 1 });
  for (let step = 1; step <= 30; step += 1) {
    await page.send('Input.dispatchMouseEvent', {
      type: 'mouseMoved',
      x: Math.round(x0 + (x1 - x0) * step / 30),
      y: Math.round(y0 + (y1 - y0) * step / 30),
      button: 'left',
      buttons: 1
    });
    await sleep(20);
  }
  await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x1, y: y1, button: 'left', buttons: 0, clickCount: 1 });

  await waitFor(async () => api.records.some(record => record.body && record.url.includes('/get-clusters-for-map/')),
    { timeout: 15000, interval: 300, label: 'cluster refresh after map drag' });
  await api.settle(1200);
  const afterPan = await waitForMapReady('map after drag');

  await check('Dragging the map refreshes pins for the new viewport only', () => {
    assertNoRegionInUrl(afterPan);
    assert.notEqual(new URL(afterPan.url).searchParams.get('center'), new URL(beforePan.url).searchParams.get('center'));
    assert.notEqual(afterPan.count, beforePan.count);
    assert.equal(afterPan.control, true);
    assert.equal(afterPan.controlExpanded, 'false');

    const clusterCall = [...api.records].reverse().find(record => record.url.includes('/get-clusters-for-map/') && record.postData);
    assert.ok(clusterCall, 'No cluster POST after drag');
    assertNoRegionInPostData(clusterCall);
    const sent = JSON.parse(clusterCall.postData);
    assert.ok(Array.isArray(sent.bbox) && sent.bbox.length > 0, 'Dragged map request should carry the new bbox');
    assert.ok(
      sent.bbox[0].topLeft.lng > baselineClusterPayload.bbox.topLeft.lng + 0.2,
      'Dragged bbox should move east'
    );
    const payload = clusterResponse(api.records);
    assert.equal(payload.jsonQuery.region, undefined);
    assert.ok((payload.filtered || []).length > 0);
    assert.ok(payload.offersCount > 100000);
  });

  // Change a filter through Cian's own UI. URL and all requests stay regionless.
  api.clear();
  let selectOptions = 0;
  for (let attempt = 0; attempt < 5 && selectOptions === 0; attempt += 1) {
    const buttonResult = await page.send('Runtime.evaluate', {
      expression: `(() => {
        if (${ROOM_OPTIONS_COUNT_EXPR} > 0) return 'already open';
        const button = [...document.querySelectorAll('button')].find(node => node.innerText.trim() === 'Комнатность' && node.getBoundingClientRect().width > 0);
        if (!button) return 'no visible room button';
        const rect = button.getBoundingClientRect();
        return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2, disabled: button.disabled });
      })()`,
      returnByValue: true
    });
    let buttonAction = 'already open';
    if (buttonResult.result && buttonResult.result.value && buttonResult.result.value.startsWith('{')) {
      const point = JSON.parse(buttonResult.result.value);
      if (attempt % 2 === 0) {
        buttonAction = 'real pointer click';
        await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: point.x, y: point.y });
        await page.send('Input.dispatchMouseEvent', { type: 'mousePressed', x: point.x, y: point.y, button: 'left', buttons: 1, clickCount: 1 });
        await page.send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: point.x, y: point.y, button: 'left', buttons: 0, clickCount: 1 });
      } else {
        buttonAction = 'programmatic click';
        await page.send('Runtime.evaluate', {
          expression: `(() => {
            const button = [...document.querySelectorAll('button')].find(node => node.innerText.trim() === 'Комнатность' && node.getBoundingClientRect().width > 0);
            if (button) button.click();
          })()`,
          returnByValue: true
        });
      }
    } else if (buttonResult.result) {
      buttonAction = String(buttonResult.result.value);
    }
    await sleep(900 + attempt * 350);
    const optionCountResult = await page.send('Runtime.evaluate', {
      expression: ROOM_OPTIONS_COUNT_EXPR,
      returnByValue: true
    });
    selectOptions = optionCountResult.result ? Number(optionCountResult.result.value) : 0;
    if (selectOptions === 0) {
      console.log(`  … room filter not open yet (attempt ${attempt + 1}: ${buttonAction})`);
    }
  }
  if (selectOptions === 0) {
    const diagnosis = await page.send('Runtime.evaluate', {
      expression: `(() => {
        const button = [...document.querySelectorAll('button')].find(node => node.innerText.trim() === 'Комнатность' && node.getBoundingClientRect().width > 0);
        const rect = button ? button.getBoundingClientRect() : null;
        const topElement = rect ? document.elementFromPoint(rect.left + rect.width / 2, rect.top + rect.height / 2) : null;
        return JSON.stringify({
          textHasOptions: document.body.innerText.includes('1-комнатная'),
          selectOptions: document.querySelectorAll('[data-name="SelectOption"]').length,
          button: button ? { html: button.outerHTML.slice(0, 700), disabled: button.disabled, expanded: button.getAttribute('aria-expanded'), rect: rect.toJSON() } : null,
          topElement: topElement ? { tag: topElement.tagName, text: (topElement.innerText || '').slice(0, 120), html: topElement.outerHTML.slice(0, 500) } : null,
          active: document.activeElement ? document.activeElement.tagName + ' ' + String(document.activeElement.className).slice(0, 100) : null,
          visibility: document.visibilityState,
          bodyTail: document.body.innerText.slice(-1200)
        });
      })()`,
      returnByValue: true
    });
    console.error('Room filter diagnosis:', diagnosis.result && diagnosis.result.value);
    const debugShot = await page.send('Page.captureScreenshot', { format: 'png' });
    const debugShotPath = path.join(os.tmpdir(), 'cian-smoke-filter-debug.png');
    fs.writeFileSync(debugShotPath, Buffer.from(debugShot.data, 'base64'));
    console.error('Room filter screenshot:', debugShotPath);
  }
  assert.ok(selectOptions > 0, 'Room filter dropdown did not open');
  const pickRoomResult = await page.send('Runtime.evaluate', {
    expression: `(() => {
      const option = [...document.querySelectorAll('[data-name="SelectOption"]')].find(node => node.innerText.includes('1-комнатная'));
      if (option) {
        option.querySelector('input').click();
        return 'clicked old SelectOption';
      }
      // Cian also ships a chip-style room picker with plain "1", "2", ... buttons.
      const expanded = [...document.querySelectorAll('button[aria-expanded="true"]')]
        .find(node => node.innerText.trim() === 'Комнатность');
      const chips = [...document.querySelectorAll('button,[role="button"],[role="option"],label')]
        .filter(node => node !== expanded && node.getBoundingClientRect().width > 0 && node.innerText.trim() === '1');
      if (chips.length > 0) {
        chips[0].click();
        return 'clicked chip "1"';
      }
      return 'no 1-room control; selectOptions=' + document.querySelectorAll('[data-name="SelectOption"]').length;
    })()`,
    returnByValue: true
  });
  await sleep(500);
  await page.send('Runtime.evaluate', {
    expression: `(() => {
      const apply = [...document.querySelectorAll('button')]
        .find(node => /^Показать\\b/.test(node.innerText.trim()) && node.getBoundingClientRect().width > 0);
      if (apply) apply.click();
    })()`,
    returnByValue: true
  });
  try {
    await waitFor(async () => api.records.some(record => record.body && record.url.includes('/get-clusters-for-map/')),
      { timeout: 15000, interval: 300, label: 'cluster refresh after room filter' });
  } catch (error) {
    console.error('Room filter debug:', JSON.stringify({
      pick: pickRoomResult.result && pickRoomResult.result.value,
      state: await readState(),
      records: api.records.map(record => ({
        url: record.url,
        status: record.status,
        hasBody: Boolean(record.body),
        postData: record.postData ? record.postData.slice(0, 220) : null
      }))
    }));
    throw error;
  }
  await api.settle(1000);
  const afterFilter = await waitForMapReady('map after room filter');

  await check('Changing rooms keeps URL, meta and cluster requests regionless', () => {
    const url = new URL(afterFilter.url);
    assert.equal(url.searchParams.has('region'), false);
    assert.equal(afterFilter.control, true);
    assert.ok(afterFilter.count > 0);
    const posts = api.records.filter(record => record.postData);
    assert.ok(posts.some(record => record.url.includes('/get-meta/')));
    assert.ok(posts.some(record => record.url.includes('/get-clusters-for-map/')));
    for (const record of posts) {
      assertNoRegionInPostData(record);
      const payload = JSON.parse(record.postData);
      assert.equal(payload.jsonQuery.room.value[0], 1);
    }
    const payload = clusterResponse(api.records);
    assert.equal(payload.jsonQuery.region, undefined);
    assert.deepEqual(payload.jsonQuery.room, { type: 'terms', value: [1] });
    assert.ok(payload.filtered.length > 0);
  });

  api.stop();

  // Cian normally starts showing price labels at zoom 9 (newbuilding promo)
  // and shows all detailed listing labels only from zoom 15. The new slider
  // uses the native Cian balloon renderer and lowers that zoom threshold.
  await page.send('Runtime.enable');
  await page.send('Page.enable');
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Page.setWebLifecycleState', { state: 'active' });
  await page.send('Page.navigate', {
    url: 'https://www.cian.ru/map/?center=55.7963%2C49.1082&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=8'
  });
  const standardZoom8 = await waitForMapReady('standard map at zoom 8', {
    requirePrices: false,
    predicate: current => new URL(current.url).searchParams.get('zoom') === '8' && current.storedPriceZoom === null
  });
  await sleep(1600);
  const standardZoom8Check = await readState();

  await check('Standard mode has no price labels at zoom 8', () => {
    assert.ok(standardZoom8);
    assertNoRegionInUrl(standardZoom8Check);
    assert.equal(standardZoom8Check.control, true);
    assert.equal(standardZoom8Check.storedPriceZoom, null);
    assert.equal(standardZoom8Check.detailsVisiblePrecision, 9);
    assert.ok(standardZoom8Check.count > 10000, `Unexpected zoom 8 count: ${standardZoom8Check.countText}`);
    assert.equal(standardZoom8Check.prices.length, 0);
  });

  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Page.setWebLifecycleState', { state: 'active' });
  const beforeFarReload = await readState();
  const farUi = await setPriceRangeThroughUi(page, 1);
  await waitForMapReady('far preset reloaded at zoom 8', {
    requirePrices: false,
    predicate: current => current.timeOrigin !== beforeFarReload.timeOrigin
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
  });
  await page.send('Page.navigate', {
    url: 'https://www.cian.ru/map/?center=55.7963%2C49.1082&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=11'
  });
  const farZoom11 = await waitForMapReady('far mode at zoom 11 after slider', {
    predicate: current => new URL(current.url).searchParams.get('zoom') === '11'
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
  });
  await dismissSiteToasts(page);
  const farZoom11Stable = await waitForPricesSettled('far-mode prices settled', {
    predicate: current => current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
  });

  await check('Price-distance slider has Standard, Далеко and Вся Россия; Далеко starts at zoom 11', () => {
    assert.equal(farUi.before.value, '0');
    assert.equal(farUi.before.caption, 'Масштаб');
    assert.deepEqual(farUi.before.ticks, ['Стандарт', 'Далеко', 'Вся Россия']);
    assert.equal(farUi.applied.valueAfterInput, '1');
    assert.equal(farUi.applied.disabled, true);
    assertNoRegionInUrl(farZoom11);
    assert.equal(new URL(farZoom11.url).searchParams.get('zoom'), '11');
    assert.equal(farZoom11.storedPriceZoom, '11');
    assert.equal(farZoom11.detailsVisiblePrecision, 6);
    assert.equal(farZoom11.control, true);
    assert.ok(farZoom11.count > 10000, `Unexpected far-mode count: ${farZoom11.countText}`);
    assert.ok(farZoom11.prices.length >= 3, `Expected far-mode prices, got ${JSON.stringify(farZoom11.prices)}`);
    assert.ok(farZoom11.prices.length <= 80, `Far labels should be thinned, got ${farZoom11.prices.length}`);
  });

  const beforeClusterReload = await readState();
  const clusterUi = await setClusterRangeThroughUi(page, 0);
  const lowClustersZoom11 = await waitForMapReady('low cluster limit at zoom 11', {
    predicate: current => current.timeOrigin !== beforeClusterReload.timeOrigin
      && current.storedClusterSensitivity === '30'
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
  });
  const lowClustersStable = await waitForPricesSettled('limit-30 prices settled', {
    predicate: current => current.timeOrigin === lowClustersZoom11.timeOrigin
      && current.storedClusterSensitivity === '30'
  });

  await check('Lower cluster limit (30) leaves fewer price labels', () => {
    assert.equal(clusterUi.before.caption, 'Группировка');
    assert.equal(clusterUi.before.value, '1');
    assert.equal(clusterUi.before.hasDescription, false);
    assert.equal(clusterUi.before.hasAllPricesInSameBlock, true);
    assert.equal(clusterUi.before.panelNote, false);
    assert.equal(clusterUi.before.panelSubtitle, false);
    assert.equal(clusterUi.applied.valueAfterInput, '0');
    assert.equal(clusterUi.applied.disabled, true);
    assert.ok(lowClustersStable.prices.length >= 1, `Expected price labels with limit 30, got ${JSON.stringify(lowClustersStable.prices)}`);
    assert.ok(lowClustersStable.prices.length <= 30, `Limit 30 produced ${lowClustersStable.prices.length} labels`);
    assert.ok(
      lowClustersStable.prices.length < farZoom11Stable.prices.length,
      `Limit-30 labels (${lowClustersStable.prices.length}) should be fewer than default-80 labels (${farZoom11Stable.prices.length})`
    );
  });

  const beforeHighClusterReload = await readState();
  const highClusterUi = await setClusterRangeThroughUi(page, 4);
  const highClustersZoom11 = await waitForMapReady('high cluster limit at zoom 11', {
    predicate: current => current.timeOrigin !== beforeHighClusterReload.timeOrigin
      && current.storedClusterSensitivity === '240'
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
  });
  const highClustersStable = await waitForPricesSettled('limit-240 prices settled', {
    predicate: current => current.timeOrigin === highClustersZoom11.timeOrigin
      && current.storedClusterSensitivity === '240'
  });

  await check('Upper cluster limit (240) adds more price labels than 30', () => {
    assert.equal(highClusterUi.before.value, '0');
    assert.equal(highClusterUi.applied.valueAfterInput, '4');
    assert.ok(
      highClustersStable.prices.length > lowClustersStable.prices.length,
      `Limit-240 labels (${highClustersStable.prices.length}) should exceed limit-30 labels (${lowClustersStable.prices.length})`
    );
  });

  const beforeClusterResetReload = await readState();
  const clusterResetUi = await setClusterRangeThroughUi(page, 1);
  const defaultClustersZoom11 = await waitForMapReady('default cluster limit at zoom 11', {
    predicate: current => current.timeOrigin !== beforeClusterResetReload.timeOrigin
      && current.storedClusterSensitivity === '80'
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
  });
  const defaultClustersStable = await waitForPricesSettled('default-80 prices settled', {
    predicate: current => current.timeOrigin === defaultClustersZoom11.timeOrigin
      && current.storedClusterSensitivity === '80'
  });

  await check('Returning cluster limit to 80 restores the default density', () => {
    assert.equal(clusterResetUi.before.value, '4');
    assert.equal(clusterResetUi.applied.valueAfterInput, '1');
    assert.ok(
      defaultClustersStable.prices.length > lowClustersStable.prices.length,
      `Default-80 labels (${defaultClustersStable.prices.length}) should exceed limit-30 labels (${lowClustersStable.prices.length})`
    );
  });

  // Reopen the panel without changing anything, capture it, then choose the
  // maximum distance (zoom 4, whole Russia).
  await page.send('Runtime.evaluate', {
    expression: `(() => {
      const host = document.getElementById('cian-full-map-control');
      const fab = host && host.shadowRoot.querySelector('.ci-fab');
      if (fab && fab.getAttribute('aria-expanded') !== 'true') fab.click();
    })()`,
    returnByValue: true
  });
  await sleep(500);
  await dismissSiteToasts(page);
  await captureScreenshot(page, 'screenshot-settings.png');

  const ymapsLinkResult = await page.send('Runtime.evaluate', {
    expression: `(() => {
      const host = document.getElementById('cian-full-map-control');
      const link = host && host.shadowRoot.getElementById('ci-ymaps-link');
      return JSON.stringify(link ? {
        href: link.getAttribute('href'),
        text: link.innerText.trim(),
        target: link.target,
        rel: link.rel,
        disabled: link.classList.contains('ci-ymaps-disabled'),
        ariaDisabled: link.getAttribute('aria-disabled')
      } : null);
    })()`,
    returnByValue: true
  });
  const ymapsLink = JSON.parse(ymapsLinkResult.result.value);
  const viewBeforeSettings = await readState();
  const farViewUrl = new URL(viewBeforeSettings.url);
  const [farLat, farLng] = farViewUrl.searchParams.get('center').split(',');
  const expectedYandexLl = `${farLng},${farLat}`;
  const expectedYandexZoom = String(Math.round(Number(farViewUrl.searchParams.get('zoom'))));
  const expectedYandexUrl = new URL('https://yandex.ru/maps/');
  expectedYandexUrl.searchParams.set('ll', expectedYandexLl);
  expectedYandexUrl.searchParams.set('z', expectedYandexZoom);
  expectedYandexUrl.searchParams.set('pt', `${expectedYandexLl},pm2rdm`);

  let yandexTab = null;
  const stopTargetWatch = browser.on(message => {
    if (message.method !== 'Target.targetCreated' && message.method !== 'Target.targetInfoChanged') {
      return;
    }
    const info = message.params.targetInfo;
    if (!yandexTab && info.type === 'page' && /^https:\/\/yandex\.ru\/maps\/?/.test(info.url)) {
      yandexTab = { targetId: info.targetId, url: info.url };
    }
  });
  await browser.send('Target.setDiscoverTargets', { discover: true });

  try {
    await check('The circle panel opens Yandex Maps at the current center and zoom', async () => {
      assert.ok(ymapsLink, 'Yandex Maps link is missing from the panel');
      assert.equal(ymapsLink.disabled, false);
      assert.equal(ymapsLink.ariaDisabled, null);
      assert.equal(ymapsLink.text, 'Открыть в Яндекс Картах');
      assert.equal(ymapsLink.target, '_blank');
      assert.match(ymapsLink.rel, /noopener/);
      assert.equal(ymapsLink.href, expectedYandexUrl.href);

      const linkPointResult = await page.send('Runtime.evaluate', {
        expression: `(() => {
          const rect = document.getElementById('cian-full-map-control').shadowRoot.getElementById('ci-ymaps-link').getBoundingClientRect();
          return JSON.stringify({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
        })()`,
        returnByValue: true
      });
      const linkPoint = JSON.parse(linkPointResult.result.value);
      await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: linkPoint.x, y: linkPoint.y });
      await page.send('Input.dispatchMouseEvent', {
        type: 'mousePressed', x: linkPoint.x, y: linkPoint.y, button: 'left', buttons: 1, clickCount: 1
      });
      await page.send('Input.dispatchMouseEvent', {
        type: 'mouseReleased', x: linkPoint.x, y: linkPoint.y, button: 'left', buttons: 0, clickCount: 1
      });
      const opened = await waitFor(async () => {
        if (yandexTab) {
          return yandexTab;
        }
        const list = await getJson(`http://127.0.0.1:${port}/json/list`);
        const tab = list.find(item => item.type === 'page' && /^https:\/\/yandex\.ru\/maps\/?/.test(item.url));
        return tab ? { targetId: tab.id, url: tab.url } : null;
      }, {
        timeout: 10000,
        interval: 200,
        label: 'Yandex Maps new tab'
      });
      const openedUrl = new URL(opened.url);
      assert.equal(openedUrl.hostname, 'yandex.ru');
      assert.match(openedUrl.pathname, /^\/maps\/?$/);
      assert.equal(openedUrl.searchParams.get('ll'), expectedYandexLl);
      assert.equal(openedUrl.searchParams.get('z'), expectedYandexZoom);
      assert.equal(openedUrl.searchParams.get('pt'), `${expectedYandexLl},pm2rdm`);
    });
  } finally {
    await browser.send('Target.setDiscoverTargets', { discover: false }).catch(() => {});
    stopTargetWatch();
    if (yandexTab) {
      await browser.send('Target.closeTarget', { targetId: yandexTab.targetId }).catch(() => {});
      await browser.send('Target.activateTarget', { targetId: kazanTarget.targetId }).catch(() => {});
    }
  }

  // Changing zoom inside one Cian precision bucket does not issue a new
  // cluster request. Existing price labels must stay on the map; crossing a
  // bucket must restart placement for fresh labels (tested below and above).
  await page.send('Runtime.evaluate', {
    expression: `(() => {
      const host = document.getElementById('cian-full-map-control');
      const fab = host && host.shadowRoot.querySelector('.ci-fab');
      if (fab && fab.getAttribute('aria-expanded') === 'true') fab.click();
    })()`,
    returnByValue: true
  });
  await page.send('Emulation.setFocusEmulationEnabled', { enabled: true });
  await page.send('Page.setWebLifecycleState', { state: 'active' });
  const refinementRequests = [];
  const stopRefinementWatch = page.on(message => {
    if (message.method === 'Network.requestWillBeSent'
      && /get-clusters-for-map/.test(message.params.request.url)
      && message.params.request.postData) {
      refinementRequests.push({ at: Date.now(), postData: message.params.request.postData });
    }
  });
  await page.send('Network.enable');
  await page.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 500 });
  const wheelAt = Date.now();
  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 500, deltaX: 0, deltaY: -240 });
  const zoom12 = await waitFor(async () => {
    const current = await readState();
    return current && current.ready === 'complete' && current.control
      && new URL(current.url).searchParams.get('zoom') === '12' ? current : null;
  }, { timeout: 12000, interval: 300, label: 'zoom 12 after wheel' });
  let deferredRefinement;
  try {
    deferredRefinement = await waitFor(() => (
      refinementRequests.length >= 2 ? refinementRequests.slice(0, 2) : null
    ), { timeout: 12000, interval: 200, label: 'two deferred refinements after zoom 11 → 12' });
  } catch (error) {
    const debugResult = await page.send('Runtime.evaluate', {
      expression: `JSON.stringify({
        debug: window.__cianRefineDebug ? {
          generation: window.__cianRefineDebug.priceRefinement.generation,
          timers: window.__cianRefineDebug.priceRefinement.timers.length,
          forcing: window.__cianRefineDebug.priceRefinement.forcing,
          hasStore: window.__cianRefineDebug.hasStore()
        } : null,
        url: location.href,
        prices: (document.body.innerText.match(/от [0-9,.]+ (?:млн|млрд|тыс)/g) || []).length
      })`,
      returnByValue: true
    });
    console.error('Refinement timeout debug:', JSON.stringify(refinementRequests), debugResult.result.value);
    stopRefinementWatch();
    throw error;
  }
  stopRefinementWatch();

  await check('After zooming, two deferred refinement requests arrive quickly, about half a second apart', () => {
    assert.ok(deferredRefinement.length >= 2, 'Expected two deferred cluster requests');
    const firstDelay = deferredRefinement[0].at - wheelAt;
    const gap = deferredRefinement[1].at - deferredRefinement[0].at;
    assert.ok(firstDelay >= 250, `Refinement started too early: ${firstDelay} ms after wheel`);
    assert.ok(gap >= 350, `Refinement passes were stacked: ${gap} ms apart`);
    for (const request of deferredRefinement) {
      assert.match(request.postData, /"currentZoom":12/);
    }
  });

  const zoom12Settled = await waitForPricesSettled('zoom 12 prices settled', {
    predicate: current => new URL(current.url).searchParams.get('zoom') === '12'
  });

  await page.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 500, deltaX: 0, deltaY: 240 });
  const backToZoom11 = await waitFor(async () => {
    const current = await readState();
    return current && current.ready === 'complete' && current.control
      && new URL(current.url).searchParams.get('zoom') === '11' && current.prices.length > 0 ? current : null;
  }, { timeout: 12000, interval: 300, label: 'zoom 11 after wheel back' });
  const backToZoom11Stable = await waitForPricesSettled('zoom 11 prices settled after wheel back', {
    predicate: current => new URL(current.url).searchParams.get('zoom') === '11'
  });

  await check('Price labels stay visible when zooming within a precision bucket and back', () => {
    assert.ok(zoom12, 'Map did not reach zoom 12');
    assert.ok(zoom12Settled.prices.length > 0, 'Price labels disappeared at zoom 12');
    assert.equal(backToZoom11.storedPriceZoom, '11');
    assert.ok(backToZoom11Stable.prices.length > 0, 'Price labels disappeared after zooming back to 11');
    assert.equal(backToZoom11.detailsVisiblePrecision, 6);
  });

  // Another completely different federal subject, still opened with a region
  // parameter. DNR must strip it again and the viewport must drive the prices.
  page.close();
  page = null;
  await browser.send('Target.closeTarget', { targetId: kazanTarget.targetId });

  const nskTarget = await browser.send('Target.createTarget', {
    url: 'https://www.cian.ru/map/?center=55.0302%2C82.9204&deal_type=sale&engine_version=2&offer_type=flat&region=2&zoom=11'
  });
  await browser.send('Target.activateTarget', { targetId: nskTarget.targetId });
  const novosibirsk = await waitFor(async () => {
    const current = await readState();
    if (current && current.ready === 'complete' && current.control && current.attr === 'active'
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
      && current.count > 0 && current.prices.length >= 3
      && new URL(current.url).searchParams.has('center')
      && Math.abs(Number(new URL(current.url).searchParams.get('center').split(',')[1]) - 82.9204) < 0.05) {
      return current;
    }
    return null;
  }, { timeout: 40000, interval: 500, label: 'Novosibirsk map opened from region=2 URL' });

  const novosibirskSettled = await waitForPricesSettled('Novosibirsk prices settled', {
    predicate: current => current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
      && Math.abs(Number(new URL(current.url).searchParams.get('center').split(',')[1]) - 82.9204) < 0.05
  });

  await check('Price setting persists, and Novosibirsk with region=2 opens regionless', () => {
    assert.ok(novosibirsk);
    assertNoRegionInUrl(novosibirskSettled);
    assert.equal(novosibirskSettled.control, true);
    assert.equal(novosibirskSettled.storedPriceZoom, '11');
    assert.equal(novosibirskSettled.detailsVisiblePrecision, 6);
    assert.ok(novosibirskSettled.count > 10000, `Unexpected Novosibirsk viewport count: ${novosibirskSettled.countText}`);
    assert.ok(novosibirskSettled.prices.length >= 3, `Expected price labels in Novosibirsk, got ${JSON.stringify(novosibirskSettled.prices)}`);
    assert.equal(new URL(novosibirskSettled.url).searchParams.get('room1'), null, 'New tab should not inherit the previous filter');
  });

  // Capture a full-page screenshot of this second city for the docs.
  const nskPage = await pageInfo();
  if (nskPage) {
    const nskClient = await connect(nskPage.webSocketDebuggerUrl);
    try {
      await nskClient.send('Page.enable');
      await nskClient.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await nskClient.send('Page.setWebLifecycleState', { state: 'active' });
      await dismissSiteToasts(nskClient);
      await captureScreenshot(nskClient, 'screenshot-novosibirsk.png');
    } finally {
      nskClient.close();
    }
  }

  // High zoom inside a residential complex: Cian marks many clusters as
  // pinType "peas" and its BalloonManager skips them. Far modes promote a
  // collision-free subset to detailed pins so their prices become visible.
  await browser.send('Target.closeTarget', { targetId: nskTarget.targetId });
  const highZoomTarget = await browser.send('Target.createTarget', {
    url: 'https://www.cian.ru/map/?center=55.5193%2C37.3460&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=16'
  });
  await browser.send('Target.activateTarget', { targetId: highZoomTarget.targetId });
  const highZoom = await waitForPricesSettled('high-zoom newbuilding prices settled', {
    predicate: current => new URL(current.url).searchParams.get('zoom') === '16'
      && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
      && Math.abs(Number(new URL(current.url).searchParams.get('center').split(',')[1]) - 37.346) < 0.05
  });

  await check('High-zoom green newbuilding pins also get price labels in a far mode', () => {
    assertNoRegionInUrl(highZoom);
    assert.equal(highZoom.control, true);
    assert.equal(highZoom.detailsVisiblePrecision, 6);
    assert.ok(highZoom.count > 10, `Unexpected high-zoom count: ${highZoom.countText}`);
    assert.ok(
      highZoom.prices.length >= 8,
      `Expected many promoted pea-cluster price labels at zoom 16, got ${JSON.stringify(highZoom.prices)}`
    );
  });

  const highZoomPage = await pageInfo();
  if (highZoomPage) {
    const highZoomClient = await connect(highZoomPage.webSocketDebuggerUrl);
    try {
      await highZoomClient.send('Page.enable');
      await highZoomClient.send('Runtime.enable');
      await highZoomClient.send('Emulation.setFocusEmulationEnabled', { enabled: true });
      await highZoomClient.send('Page.setWebLifecycleState', { state: 'active' });
      await dismissSiteToasts(highZoomClient);
      await captureScreenshot(highZoomClient, 'screenshot-newbuildings-zoom16.png');

      await highZoomClient.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 500 });
      await highZoomClient.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 500, deltaX: 0, deltaY: 240 });
      await waitFor(async () => {
        const current = await readState();
        return current && new URL(current.url).searchParams.get('zoom') === '15' ? current : null;
      }, { timeout: 15000, interval: 500, label: 'zoom 15 while zooming away from the newbuilding' });
      await waitForPricesSettled('zoom 15 prices settled before zooming back', {
        predicate: current => new URL(current.url).searchParams.get('zoom') === '15'
      });
      for (let zoomBackAttempt = 0; zoomBackAttempt < 3; zoomBackAttempt += 1) {
        await highZoomClient.send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: 720, y: 500 });
        await highZoomClient.send('Input.dispatchMouseEvent', { type: 'mouseWheel', x: 720, y: 500, deltaX: 0, deltaY: -240 });
        try {
          await waitFor(async () => {
            const current = await readState();
            return current && new URL(current.url).searchParams.get('zoom') === '16' ? current : null;
          }, { timeout: 5000, interval: 300, label: 'zoom 16 after wheel back' });
          break;
        } catch (error) {
          if (zoomBackAttempt === 2) {
            throw error;
          }
          await sleep(1000);
        }
      }
      const returnedHighZoom = await waitForPricesSettled('high-zoom prices settled after zooming away and back', {
        predicate: current => new URL(current.url).searchParams.get('zoom') === '16'
          && current.storedPriceZoom === '11'
      });
      await check('High-zoom prices return after zooming away and back', () => {
        assert.equal(returnedHighZoom.storedPriceZoom, '11');
        assert.ok(
          returnedHighZoom.prices.length >= 8,
          `Expected promoted prices to come back after zooming away and back, got ${JSON.stringify(returnedHighZoom.prices)}`
        );
      });

      await highZoomClient.send('Runtime.evaluate', {
        expression: `localStorage.setItem('cianFullMap.showAllPrices', '1');
          localStorage.setItem('cianFullMap.labelScale', '55');
          location.reload(); 'reloading'`,
        returnByValue: true
      });
      const allPricesZoom = await waitForPricesSettled('all-prices compact labels settled', {
        predicate: current => current.storedShowAllPrices === '1' && current.storedLabelScale === '55'
          && new URL(current.url).searchParams.get('zoom') === '16'
      });
      await check('All-prices mode and smaller labels add more price labels at high zoom', () => {
        assert.ok(
          allPricesZoom.prices.length > returnedHighZoom.prices.length,
          `All-prices labels (${allPricesZoom.prices.length}) should exceed packed labels (${returnedHighZoom.prices.length})`
        );
        assert.equal(allPricesZoom.storedShowAllPrices, '1');
        assert.equal(allPricesZoom.storedLabelScale, '55');
        assert.ok(allPricesZoom.pinScale && Number(allPricesZoom.pinScale) > 0.5 && Number(allPricesZoom.pinScale) < 0.6,
          `Unexpected CSS label scale: ${allPricesZoom.pinScale}`);
      });
      await dismissSiteToasts(highZoomClient);
      await captureScreenshot(highZoomClient, 'screenshot-all-prices-zoom16.png');

      const beforeMasterOff = await readState();
      const offClickResult = await highZoomClient.send('Runtime.evaluate', {
        expression: `(() => {
          const host = document.getElementById('cian-full-map-control');
          const shadow = host.shadowRoot;
          const fab = shadow.querySelector('.ci-fab');
          if (fab.getAttribute('aria-expanded') !== 'true') fab.click();
          const power = shadow.getElementById('ci-power');
          const text = power.textContent;
          power.click();
          return JSON.stringify({ text, stored: localStorage.getItem('cianFullMap.enabled') });
        })()`,
        returnByValue: true
      });
      const offClick = JSON.parse(offClickResult.result.value);
      let switchedOff = await waitFor(async () => {
        const current = await readState();
        return current && current.timeOrigin !== beforeMasterOff.timeOrigin && current.ready === 'complete'
          && current.storedEnabled === '0' && current.attr === null
          && current.control && current.hookInstalled === false ? current : null;
      }, { timeout: 45000, interval: 500, label: 'master switch off with a reloaded page' });
      await highZoomClient.send('Runtime.evaluate', {
        expression: `(() => {
          const shadow = document.getElementById('cian-full-map-control').shadowRoot;
          const fab = shadow.querySelector('.ci-fab');
          if (fab.getAttribute('aria-expanded') !== 'true') fab.click();
        })()`,
        returnByValue: true
      });
      switchedOff = await waitFor(async () => {
        const current = await readState();
        return current && current.controlExpanded === 'true' && current.ymapsHref
          && current.ymapsHref.startsWith('https://yandex.ru/maps/?') ? current : null;
      }, { timeout: 10000, interval: 300, label: 'disabled settings panel opens after switching off' });

      await check('Master switch turns off the page hook and all map controls but keeps Yandex Maps button', () => {
        assert.equal(offClick.text, 'Выключить');
        assert.equal(offClick.stored, '0');
        assert.equal(switchedOff.storedEnabled, '0');
        assert.equal(switchedOff.attr, null);
        assert.equal(switchedOff.hookInstalled, false);
        assert.equal(switchedOff.control, true);
        assert.equal(switchedOff.powerText, 'Включить');
        assert.equal(switchedOff.controlsDisabled, true);
        assert.equal(switchedOff.ymapsDisabled, false);
        assert.ok(switchedOff.ymapsHref && switchedOff.ymapsHref.startsWith('https://yandex.ru/maps/?'),
          `Unexpected disabled-state Yandex href: ${switchedOff.ymapsHref}`);
        assert.notEqual(switchedOff.detailsVisiblePrecision, 6);
        assert.notEqual(switchedOff.pinScale, '0.55');
      });

      await highZoomClient.send('Page.navigate', {
        url: 'https://www.cian.ru/map/?center=55.5193%2C37.3460&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=16'
      });
      const disabledWithRegionRaw = await waitFor(async () => {
        const current = await readState();
        return current && current.ready === 'complete' && current.control && current.storedEnabled === '0'
          && current.powerText === 'Включить'
          && new URL(current.url).searchParams.get('region') === '1' ? current : null;
      }, { timeout: 45000, interval: 500, label: 'disabled extension leaving region=1 untouched' });
      await highZoomClient.send('Runtime.evaluate', {
        expression: `(() => {
          const host = document.getElementById('cian-full-map-control');
          const shadow = host && host.shadowRoot;
          const fab = shadow && shadow.querySelector('.ci-fab');
          if (fab && fab.getAttribute('aria-expanded') !== 'true') fab.click();
        })()`,
        returnByValue: true
      });
      const disabledWithRegion = await waitFor(async () => {
        const current = await readState();
        return current && current.controlExpanded === 'true' && current.ymapsHref
          && current.ymapsHref.indexOf('yandex.ru/maps/') >= 0 ? current : null;
      }, { timeout: 10000, interval: 300, label: 'disabled settings panel opens' });

      await check('Disabled extension leaves Cian region URL untouched and the Yandex link still opens', () => {
        assert.equal(new URL(disabledWithRegion.url).searchParams.get('region'), '1');
        assert.equal(disabledWithRegion.hookInstalled, false);
        assert.equal(disabledWithRegion.detailsVisiblePrecision, 9);
        assert.equal(disabledWithRegion.control, true);
        assert.equal(disabledWithRegion.powerText, 'Включить');
        assert.equal(disabledWithRegion.controlsDisabled, true);
        assert.equal(disabledWithRegion.ymapsDisabled, false);
        assert.match(disabledWithRegion.ymapsHref, /^https:\/\/yandex\.ru\/maps\/\?/);
        assert.equal(new URL(disabledWithRegion.ymapsHref).searchParams.get('z'), '16');
        assert.ok(disabledWithRegion.ymapsHref.includes(
          new URL(disabledWithRegion.url).searchParams.get('center').split(',')[0]
        ), 'Yandex link should use the current center');
      });

      const enableClickResult = await highZoomClient.send('Runtime.evaluate', {
        expression: `(() => {
          const shadow = document.getElementById('cian-full-map-control').shadowRoot;
          const button = shadow.getElementById('ci-power');
          const text = button.textContent;
          button.click();
          return JSON.stringify({ text, stored: localStorage.getItem('cianFullMap.enabled') });
        })()`,
        returnByValue: true
      });
      const enableClick = JSON.parse(enableClickResult.result.value);
      const reenabledState = await waitFor(async () => {
        const current = await readState();
        return current && current.timeOrigin !== disabledWithRegion.timeOrigin && current.ready === 'complete'
          && current.storedEnabled === '1' && current.attr === 'active'
          && current.hookInstalled === true && current.control
          && current.powerText === 'Выключить' && current.controlsDisabled === false
          && !new URL(current.url).searchParams.has('region') ? current : null;
      }, { timeout: 45000, interval: 500, label: 'master switch on with reloaded regionless page' });
      const reenabledPrices = await waitForPricesSettled('re-enabled extension prices settled', {
        predicate: current => current.storedEnabled === '1' && current.detailsVisiblePrecision === 6
          && !new URL(current.url).searchParams.has('region')
      });
      await check('Master switch turns everything back on and enables the regionless DNR redirect again', () => {
        assert.equal(enableClick.text, 'Включить');
        assert.equal(enableClick.stored, '1');
        assert.equal(reenabledState.storedEnabled, '1');
        assert.equal(reenabledState.attr, 'active');
        assert.equal(reenabledState.hookInstalled, true);
        assert.equal(reenabledState.powerText, 'Выключить');
        assert.equal(reenabledState.controlsDisabled, false);
        assert.equal(reenabledPrices.detailsVisiblePrecision, 6);
        assertNoRegionInUrl(reenabledPrices);
        assert.equal(reenabledPrices.storedShowAllPrices, '1');
        assert.equal(reenabledPrices.storedLabelScale, '55');
        assert.ok(reenabledPrices.pinScale && Number(reenabledPrices.pinScale) > 0.5
          && Number(reenabledPrices.pinScale) < 0.6, `Expected compact label scale, got ${reenabledPrices.pinScale}`);
      });

      await highZoomClient.send('Page.navigate', {
        url: 'https://www.cian.ru/map/?center=56.0%2C44.0&deal_type=sale&engine_version=2&offer_type=flat&region=1&zoom=4'
      });
      await waitForMapReady('all-country map before selecting Вся Россия', {
        requirePrices: false,
        predicate: current => new URL(current.url).searchParams.get('zoom') === '4'
          && current.storedPriceZoom === '11' && current.detailsVisiblePrecision === 6
          && current.control === true
      });
      const beforeRussiaReload = await readState();
      await highZoomClient.send('Runtime.evaluate', {
        expression: `localStorage.setItem('cianFullMap.showAllPrices', '0');
          localStorage.setItem('cianFullMap.labelScale', '100');`,
        returnByValue: true
      });
      const russiaUi = await setPriceRangeThroughUi(highZoomClient, 2);
      const russiaZoom4 = await waitForMapReady('Вся Россия preset reloaded at zoom 4', {
        predicate: current => current.timeOrigin !== beforeRussiaReload.timeOrigin
          && new URL(current.url).searchParams.get('zoom') === '4'
          && current.storedPriceZoom === '4' && current.detailsVisiblePrecision === 3
      });
      const russiaSettled = await waitForPricesSettled('all-country prices settled', {
        predicate: current => new URL(current.url).searchParams.get('zoom') === '4'
          && current.storedPriceZoom === '4'
      });
      await dismissSiteToasts(highZoomClient);
      await captureScreenshot(highZoomClient, 'screenshot-russia-zoom4.png');

      await check('Вся Россия option shows prices on the all-country zoom 4 view', () => {
        assert.equal(russiaUi.before.caption, 'Масштаб');
        assert.deepEqual(russiaUi.before.ticks, ['Стандарт', 'Далеко', 'Вся Россия']);
        assert.equal(russiaUi.before.value, '1');
        assert.equal(russiaUi.applied.valueAfterInput, '2');
        assert.equal(russiaUi.applied.disabled, true);
        assert.ok(russiaZoom4);
        assertNoRegionInUrl(russiaSettled);
        assert.equal(russiaSettled.storedPriceZoom, '4');
        assert.equal(russiaSettled.detailsVisiblePrecision, 3);
        assert.ok(russiaSettled.count > 100000, `Expected all-country count, got ${russiaSettled.countText}`);
        assert.ok(russiaSettled.prices.length >= 3,
          `Expected price labels at zoom 4, got ${JSON.stringify(russiaSettled.prices)}`);
        assert.ok(russiaSettled.prices.length <= 80, `Far labels should be thinned, got ${russiaSettled.prices.length}`);
        assert.equal(russiaSettled.control, true);
      });
    } finally {
      highZoomClient.close();
    }
  }

  console.log(`\n${passed} live checks passed\n`);
}

try {
  await main();
} catch (error) {
  console.error('\nLIVE SMOKE TEST FAILED');
  console.error(error.stack || error);
  process.exitCode = 1;
} finally {
  try {
    if (page) page.close();
  } catch {}
  try {
    if (browser) {
      await Promise.race([browser.send('Browser.close').catch(() => {}), sleep(2000)]);
      browser.close();
    }
  } catch {}
  try {
    if (chrome && !chrome.killed) chrome.kill();
  } catch {}
  await sleep(800);
  try {
    fs.rmSync(profileDir, { recursive: true, force: true, maxRetries: 8, retryDelay: 250 });
  } catch {
    // A temporary Chrome profile left behind on Windows is harmless.
  }
}
