'use strict';

// Frames can't zoom the page they are in, so they pass the request up, one level at a time.
// Going up, messages carry a key that only this extension knows. Going down, they only say how far the page is zoomed.

const TAG = 'alt-zoom';
let frameKey = null;

chrome.storage.local.get('frameKey').then((saved) => { frameKey = saved.frameKey || null; });
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes.frameKey) frameKey = changes.frameKey.newValue;
});

function sendUp(message) {
  if (!frameKey) return;
  const origin = location.ancestorOrigins[0];
  parent.postMessage({ ...message, tag: TAG, key: frameKey }, /^https?:/.test(origin) ? origin : '*');
}

function tellFrames(zoom) {
  for (let i = 0; i < window.length; i++) window[i].postMessage({ tag: TAG, type: 'state', zoom }, '*');
}

// From a place inside a frame to a place in this window.
function fromFrame(source, x, y) {
  let frame = null;
  for (const el of document.querySelectorAll('iframe, frame')) if (el.contentWindow === source) frame = el;
  if (!frame) for (const el of everything(document)) if (el.localName === 'iframe' && el.contentWindow === source) { frame = el; break; }
  if (!frame) return null;
  const box = frame.getBoundingClientRect();
  const s = getComputedStyle(frame);
  const scale = box.width / frame.offsetWidth || 1;
  return { x: box.left + (frame.clientLeft + px(s.paddingLeft) + x) * scale, y: box.top + (frame.clientTop + px(s.paddingTop) + y) * scale };
}

// This runs before any of the page's own scripts, so stopping the event here also keeps the key from them.
addEventListener('message', (event) => {
  const { data, source } = event;
  if (data?.tag !== TAG || !source) return;
  event.stopImmediatePropagation();

  if (data.type === 'state') {
    if (isTop || source !== parent || !Number.isFinite(data.zoom)) return;
    input.used = true;
    if (document.body) sharpenFrame(data.zoom > 1);
    tellFrames(data.zoom);
    return;
  }

  if (!frameKey || data.key !== frameKey) return;
  if (data.type === 'escape') return requestReset();
  if (!Number.isFinite(data.x) || !Number.isFinite(data.y)) return;
  const spot = fromFrame(source, data.x, data.y);
  if (!spot) return;
  if (data.type === 'wheel' && Number.isFinite(data.delta)) requestZoom(data.delta, spot.x, spot.y);
  if (data.type === 'reset') requestReset(spot);
}, true);

function requestZoom(delta, x, y) {
  input.used = true;
  if (isTop) zoomBy(delta, x, y, settings);
  else sendUp({ type: 'wheel', delta, x, y });
}

function requestReset(pointer) {
  input.used = true;
  if (isTop) resetZoom(pointer);
  else sendUp(pointer ? { type: 'reset', ...pointer } : { type: 'escape' });
}
