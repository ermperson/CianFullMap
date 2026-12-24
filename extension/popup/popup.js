(function initPopup() {
  'use strict';

  const MAP_URL = 'https://www.cian.ru/map/?deal_type=sale&offer_type=flat&engine_version=2';
  const CIAN_MAP_RE = /^https:\/\/(?:[a-z0-9-]+\.)?cian\.ru\/map\/?(?:[?#]|$)/i;

  const status = document.getElementById('status');
  const statusTitle = document.getElementById('status-title');
  const statusText = document.getElementById('status-text');
  const openMapButton = document.getElementById('open-map');

  function setStatus(state, title, text) {
    status.dataset.state = state;
    statusTitle.textContent = title;
    statusText.textContent = text;
  }

  try {
    chrome.tabs.query({ active: true, currentWindow: true }, function onActiveTab(tabs) {
      const tab = tabs && tabs[0];
      const onCianMap = Boolean(tab && tab.url && CIAN_MAP_RE.test(tab.url));

      if (chrome.runtime.lastError) {
        setStatus(
          'idle',
          'Расширение включено',
          'Откройте карту Циан — регион уберётся автоматически, останется только область просмотра.'
        );
        return;
      }

      if (onCianMap) {
        setStatus(
          'active',
          'Расширение активно на этой вкладке',
          'Карта уже открыта без привязки к выбранному региону.'
        );
      } else {
        setStatus(
          'idle',
          'Расширение включено',
          'Откройте карту Циан — регион уберётся автоматически, останется только область просмотра.'
        );
      }
    });
  } catch (_) {
    setStatus(
      'idle',
      'Расширение включено',
      'Откройте карту Циан — регион уберётся автоматически, останется только область просмотра.'
    );
  }

  openMapButton.addEventListener('click', function openMap() {
    try {
      chrome.tabs.create({ url: MAP_URL });
      window.close();
    } catch (_) {
      window.open(MAP_URL, '_blank', 'noopener');
    }
  });
})();
