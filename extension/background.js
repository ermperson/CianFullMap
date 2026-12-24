(function cianFullMapBackground() {
  'use strict';

  const RULESET_ID = 'regionless_map_navigation';
  const ENABLED_STORAGE_KEY = 'cianFullMap.enabled';
  const LEGACY_ENABLED_STORAGE_KEY = 'cianAllRegions.enabled';

  function updateRuleset(enabled) {
    return chrome.declarativeNetRequest.updateEnabledRulesets(enabled
      ? { enableRulesetIds: [RULESET_ID], disableRulesetIds: [] }
      : { enableRulesetIds: [], disableRulesetIds: [RULESET_ID] });
  }

  async function setEnabled(enabled) {
    const value = enabled !== false;
    await chrome.storage.local.set({ [ENABLED_STORAGE_KEY]: value });
    await chrome.storage.local.remove(LEGACY_ENABLED_STORAGE_KEY);
    await updateRuleset(value);
    return value;
  }

  async function readStoredEnabled() {
    const data = await chrome.storage.local.get([ENABLED_STORAGE_KEY, LEGACY_ENABLED_STORAGE_KEY]);
    const value = data[ENABLED_STORAGE_KEY] !== undefined
      ? data[ENABLED_STORAGE_KEY]
      : data[LEGACY_ENABLED_STORAGE_KEY];
    if (data[ENABLED_STORAGE_KEY] === undefined && data[LEGACY_ENABLED_STORAGE_KEY] !== undefined) {
      await chrome.storage.local.set({ [ENABLED_STORAGE_KEY]: value });
      await chrome.storage.local.remove(LEGACY_ENABLED_STORAGE_KEY);
    }
    return value !== false;
  }

  async function syncFromStorage() {
    const enabled = await readStoredEnabled();
    await updateRuleset(enabled);
    return enabled;
  }

  chrome.runtime.onInstalled.addListener(function onInstalled() {
    syncFromStorage().catch(function ignoreSyncError() {});
  });

  chrome.runtime.onStartup.addListener(function onStartup() {
    syncFromStorage().catch(function ignoreSyncError() {});
  });

  chrome.runtime.onMessage.addListener(function onMessage(message, _sender, sendResponse) {
    if (!message || typeof message !== 'object') {
      return false;
    }

    if (message.type === 'cian-full-map:set-enabled') {
      setEnabled(message.enabled !== false).then(function respond(result) {
        sendResponse({ ok: true, enabled: result });
      }).catch(function respondError(error) {
        sendResponse({ ok: false, error: String(error && error.message ? error.message : error) });
      });
      return true;
    }

    if (message.type === 'cian-full-map:get-enabled') {
      readStoredEnabled().then(function respond(enabled) {
        sendResponse({ ok: true, enabled });
      }).catch(function respondError(error) {
        sendResponse({ ok: false, error: String(error && error.message ? error.message : error) });
      });
      return true;
    }

    return false;
  });
})();
