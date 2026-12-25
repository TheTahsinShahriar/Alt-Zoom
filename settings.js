'use strict';

// The settings, their defaults and their limits. Used by the pages and by the settings page.
// The names are the ones older versions saved, so nobody loses their settings.

const DEFAULTS = {
  mode: 0, // 0 Alt, 1 right mouse button, 2 left mouse button, 3 Ctrl
  speed: 1,
  speedCustom: 0.4,
  mult: 0.4, // the speed in use
  smoothness: 1,
  smoothnessCustom: 4,
  steps: 4, // the smoothness in use
  advanced: 0,
  fixTouchpadScroll: true,
  fixTouchpadScrollThreshold: 30,
  fixFixed: true,
  fixFixedTransparency: true,
  fixAbsolute: true,
  fixAbsoluteBorder: false,
  offSites: [],
};

const LIMITS = {
  mode: [0, 3], speed: [0, 3], smoothness: [0, 3],
  speedCustom: [0.025, 2], mult: [0.025, 2],
  smoothnessCustom: [1, 20], steps: [1, 20],
  fixTouchpadScrollThreshold: [1, 200],
};

// Older versions could save an empty number box, so check every value before using it.
function cleanSettings(saved) {
  const clean = { ...DEFAULTS };
  for (const [name, fallback] of Object.entries(DEFAULTS)) {
    const value = saved[name];
    if (value === undefined || value === null) continue;
    if (Array.isArray(fallback)) {
      if (Array.isArray(value)) clean[name] = value.filter((v) => typeof v === 'string');
    } else if (typeof fallback === 'boolean') {
      clean[name] = Boolean(value);
    } else if (!LIMITS[name]) {
      clean[name] = Number(value) || 0;
    } else if (Number.isFinite(Number(value))) {
      clean[name] = Math.min(LIMITS[name][1], Math.max(LIMITS[name][0], Number(value)));
    }
  }
  for (const name of ['mode', 'speed', 'smoothness']) clean[name] = Math.round(clean[name]);
  return clean;
}
