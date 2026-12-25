'use strict';

chrome.action.onClicked.addListener(() => chrome.runtime.openOptionsPage());

// Frames sign their messages to the page above them with this key, so a page's own scripts can't fake them.
chrome.runtime.onInstalled.addListener(async () => {
  const { frameKey } = await chrome.storage.local.get('frameKey');
  if (!frameKey) await chrome.storage.local.set({ frameKey: crypto.randomUUID() });
});
