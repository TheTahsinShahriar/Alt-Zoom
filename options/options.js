'use strict';

// Fixed choices for speed and smoothness. The last choice, 3, uses the number the user typed.
const PRESETS = {
  speed: { saveAs: 'mult', values: [0.3, 0.4, 0.5], custom: 'speedCustom' },
  smoothness: { saveAs: 'steps', values: [1, 4, 6], custom: 'smoothnessCustom' },
};
const TRIGGERS = ['Alt', 'the right mouse button', 'the left mouse button', 'Ctrl'];
const NOTES = [
  '',
  'A right-click without scrolling still opens the menu.',
  'Selecting and dragging still work. Hold the button without moving, then scroll.',
  "This replaces Chrome's own zoom with Ctrl and the scroll wheel. Ctrl with plus and minus still works.",
];

const $ = (selector) => document.querySelector(selector);
const status = $('#status');
let settings = { ...DEFAULTS };

function show() {
  for (const input of document.querySelectorAll('input[name]')) {
    if (input.type === 'radio') input.checked = Number(input.value) === settings[input.name];
    else if (input.type === 'checkbox') input.checked = settings[input.name];
    else if (input !== document.activeElement) input.value = settings[input.name];
    if (input.dataset.needs) input.disabled = !settings[input.dataset.needs];
  }
  const sites = $('#offSites');
  if (sites !== document.activeElement) sites.value = settings.offSites.join('\n');
  $('#trigger').textContent = TRIGGERS[settings.mode];
  $('#mode-note').textContent = NOTES[settings.mode];
  for (const label of document.querySelectorAll('.custom')) label.hidden = settings[label.dataset.for] !== 3;
}

let waiting = {};
let timer = 0;

// Chrome limits how often settings can be saved, so typing is saved after a short pause.
function save(changes, wait = 0) {
  Object.assign(settings, changes);
  Object.assign(waiting, changes);
  show();
  clearTimeout(timer);
  if (wait) timer = setTimeout(saveNow, wait); else saveNow();
}

async function saveNow() {
  clearTimeout(timer);
  const changes = waiting;
  waiting = {};
  if (!Object.keys(changes).length) return;
  try {
    await chrome.storage.sync.set(changes);
    status.className = '';
    status.textContent = 'Saved.';
  } catch (error) {
    status.className = 'error';
    status.textContent = `Could not save: ${error.message}`;
  }
}

function preset(name) {
  const { saveAs, values, custom } = PRESETS[name];
  return { [saveAs]: values[settings[name]] ?? settings[custom] };
}

// "https://www.example.com/page" and "example.com" are both fine to type.
function readSites(text) {
  const hosts = text.split(/[\s,]+/).filter(Boolean).map((line) => {
    try { return new URL(line.includes('://') ? line : `http://${line}`).hostname.replace(/^www\./, ''); } catch { return ''; }
  });
  return [...new Set(hosts.filter(Boolean))];
}

document.addEventListener('input', ({ target }) => {
  const { name, type } = target;
  if (type === 'radio') {
    settings[name] = Number(target.value);
    save({ [name]: settings[name], ...(PRESETS[name] ? preset(name) : {}) });
  } else if (type === 'checkbox') {
    save({ [name]: target.checked });
  } else if (type === 'number') {
    if (target.value === '' || !target.validity.valid && !target.validity.stepMismatch) return; // not finished, or out of range
    settings[name] = name === 'speedCustom' ? target.valueAsNumber : Math.round(target.valueAsNumber);
    const owner = Object.keys(PRESETS).find((key) => PRESETS[key].custom === name);
    save({ [name]: settings[name], ...(owner ? preset(owner) : {}) }, 400);
  } else if (name === 'offSites') {
    save({ offSites: readSites(target.value) }, 400);
  }
});

// Leaving a box shows what was really saved.
document.addEventListener('focusout', () => { saveNow(); setTimeout(show); });
addEventListener('pagehide', saveNow);

$('#advanced').addEventListener('toggle', ({ target }) => {
  if (target.open !== Boolean(settings.advanced)) save({ advanced: Number(target.open) });
});

$('#defaults').addEventListener('click', () => save({ ...DEFAULTS, advanced: settings.advanced }));

chrome.storage.onChanged.addListener((changes, area) => {
  if (area !== 'sync') return;
  const saved = { ...settings };
  for (const [name, { newValue }] of Object.entries(changes)) if (!(name in waiting)) saved[name] = newValue;
  settings = cleanSettings(saved);
  show();
});

chrome.storage.sync.get(DEFAULTS).then((saved) => {
  settings = cleanSettings(saved);
  $('#advanced').open = Boolean(settings.advanced);
  show();
});
