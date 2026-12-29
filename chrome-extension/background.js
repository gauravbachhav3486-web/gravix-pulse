// Register the native Chrome Side Panel to open immediately on toolbar icon click.
function configureSidePanelBehavior() {
  if (chrome && chrome.sidePanel && chrome.sidePanel.setPanelBehavior) {
    chrome.sidePanel
      .setPanelBehavior({ openPanelOnActionClick: true })
      .catch((error) => {
        console.warn('[Gravix-Pulse] Could not configure side panel behavior:', error);
      });
  }
}

chrome.runtime.onInstalled.addListener(() => {
  configureSidePanelBehavior();
});

chrome.runtime.onStartup.addListener(() => {
  configureSidePanelBehavior();
});

configureSidePanelBehavior();
