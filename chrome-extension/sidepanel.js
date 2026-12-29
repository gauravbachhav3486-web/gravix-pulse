(function () {
  const APP_URL = 'https://gravix-pulse.onrender.com';
  const LOAD_TIMEOUT_MS = 12000;

  const frame = document.getElementById('copilot-frame');
  const loadingOverlay = document.getElementById('loading-overlay');
  const offlineOverlay = document.getElementById('offline-overlay');
  const offlineReason = document.getElementById('offline-reason');
  const retryBtn = document.getElementById('retry-btn');

  let loadTimer = null;
  let hasLoaded = false;

  function clearLoadTimer() {
    if (loadTimer !== null) {
      window.clearTimeout(loadTimer);
      loadTimer = null;
    }
  }

  function showLoading() {
    loadingOverlay.classList.remove('hidden');
    offlineOverlay.classList.add('hidden');
  }

  function showFrame() {
    hasLoaded = true;
    clearLoadTimer();
    loadingOverlay.classList.add('hidden');
    offlineOverlay.classList.add('hidden');
  }

  function showOffline(message) {
    clearLoadTimer();
    loadingOverlay.classList.add('hidden');
    offlineReason.textContent = message;
    offlineOverlay.classList.remove('hidden');
  }

  function loadCopilot() {
    hasLoaded = false;
    if (!navigator.onLine) {
      showOffline(
        'Your browser appears to be offline. Reconnect to the internet and press Retry.'
      );
      return;
    }

    showLoading();
    clearLoadTimer();
    loadTimer = window.setTimeout(() => {
      if (!hasLoaded) {
        showOffline(
          'The server is taking longer than expected to respond. Press Retry or open Gravix-Pulse in a new tab.'
        );
      }
    }, LOAD_TIMEOUT_MS);

    frame.src = APP_URL;
  }

  frame.addEventListener('load', () => {
    if (!navigator.onLine) {
      showOffline(
        'Your browser appears to be offline. Reconnect to the internet and press Retry.'
      );
      return;
    }
    showFrame();
  });

  frame.addEventListener('error', () => {
    showOffline(
      'Unable to load Gravix-Pulse inside the side panel. Press Retry or open it in a new tab.'
    );
  });

  retryBtn.addEventListener('click', () => {
    loadCopilot();
  });

  window.addEventListener('offline', () => {
    if (!hasLoaded) {
      showOffline(
        'Your browser appears to be offline. Reconnect to the internet and press Retry.'
      );
    }
  });

  window.addEventListener('online', () => {
    if (!hasLoaded) {
      loadCopilot();
    }
  });

  // Start initial load watchdog right away (iframe already has initial src).
  if (!navigator.onLine) {
    showOffline(
      'Your browser appears to be offline. Reconnect to the internet and press Retry.'
    );
  } else {
    loadTimer = window.setTimeout(() => {
      if (!hasLoaded) {
        showOffline(
          'The server is taking longer than expected to respond. Press Retry or open Gravix-Pulse in a new tab.'
        );
      }
    }, LOAD_TIMEOUT_MS);
  }
})();
