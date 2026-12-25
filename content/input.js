'use strict';

// Decides which wheel movements and clicks are meant for zooming. Everything else goes to the page untouched.

const ALT = 0, RIGHT = 1, LEFT = 2, CTRL = 3;
const BUTTONS = { [RIGHT]: 2, [LEFT]: 1 }; // as in event.buttons

let settings = { ...DEFAULTS };
const input = {
  used: false, // this press of the trigger has zoomed, so letting go must do nothing else
  ctrlDown: false,
  press: null, // where the mouse button went down
  small: 0, // small wheel movements added up
  lastWheel: 0,
};

const isOffHere = () => {
  const top = isTop ? location.origin : location.ancestorOrigins[location.ancestorOrigins.length - 1];
  const host = URL.canParse(top) ? new URL(top).hostname : '';
  return settings.offSites.some((site) => host === site || host.endsWith(`.${site}`));
};

// The event itself says what is held down. Nothing is remembered, so nothing gets stuck after Alt+Tab.
function isTriggered(event) {
  if (settings.mode === ALT) return event.altKey;
  if (settings.mode === CTRL) return event.ctrlKey && !event.altKey; // both together is AltGr
  return Boolean(event.buttons & BUTTONS[settings.mode]);
}

// A touchpad pinch arrives as a wheel with Ctrl that nobody pressed. Chrome zooms on that by itself, and better.
const isPinch = (event) => event.ctrlKey && !input.ctrlDown && !event.altKey && Math.abs(event.deltaY) < 50;

function onWheel(event) {
  if (!event.isTrusted || !isTriggered(event) || isPinch(event)) return;
  // Not cancelable means a scroll that began before the trigger was held, such as a touchpad still gliding.
  if (!event.deltaY || !event.cancelable || document.fullscreenElement && document.fullscreenElement !== html) return;
  // Moving with the button held is selecting or dragging, and scrolling should help with that.
  if (settings.mode === LEFT && !input.used && (!input.press || Math.hypot(event.clientX - input.press.x, event.clientY - input.press.y) > 5)) return;

  event.preventDefault();
  event.stopImmediatePropagation();
  const delta = Math.max(-500, Math.min(500, event.deltaY * [1, 100 / 3, 100][event.deltaMode]));

  // Small movements have to add up before a zoom starts. After that they all count, until a pause.
  if (event.timeStamp - input.lastWheel > 300) input.small = 0;
  input.lastWheel = event.timeStamp;
  if (settings.fixTouchpadScroll && Math.abs(input.small) < settings.fixTouchpadScrollThreshold) {
    input.small += delta;
    if (Math.abs(input.small) < settings.fixTouchpadScrollThreshold) return;
  }
  requestZoom(delta, event.clientX, event.clientY);
}

function stop(event) {
  event.preventDefault();
  event.stopImmediatePropagation();
}

const handlers = {
  wheel: onWheel,
  mousedown(event) {
    if (event.button === 1) {
      input.reset = isZoomed() && isTriggered(event);
      if (!input.reset) return;
      stop(event);
      requestReset({ x: event.clientX, y: event.clientY });
    } else if (settings.mode === RIGHT || settings.mode === LEFT) {
      input.used = false;
      input.press = { x: event.clientX, y: event.clientY };
    }
  },
  // The middle click that reset the zoom must not also open a link.
  auxclick(event) {
    if (event.button !== 1 || !input.reset) return;
    input.reset = false;
    stop(event);
  },
  contextmenu(event) {
    if (settings.mode !== RIGHT || !input.used || event.button !== 2) return;
    input.used = false;
    stop(event);
  },
  click(event) {
    if (settings.mode !== LEFT || !input.used || !event.detail) return; // no detail means the keyboard
    input.used = false;
    stop(event);
  },
  selectstart(event) { if (settings.mode === LEFT && input.used) stop(event); },
  dragstart(event) { if (settings.mode === LEFT && input.used) stop(event); },
  keydown(event) {
    if (event.key === 'Control') input.ctrlDown = true;
    if (event.key === 'Alt' && !event.repeat) input.used = false;
    if (event.key === 'Escape' && isZoomed() && !event.isComposing && !document.fullscreenElement) {
      stop(event);
      requestReset();
    }
  },
  keyup(event) {
    if (event.key === 'Control') input.ctrlDown = false;
    // Letting go of Alt puts the focus on Chrome's menu, unless the page says no. Only say no after a zoom.
    if (event.key === 'Alt' && settings.mode === ALT && input.used) event.preventDefault();
  },
  blur(event) { if (event.target === window) input.ctrlDown = false; },
};

// On the window and in the capture phase, so the page can't get in first.
let listening = false;
function listen(on) {
  if (on === listening) return;
  listening = on;
  for (const [name, handler] of Object.entries(handlers)) {
    const options = { capture: true, passive: false };
    if (on) addEventListener(name, handler, options); else removeEventListener(name, handler, options);
  }
}

function useSettings(saved) {
  settings = cleanSettings(saved);
  listen(!isOffHere());
}

chrome.storage.sync.get(DEFAULTS).then(useSettings, () => useSettings({}));
chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  const saved = { ...settings };
  for (const [name, { newValue }] of Object.entries(changes)) saved[name] = newValue;
  // The page was prepared with the old settings, so start again from there.
  if (isTop && Object.keys(changes).some((name) => name.startsWith('fix') || name === 'offSites')) resetZoom();
  useSettings(saved);
});
