(function cianFullMapPriceControl() {
  'use strict';

  if (window.top !== window) {
    return;
  }

  const core = window.CianFullMapCore;
  if (!core) {
    return;
  }

  try {
    core.migrateLegacyStorage(window.localStorage);
  } catch (_) {}

  const HOST_ID = 'cian-full-map-control';
  const ACTIVE_ATTR = 'data-cian-full-map';
  const levels = core.PRICE_DISTANCE_LEVELS;
  const clusterLevels = core.CLUSTER_SENSITIVITY_LEVELS;
  const sizeLevels = core.LABEL_SCALE_LEVELS;
  let host = null;
  let mountedHref = '';
  let isOpen = false;
  let range = null;
  let clusterRange = null;
  let sizeRange = null;
  let allPricesToggle = null;
  let powerButton = null;
  let labelSizeStyle = null;
  let rangeDisabled = false;
  let applying = false;
  let extensionEnabled = true;

  function isMapPage() {
    return /^\/map\/?$/.test(window.location.pathname);
  }

  function pageHookIsActive() {
    return document.documentElement.getAttribute(ACTIVE_ATTR) === 'active';
  }

  function readSavedPriceZoom() {
    try {
      return core.normalizePriceZoom(window.localStorage.getItem(core.PRICE_ZOOM_STORAGE_KEY));
    } catch (_) {
      return core.DEFAULT_PRICE_ZOOM;
    }
  }

  function readSavedClusterSensitivity() {
    try {
      return core.normalizeClusterSensitivity(window.localStorage.getItem(core.CLUSTER_SENSITIVITY_STORAGE_KEY));
    } catch (_) {
      return core.DEFAULT_CLUSTER_SENSITIVITY;
    }
  }

  function readSavedShowAllPrices() {
    try {
      return core.normalizeShowAllPrices(window.localStorage.getItem(core.SHOW_ALL_PRICES_STORAGE_KEY));
    } catch (_) {
      return false;
    }
  }

  function readSavedLabelScale() {
    try {
      return core.normalizeLabelScale(window.localStorage.getItem(core.LABEL_SCALE_STORAGE_KEY));
    } catch (_) {
      return core.DEFAULT_LABEL_SCALE;
    }
  }

  function readSavedEnabled() {
    try {
      return core.normalizeEnabled(window.localStorage.getItem(core.ENABLED_STORAGE_KEY));
    } catch (_) {
      return true;
    }
  }

  function sizeIndexForScale(scale) {
    const index = sizeLevels.indexOf(scale);
    return index >= 0 ? index : 0;
  }

  function applyLabelScaleStyle(scale) {
    const normalized = core.normalizeLabelScale(scale);
    if (!isMapPage() || !document.documentElement) {
      return;
    }
    if (!labelSizeStyle) {
      labelSizeStyle = document.createElement('style');
      labelSizeStyle.id = 'cian-full-map-label-scale';
      (document.head || document.documentElement).appendChild(labelSizeStyle);
    }
    labelSizeStyle.textContent = normalized === 100
      ? ''
      : '[data-testid="pin"], [data-testid="newbuilding-main-pin"], [data-testid="promo-pin"] { scale: '
        + (normalized / 100)
        + ' !important; transform-origin: 50% 100% !important; }';
  }

  function updateAllPricesVisual(enabled) {
    if (host) {
      host.shadowRoot.querySelector('.ci-wrap').dataset.all = String(Boolean(enabled));
    }
  }

  function updateYandexLink() {
    if (!host) {
      return;
    }

    const link = host.shadowRoot.getElementById('ci-ymaps-link');
    if (!link) {
      return;
    }

    const url = core.buildYandexMapsUrl(window.location.href);
    if (url) {
      link.href = url;
      link.classList.remove('ci-ymaps-disabled');
      link.removeAttribute('aria-disabled');
    } else {
      link.removeAttribute('href');
      link.classList.add('ci-ymaps-disabled');
      link.setAttribute('aria-disabled', 'true');
    }
  }

  function levelIndexForZoom(zoom) {
    const index = levels.findIndex(level => level.zoom === zoom);
    return index >= 0 ? index : 0;
  }

  function clusterIndexForLimit(limit) {
    const index = clusterLevels.findIndex(level => level.limit === limit);
    return index >= 0 ? index : 0;
  }

  function setOpen(nextOpen) {
    if (!host) {
      return;
    }

    isOpen = nextOpen;
    if (isOpen) {
      updateYandexLink();
    }
    const shadow = host.shadowRoot;
    const wrap = shadow.querySelector('.ci-wrap');
    const fab = shadow.querySelector('.ci-fab');
    const panel = shadow.querySelector('.ci-panel');

    wrap.dataset.open = String(isOpen);
    fab.setAttribute('aria-expanded', String(isOpen));
    panel.setAttribute('aria-hidden', String(!isOpen));
  }

  function placeHost() {
    if (!host) {
      return;
    }

    if (window.innerWidth < 720) {
      host.style.left = '12px';
      host.style.right = 'auto';
      host.style.transform = 'none';
    } else {
      host.style.left = '50%';
      host.style.right = 'auto';
      host.style.transform = 'translateX(-50%)';
    }
  }

  function unmount() {
    if (host) {
      host.remove();
    }
    host = null;
    mountedHref = '';
    isOpen = false;
    range = null;
    clusterRange = null;
    sizeRange = null;
    allPricesToggle = null;
    powerButton = null;
    if (labelSizeStyle) {
      labelSizeStyle.remove();
      labelSizeStyle = null;
    }
  }

  function updateLevelPreview(zoom) {
    if (!host) {
      return;
    }

    const level = core.getPriceLevel(zoom);
    const shadow = host.shadowRoot;
    const title = shadow.getElementById('ci-level-title');
    const hint = shadow.getElementById('ci-level-hint');
    if (title) {
      title.textContent = level.title;
    }
    if (hint) {
      hint.textContent = level.hint;
    }
  }

  function updateClusterPreview(count) {
    if (!host) {
      return;
    }

    const level = core.getClusterSensitivityLevel(count);
    const shadow = host.shadowRoot;
    const title = shadow.getElementById('ci-cluster-title');
    const hint = shadow.getElementById('ci-cluster-hint');
    if (title) {
      title.textContent = level.title;
    }
    if (hint) {
      hint.textContent = level.hint;
    }
  }

  function updateRangeDisabled() {
    const disabled = rangeDisabled || !extensionEnabled;
    if (range) {
      range.disabled = disabled;
    }
    if (clusterRange) {
      clusterRange.disabled = disabled;
    }
    if (sizeRange) {
      sizeRange.disabled = disabled;
    }
    if (allPricesToggle) {
      allPricesToggle.disabled = disabled;
    }
  }

  function sendEnabledToBackground(enabled) {
    return new Promise(function sendToggle(resolve, reject) {
      try {
        if (typeof chrome === 'undefined' || !chrome.runtime
          || typeof chrome.runtime.sendMessage !== 'function') {
          reject(new Error('background unavailable'));
          return;
        }
        let settled = false;
        const timer = window.setTimeout(function waitForBackground() {
          if (!settled) {
            settled = true;
            reject(new Error('background timeout'));
          }
        }, 5000);
        chrome.runtime.sendMessage({
          type: 'cian-full-map:set-enabled',
          enabled: enabled
        }, function onBackgroundResponse(response) {
          if (settled) {
            return;
          }
          settled = true;
          window.clearTimeout(timer);
          const error = chrome.runtime.lastError;
          if (error || !response || !response.ok) {
            reject(new Error(String((error && error.message)
              || (response && response.error) || 'background error')));
            return;
          }
          resolve(response);
        });
      } catch (error) {
        reject(error);
      }
    });
  }

  function toggleExtensionEnabled() {
    if (!host || !powerButton || rangeDisabled) {
      return;
    }

    const nextEnabled = !extensionEnabled;
    const previousEnabled = extensionEnabled;
    const shadow = host.shadowRoot;
    applying = true;
    rangeDisabled = true;
    updateRangeDisabled();
    powerButton.disabled = true;
    shadow.querySelector('.ci-wrap').classList.add('ci-applying');

    try {
      window.localStorage.setItem(core.ENABLED_STORAGE_KEY, nextEnabled ? '1' : '0');
    } catch (_) {
      applying = false;
      rangeDisabled = false;
      updateRangeDisabled();
      powerButton.disabled = false;
      shadow.querySelector('.ci-wrap').classList.remove('ci-applying');
      powerButton.title = 'Не удалось сохранить настройку в этом браузере';
      return;
    }

    sendEnabledToBackground(nextEnabled).then(function reloadAfterToggle() {
      window.setTimeout(function reloadWithMasterSwitch() {
        window.location.reload();
      }, 90);
    }).catch(function revertFailedToggle() {
      try {
        window.localStorage.setItem(core.ENABLED_STORAGE_KEY, previousEnabled ? '1' : '0');
      } catch (_) {}
      applying = false;
      rangeDisabled = false;
      updateRangeDisabled();
      powerButton.disabled = false;
      shadow.querySelector('.ci-wrap').classList.remove('ci-applying');
      powerButton.title = 'Не удалось переключить расширение. Попробуйте ещё раз.';
    });
  }

  function applySettingAndReload(storageKey, value, hintId) {
    if (rangeDisabled || !host) {
      return;
    }

    try {
      window.localStorage.setItem(storageKey, String(value));
    } catch (_) {
      const hint = hintId ? host.shadowRoot.getElementById(hintId) : null;
      if (hint) {
        hint.textContent = 'Не удалось сохранить настройку в этом браузере';
      }
      return;
    }

    applying = true;
    rangeDisabled = true;
    updateRangeDisabled();
    host.shadowRoot.querySelector('.ci-wrap').classList.add('ci-applying');
    const hint = hintId ? host.shadowRoot.getElementById(hintId) : null;
    if (hint) {
      hint.textContent = 'Применяем и обновляем карту…';
    }

    window.setTimeout(function reloadWithNewPriceZoom() {
      window.location.reload();
    }, 90);
  }

  function applyLevelFromRange() {
    if (!range || rangeDisabled || !host) {
      return;
    }

    const level = levels[Number(range.value)] || levels[0];
    applySettingAndReload(core.PRICE_ZOOM_STORAGE_KEY, level.zoom, 'ci-level-hint');
  }

  function applyClusterCountFromRange() {
    if (!clusterRange || rangeDisabled || !host) {
      return;
    }

    const level = clusterLevels[Number(clusterRange.value)] || clusterLevels[0];
    applySettingAndReload(core.CLUSTER_SENSITIVITY_STORAGE_KEY, level.limit, 'ci-cluster-hint');
  }

  function applyShowAllFromToggle() {
    if (!allPricesToggle || rangeDisabled || !host) {
      return;
    }
    updateAllPricesVisual(allPricesToggle.checked);
    applySettingAndReload(core.SHOW_ALL_PRICES_STORAGE_KEY, allPricesToggle.checked ? '1' : '0', null);
  }

  function applySizeFromRange() {
    if (!sizeRange || rangeDisabled || !host) {
      return;
    }
    const scale = sizeLevels[Number(sizeRange.value)] || sizeLevels[0];
    applySettingAndReload(core.LABEL_SCALE_STORAGE_KEY, scale, null);
  }

  function mount() {
    if (host || !isMapPage()) {
      return;
    }

    extensionEnabled = readSavedEnabled();
    if (extensionEnabled && !pageHookIsActive()) {
      return;
    }

    host = document.createElement('div');
    host.id = HOST_ID;
    host.style.cssText = [
      'all: initial',
      'position: fixed',
      'bottom: 18px',
      'z-index: 2147483646',
      'display: block',
      'width: auto',
      'height: auto',
      'margin: 0',
      'padding: 0',
      'pointer-events: none'
    ].join(';');
    placeHost();

    const shadow = host.attachShadow({ mode: 'open' });
    shadow.innerHTML = [
      '<style>',
      ':host { all: initial; }',
      '*, *::before, *::after { box-sizing: border-box; }',
      '.ci-wrap {',
      '  --ci-ink: #18233e;',
      '  --ci-muted: #65728d;',
      '  --ci-violet: #5b36d6;',
      '  --ci-cyan: #49e2c1;',
      '  position: relative;',
      '  display: block;',
      '  width: max-content;',
      '  max-width: calc(100vw - 24px);',
      '  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Arial, sans-serif;',
      '  font-size: 12px;',
      '  font-weight: 400;',
      '  line-height: 1.3;',
      '  color: var(--ci-ink);',
      '  text-align: left;',
      '  -webkit-font-smoothing: antialiased;',
      '}',
      '.ci-fab {',
      '  all: unset;',
      '  position: relative;',
      '  box-sizing: border-box;',
      '  display: grid;',
      '  place-items: center;',
      '  width: 32px;',
      '  height: 32px;',
      '  margin: 0 auto;',
      '  border: 1px solid rgba(255, 255, 255, .2);',
      '  border-radius: 50%;',
      '  background: linear-gradient(135deg, #2d1d76 0%, #4d2db9 58%, #5b36d6 100%);',
      '  box-shadow: 0 7px 20px rgba(25, 17, 74, .3), 0 2px 5px rgba(25, 17, 74, .22);',
      '  color: #fff;',
      '  cursor: pointer;',
      '  pointer-events: auto;',
      '  user-select: none;',
      '  transition: transform .18s ease, box-shadow .18s ease, filter .18s ease;',
      '}',
      '.ci-fab:hover { transform: translateY(-2px) scale(1.04); filter: brightness(1.08); box-shadow: 0 10px 24px rgba(25, 17, 74, .38), 0 2px 5px rgba(25, 17, 74, .22); }',
      '.ci-fab:active { transform: translateY(0) scale(1); }',
      '.ci-fab:focus-visible { outline: 3px solid #35d8ff; outline-offset: 3px; }',
      '.ci-fab-symbol { display: block; font-size: 15px; font-weight: 800; line-height: 1; transform: translateY(-1px); }',
      '.ci-fab::after { position: absolute; right: 0; bottom: 2px; width: 6px; height: 6px; border: 1.5px solid #3b23a3; border-radius: 50%; background: var(--ci-cyan); box-shadow: 0 0 5px rgba(73, 226, 193, .5); content: ""; }',
      '.ci-wrap[data-open="true"] .ci-fab { transform: translateY(-1px); filter: brightness(1.08); }',
      '.ci-panel {',
      '  position: absolute;',
      '  left: 50%;',
      '  bottom: calc(100% + 11px);',
      '  width: 314px;',
      '  max-width: calc(100vw - 24px);',
      '  max-height: calc(100vh - 92px);',
      '  overflow-y: auto;',
      '  overscroll-behavior: contain;',
      '  padding: 16px 16px 13px;',
      '  border: 1px solid rgba(91, 54, 214, .13);',
      '  border-radius: 18px;',
      '  background: #fff;',
      '  box-shadow: 0 18px 50px rgba(24, 28, 67, .25), 0 3px 10px rgba(24, 28, 67, .12);',
      '  pointer-events: auto;',
      '  transform: translateX(-50%) translateY(0) scale(1);',
      '  transform-origin: 50% 100%;',
      '  opacity: 1;',
      '  visibility: visible;',
      '  transition: opacity .16s ease, transform .18s ease, visibility .18s;',
      '}',
      '.ci-wrap[data-open="false"] .ci-panel { opacity: 0; visibility: hidden; transform: translateX(-50%) translateY(8px) scale(.975); pointer-events: none; }',
      '.ci-panel-head { display: flex; align-items: center; gap: 10px; margin-bottom: 13px; }',
      '.ci-panel-mark { flex: 0 0 auto; display: grid; place-items: center; width: 32px; height: 32px; border-radius: 10px; background: linear-gradient(135deg, #35208d, #5b36d6); color: #fff; font-size: 16px; font-weight: 800; line-height: 1; box-shadow: inset 0 0 0 1px rgba(255, 255, 255, .12); }',
      '.ci-panel-heading { display: flex; flex: 1 1 auto; flex-direction: column; gap: 2px; min-width: 0; }',
      '.ci-panel-heading strong { font-size: 14px; font-weight: 700; line-height: 1.25; color: var(--ci-ink); }',
      '.ci-panel-heading span { font-size: 11px; line-height: 1.35; color: #7a87a3; }',
      '.ci-power { all: unset; flex: 0 0 auto; box-sizing: border-box; padding: 7px 9px; border: 1px solid #ded8f5; border-radius: 9px; background: #f8f6ff; color: #3e2ba6; font: inherit; font-size: 10.5px; font-weight: 700; line-height: 1; white-space: nowrap; cursor: pointer; pointer-events: auto; transition: background .16s ease, border-color .16s ease; }',
      '.ci-power:hover { background: #f0ecff; border-color: #c8bcf4; }',
      '.ci-power:focus-visible { outline: 3px solid #35d8ff; outline-offset: 2px; }',
      '.ci-power:disabled { opacity: .55; cursor: progress; }',
      '.ci-wrap[data-enabled="false"] .ci-fab { filter: grayscale(.65); opacity: .86; }',
      '.ci-wrap[data-enabled="false"] .ci-block, .ci-wrap[data-enabled="false"] .ci-all-row { opacity: .42; }',
      '.ci-wrap[data-enabled="false"] .ci-range, .ci-wrap[data-enabled="false"] .ci-toggle-label { pointer-events: none; }',
      '.ci-current { display: flex; flex-direction: column; gap: 2px; min-height: 37px; margin-bottom: 9px; }',
      '.ci-current strong { font-size: 12.5px; font-weight: 700; line-height: 1.25; color: var(--ci-violet); }',
      '.ci-current span { font-size: 11.5px; line-height: 1.35; color: #4f5d79; }',
      '.ci-block + .ci-block { margin-top: 12px; padding-top: 11px; border-top: 1px solid #edf0f8; }',
      '.ci-block .ci-current { margin-bottom: 8px; }',
      '.ci-cluster-caption { margin-bottom: 4px; font-size: 11px; font-weight: 700; letter-spacing: 0; color: #5b4ba0; }',
      '.ci-tick-default { color: #4f3da5 !important; font-weight: 700 !important; }',
      '.ci-tick-default small { display: block; margin-top: 1px; font-size: 7.5px; font-weight: 600; line-height: 1.1; color: #7d70b3; }',
      '.ci-all-row { margin-top: 7px; }',
      '.ci-toggle-label { display: flex; align-items: flex-start; gap: 9px; cursor: pointer; pointer-events: auto; }',
      '.ci-toggle-input { appearance: auto; width: 16px; height: 16px; margin: 2px 0 0; accent-color: #5b36d6; cursor: pointer; }',
      '.ci-toggle-text { display: flex; flex-direction: column; gap: 2px; }',
      '.ci-toggle-text strong { font-size: 12px; font-weight: 700; line-height: 1.25; color: var(--ci-ink); }',
      '.ci-toggle-text span { font-size: 10.5px; line-height: 1.3; color: #65728d; }',
      '.ci-size-head { display: flex; align-items: baseline; justify-content: space-between; margin-bottom: 5px; }',
      '.ci-size-head strong { font-size: 12px; font-weight: 700; color: var(--ci-ink); }',
      '.ci-size-head span { font-size: 11px; font-weight: 700; color: #5b4ba0; }',
      '.ci-range { all: unset; box-sizing: border-box; display: block; width: 100%; height: 20px; margin: 0; cursor: pointer; -webkit-appearance: none; appearance: none; }',
      '.ci-range::-webkit-slider-runnable-track { height: 5px; border-radius: 999px; background: linear-gradient(90deg, #6e51e3 0%, #7a58ec 33%, #8c65f2 66%, #a083fb 100%); }',
      '.ci-range::-webkit-slider-thumb { -webkit-appearance: none; width: 18px; height: 18px; margin-top: -6.5px; border: 3px solid #fff; border-radius: 50%; background: #4d2db9; box-shadow: 0 1px 5px rgba(39, 25, 103, .4); cursor: grab; }',
      '.ci-range::-moz-range-track { height: 5px; border-radius: 999px; background: linear-gradient(90deg, #6e51e3 0%, #a083fb 100%); }',
      '.ci-range::-moz-range-thumb { width: 14px; height: 14px; border: 3px solid #fff; border-radius: 50%; background: #4d2db9; box-shadow: 0 1px 5px rgba(39, 25, 103, .4); cursor: grab; }',
      '.ci-range:focus-visible { outline: 2px solid #35d8ff; outline-offset: 4px; border-radius: 999px; }',
      '.ci-range:disabled { opacity: .6; cursor: progress; }',
      '.ci-ticks { display: flex; justify-content: space-between; gap: 2px; margin-top: 2px; }',
      '.ci-ticks span { font-size: 9px; line-height: 1.25; font-weight: 500; color: #8791a8; white-space: nowrap; }',
      '.ci-ticks span:first-child { color: #56627e; }',
      '.ci-ticks-five span { font-size: 8.5px; }',
      '.ci-ymaps { display: flex; align-items: center; justify-content: center; gap: 7px; min-height: 36px; margin-top: 12px; padding: 0 12px; border: 1px solid #ded8f5; border-radius: 11px; background: #f8f6ff; color: #3e2ba6; text-decoration: none; font-size: 11.5px; font-weight: 700; line-height: 1.2; pointer-events: auto; transition: background .16s ease, border-color .16s ease; }',
      '.ci-ymaps:hover { background: #f0ecff; border-color: #c8bcf4; }',
      '.ci-ymaps:focus-visible { outline: 3px solid #35d8ff; outline-offset: 2px; }',
      '.ci-ymaps svg { flex: 0 0 auto; display: block; width: 14px; height: 14px; }',
      '.ci-ymaps-disabled { opacity: .55; pointer-events: none; }',
      '.ci-applying .ci-panel-mark { animation: ci-pulse 1s ease-in-out infinite; }',
      '@keyframes ci-pulse { 50% { transform: scale(.9); opacity: .7; } }',
      '@media (max-width: 720px) { .ci-panel { left: 0; transform: translateY(0) scale(1); transform-origin: 0 100%; } .ci-wrap[data-open="false"] .ci-panel { transform: translateY(8px) scale(.975); } }',
      '@media (prefers-reduced-motion: reduce) { .ci-fab, .ci-panel { transition: none; } .ci-applying .ci-panel-mark { animation: none; } }',
      '</style>',
      '<div class="ci-wrap" data-open="false">',
      '  <section class="ci-panel" id="ci-panel" role="dialog" aria-label="Настройки цен и кластеров на карте" aria-hidden="true">',
      '    <div class="ci-panel-head">',
      '      <span class="ci-panel-mark" aria-hidden="true">₽</span>',
      '      <span class="ci-panel-heading"><strong>CianFullMap</strong></span>',
      '      <button class="ci-power" id="ci-power" type="button">Выключить</button>',
      '    </div>',
      '    <div class="ci-block">',
      '      <div class="ci-cluster-caption">Масштаб</div>',
      '      <input class="ci-range" id="ci-range" type="range" min="0" max="2" step="1" value="0" aria-label="Масштаб показа цен">',
      '      <div class="ci-ticks" aria-hidden="true"><span>Стандарт</span><span>Далеко</span><span>Вся Россия</span></div>',
      '    </div>',
      '    <div class="ci-block ci-block-cluster">',
      '      <div class="ci-cluster-caption">Группировка</div>',
      '      <input class="ci-range" id="ci-cluster-range" type="range" min="0" max="4" step="1" value="0" aria-label="Группировка: сколько самых крупных групп показывать с ценой">',
      '      <div class="ci-ticks ci-ticks-five" aria-hidden="true"><span>30</span><span class="ci-tick-default">80<small>по умолч.</small></span><span>160</span><span>200</span><span>240</span></div>',
      '      <div class="ci-all-row">',
      '        <label class="ci-toggle-label" for="ci-all-toggle">',
      '          <input class="ci-toggle-input" id="ci-all-toggle" type="checkbox">',
      '          <span class="ci-toggle-text"><strong>Все ценники</strong></span>',
      '        </label>',
      '      </div>',
      '    </div>',
      '    <div class="ci-block">',
      '      <div class="ci-size-head"><strong>Размер ценников</strong><span id="ci-size-value">100%</span></div>',
      '      <input class="ci-range" id="ci-size-range" type="range" min="0" max="3" step="1" value="0" aria-label="Размер ценников">',
      '      <div class="ci-ticks" aria-hidden="true"><span>100%</span><span>85%</span><span>70%</span><span>55%</span></div>',
      '    </div>',
      '    <a class="ci-ymaps" id="ci-ymaps-link" href="https://yandex.ru/maps/" target="_blank" rel="noopener noreferrer">',
      '      <svg viewBox="0 0 16 16" fill="none" aria-hidden="true"><path d="M6.2 3.2h6.6v6.6M12.5 3.5 4 12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></svg>',
      '      <span>Открыть в Яндекс Картах</span>',
      '    </a>',
      '  </section>',
      '  <button class="ci-fab" id="ci-fab" type="button" aria-expanded="false" aria-controls="ci-panel" aria-label="Настроить цены и кластеры на карте" title="Настройки цен и кластеров">',
      '    <span class="ci-fab-symbol" aria-hidden="true">₽</span>',
      '  </button>',
      '</div>'
    ].join('\n');
    shadow.querySelector('.ci-wrap').dataset.enabled = String(extensionEnabled);

    (document.documentElement || document.body).appendChild(host);
    mountedHref = window.location.href;
    applying = false;
    rangeDisabled = false;

    range = shadow.getElementById('ci-range');
    const savedZoom = readSavedPriceZoom();
    range.value = String(levelIndexForZoom(savedZoom));
    updateLevelPreview(savedZoom);

    range.addEventListener('input', function onRangeInput() {
      if (range && !rangeDisabled) {
        updateLevelPreview(levels[Number(range.value)].zoom);
      }
    });
    range.addEventListener('change', applyLevelFromRange);

    clusterRange = shadow.getElementById('ci-cluster-range');
    const savedSensitivity = readSavedClusterSensitivity();
    clusterRange.value = String(clusterIndexForLimit(savedSensitivity));
    updateClusterPreview(savedSensitivity);

    clusterRange.addEventListener('input', function onClusterRangeInput() {
      if (clusterRange && !rangeDisabled) {
        updateClusterPreview(clusterLevels[Number(clusterRange.value)].limit);
      }
    });
    clusterRange.addEventListener('change', applyClusterCountFromRange);

    allPricesToggle = shadow.getElementById('ci-all-toggle');
    const savedAllPrices = readSavedShowAllPrices();
    allPricesToggle.checked = savedAllPrices;
    updateAllPricesVisual(savedAllPrices);
    allPricesToggle.addEventListener('change', applyShowAllFromToggle);

    sizeRange = shadow.getElementById('ci-size-range');
    const savedScale = readSavedLabelScale();
    sizeRange.value = String(sizeIndexForScale(savedScale));
    const sizeValue = shadow.getElementById('ci-size-value');
    if (sizeValue) {
      sizeValue.textContent = `${savedScale}%`;
    }
    sizeRange.addEventListener('input', function onSizeRangeInput() {
      if (sizeRange && !rangeDisabled) {
        const scale = sizeLevels[Number(sizeRange.value)] || sizeLevels[0];
        const value = shadow.getElementById('ci-size-value');
        if (value) {
          value.textContent = `${scale}%`;
        }
      }
    });
    sizeRange.addEventListener('change', applySizeFromRange);
    if (extensionEnabled) {
      applyLabelScaleStyle(savedScale);
    }

    powerButton = shadow.getElementById('ci-power');
    powerButton.textContent = extensionEnabled ? 'Выключить' : 'Включить';
    powerButton.title = extensionEnabled
      ? 'Выключить расширение и все его изменения на карте'
      : 'Включить расширение снова';
    powerButton.addEventListener('click', function onPowerClick(event) {
      event.stopPropagation();
      toggleExtensionEnabled();
    });
    updateRangeDisabled();

    shadow.getElementById('ci-fab').addEventListener('click', function onFabClick(event) {
      event.stopPropagation();
      setOpen(!isOpen);
      if (isOpen) {
        window.requestAnimationFrame(function focusRange() {
          if (range && !rangeDisabled) {
            range.focus({ preventScroll: true });
          }
        });
      }
    });

    shadow.getElementById('ci-ymaps-link').addEventListener('click', updateYandexLink);
  }

  function updateControl() {
    if (!isMapPage()) {
      unmount();
      return;
    }

    const enabled = readSavedEnabled();
    if (!applying && host && enabled !== extensionEnabled) {
      window.location.reload();
      return;
    }
    if (enabled && !pageHookIsActive()) {
      unmount();
      return;
    }

    if (!host) {
      mount();
    } else if (mountedHref !== window.location.href) {
      mountedHref = window.location.href;
    }

    if (host && isOpen) {
      updateYandexLink();
    }
  }

  function closeOnOutsideClick(event) {
    if (isOpen && host && !event.composedPath().includes(host)) {
      setOpen(false);
    }
  }

  function closeOnEscape(event) {
    if (isOpen && (event.key === 'Escape' || event.key === 'Esc')) {
      setOpen(false);
    }
  }

  document.addEventListener('pointerdown', closeOnOutsideClick, true);
  document.addEventListener('keydown', closeOnEscape, true);
  window.addEventListener('resize', placeHost, { passive: true });
  window.addEventListener('pagehide', unmount);

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', updateControl, { once: true });
  } else {
    updateControl();
  }

  let attempts = 0;
  const retry = window.setInterval(function waitForMapHook() {
    attempts += 1;
    updateControl();
    if (host || attempts > 50) {
      window.clearInterval(retry);
    }
  }, 100);

  window.setInterval(updateControl, 1000);
})();
