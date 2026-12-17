// Toolbar icon / keyboard shortcut: toggle the panel in the active tab.
// No tab URL is read; the message only reaches our own content script.
function toggle(tab) {
  if (!tab || tab.id === undefined) return;
  chrome.tabs.sendMessage(tab.id, { type: "gmaps-place-info-toggle" }, () => {
    // Ignore "no receiving end" on non-Maps tabs.
    void chrome.runtime.lastError;
  });
}

chrome.action.onClicked.addListener(toggle);

chrome.commands.onCommand.addListener((command) => {
  if (command !== "toggle-panel") return;
  chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
    toggle(tabs && tabs[0]);
  });
});
