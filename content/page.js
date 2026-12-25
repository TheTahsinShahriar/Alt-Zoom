'use strict';

// Gets the page ready for zooming and puts it back afterwards.
//
// The zoom is a transform on <html>. That changes what fixed and sticky elements hold on to, so they are pinned
// where they were. Everything is done with one stylesheet and one attribute, never with inline styles, so taking
// those two away gives back the page exactly as its own code left it.

const ATTR = 'data-alt-zoom';
const html = document.documentElement;

const page = {
  ready: false,
  settings: { ...DEFAULTS },
  width: 0, // the size of the window when the zoom began
  height: 0,
  rtl: false,
  startX: 0, // the scroll position when the zoom began
  startY: 0,
  lockX: false, // the page itself does not allow scrolling this way
  lockY: false,
};

const main = new CSSStyleSheet();
const roots = new Set(); // the document and the shadow roots that use the stylesheet
const rules = new Map(); // element -> its CSS and its rule in the stylesheet
const overlays = new Map(); // elements that appeared while zoomed -> where they belong on the screen
// Fixed and absolute elements that can't be seen yet, such as closed menus. "parked" ones are not hidden but kept out of reach.
const asleep = new Map();
let nextId = 0;
let watcher = null;
let pending = null;

const px = (value) => parseFloat(value) || 0;
const parentOf = (el) => el.assignedSlot || el.parentElement || el.getRootNode().host || null;

function* everything(root) {
  for (const el of root.querySelectorAll('*')) {
    yield el;
    if (el.shadowRoot) yield* everything(el.shadowRoot);
  }
}

function adopt(root) {
  if (!root.adoptedStyleSheets.includes(main)) root.adoptedStyleSheets.push(main);
  roots.add(root);
}

const important = (css) => Object.entries(css).map(([name, value]) => `${name}:${value}!important`).join(';');

// The layer makes these rules win over the page's own !important ones. Printing leaves the zoom out.
// Changing one rule is about ten times as fast as writing the sheet again, which counts on long pages.
let layer = null;
function openSheet(rootCss = {}) {
  main.replaceSync(`@media screen{@layer alt-zoom{html{${important(rootCss)}}html::after{}}}`);
  layer = main.cssRules[0].cssRules[0];
  adopt(document);
}

function dropRule(el) {
  const at = [...layer.cssRules].indexOf(rules.get(el)?.rule);
  if (at !== -1) layer.deleteRule(at);
}

function mark(el, css) {
  const old = rules.get(el);
  const { faded, ...rest } = css;
  if (old && faded === undefined && old.css.faded === undefined) {
    old.rule.style.cssText = important(rest);
    old.css = css;
    return;
  }
  if (old) dropRule(el);
  else {
    el.setAttribute(ATTR, ++nextId);
    adopt(el.getRootNode());
  }
  const fade = faded === undefined ? '' : `;&:not(:hover){opacity:${faded}!important}`;
  const at = layer.insertRule(`[${ATTR}="${el.getAttribute(ATTR)}"]{${important(rest)}${fade}}`, layer.cssRules.length);
  rules.set(el, { css, rule: layer.cssRules[at] });
}

const cssOf = (el) => rules.get(el)?.css;

function unmark(el) {
  dropRule(el);
  el.removeAttribute(ATTR);
  rules.delete(el);
  overlays.delete(el);
}

// Keeps the whole window's area reachable on pages that are smaller than the window.
function setSpacer(width, height) {
  layer.cssRules[1].style.cssText = `content:""!important;display:block!important;position:absolute!important;top:0!important;` +
    `${page.rtl ? 'right' : 'left'}:0!important;width:${width}px!important;height:${height}px!important;` +
    'visibility:hidden!important;pointer-events:none!important';
}

function setTransform(value) {
  layer.cssRules[0].style.setProperty('transform', value, 'important');
}

function setScale(zoom) {
  setTransform(`scale(${zoom})`);
  if (!document.adoptedStyleSheets.includes(main)) adopt(document); // the page replaced the list
}

// Does something between the element and the page already hold its fixed children? Then the zoom changes nothing for it.
function isHeld(el) {
  for (let p = parentOf(el); p && p !== html; p = parentOf(p)) {
    const s = getComputedStyle(p);
    if (s.transform !== 'none' || s.translate !== 'none' || s.scale !== 'none' || s.rotate !== 'none' ||
      s.perspective !== 'none' || s.filter !== 'none' || s.backdropFilter !== 'none' ||
      /paint|layout|strict|content/.test(s.contain) || /transform|perspective|filter|translate|scale|rotate/.test(s.willChange)) return true;
  }
  return false;
}

// Is this element's place worked out from the page itself, and not from a parent?
const isLoose = (el) => !el.offsetParent || (el.offsetParent === document.body && getComputedStyle(document.body).position === 'static');

function scrollsInside(el) {
  for (let p = parentOf(el); p && p !== html; p = parentOf(p)) {
    const s = getComputedStyle(p);
    if (p === document.body && getComputedStyle(html).overflowY === 'visible') return false; // the body's overflow is the window's
    if (/auto|scroll|hidden/.test(s.overflowX + s.overflowY)) return true;
  }
  return false;
}

function isShown(el, s = getComputedStyle(el)) {
  if (!el.isConnected || s.visibility !== 'visible' || !el.checkVisibility()) return false;
  return el.checkVisibility({ opacityProperty: true }) || el.getAnimations().length > 0; // it may be fading in
}

const touchesWindow = (r, w = html.clientWidth, h = html.clientHeight) =>
  r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < w && r.top < h;

// The element's present place and size, spelt out so that a new container can't change them.
const frozen = (s, dx = 0, dy = 0) => ({
  left: `${px(s.left) + dx}px`, top: `${px(s.top) + dy}px`, right: 'auto', bottom: 'auto',
  width: s.width, height: s.height, margin: s.margin,
  'min-width': '0', 'min-height': '0', 'max-width': 'none', 'max-height': 'none',
});

function preparePage(settings) {
  page.settings = settings;
  const rootStyle = getComputedStyle(html);
  const bodyStyle = getComputedStyle(document.body);
  page.startX = scrollX;
  page.startY = scrollY;
  page.width = html.clientWidth;
  page.height = html.clientHeight;
  page.rtl = rootStyle.direction === 'rtl';
  const bodyDecides = rootStyle.overflowX === 'visible' && rootStyle.overflowY === 'visible';
  const overflow = bodyDecides ? bodyStyle : rootStyle;
  page.lockX = /hidden|clip/.test(overflow.overflowX);
  page.lockY = /hidden|clip/.test(overflow.overflowY);

  // Read everything first and write afterwards, so the browser works out the layout only once.
  const found = { pin: [], sticky: [], absolute: [], sharpen: [] };
  const area = page.width * page.height;
  for (const el of everything(document)) {
    const s = getComputedStyle(el);
    if (el === html) continue;
    if (/transform|translate|scale|rotate|perspective/.test(s.willChange)) found.sharpen.push(el);
    if (s.position === 'fixed') {
      if (!settings.fixFixed || isHeld(el)) continue;
      const box = el.getBoundingClientRect();
      if (!isShown(el, s) || !touchesWindow(box)) { asleep.set(el, 'hidden'); continue; }
      const css = { ...frozen(s, page.startX, page.startY), transition: 'opacity .12s' };
      // Large ones are often the page itself or its background, and fading those would hide the page.
      if (settings.fixFixedTransparency && box.width * box.height < area / 2) css.faded = Math.max(0.1, s.opacity - 0.5);
      found.pin.push([el, css]);
    } else if (s.position === 'sticky') {
      if (settings.fixFixed && !scrollsInside(el)) found.sticky.push([el, el.getBoundingClientRect(), s.opacity]);
    } else if (s.position === 'absolute' && isLoose(el)) {
      const box = el.getBoundingClientRect();
      if (!isShown(el, s)) asleep.set(el, 'hidden');
      else if (box.right + scrollX <= 0 || box.bottom + scrollY <= 0) asleep.set(el, 'parked');
      else found.absolute.push([el, box, frozen(s)]);
    }
  }

  openSheet({
    transform: 'scale(1)', 'transform-origin': page.rtl ? '100% 0' : '0 0', transition: 'none',
    // Room for the whole page at any zoom, and no new line breaks when the scrollbars appear.
    overflow: 'scroll', 'box-sizing': 'border-box', width: `${html.getBoundingClientRect().width}px`,
    'min-width': '0', 'max-width': 'none', 'min-height': `${page.height}px`, 'max-height': 'none',
    'scroll-behavior': 'auto', 'scroll-snap-type': 'none', 'overflow-anchor': 'none',
  });
  setSpacer(page.width, page.height);
  // The window took its overflow from the body. Now that <html> has its own, the body must not cut anything off.
  if (bodyDecides && bodyStyle.overflow !== 'visible') mark(document.body, { overflow: 'visible' });
  // These elements would stay blurred. "filter" keeps their children in place without that.
  for (const el of found.sharpen) mark(el, { ...cssOf(el), 'will-change': 'filter' });
  for (const [el, css] of found.pin) mark(el, { ...cssOf(el), ...css });
  for (const [el] of found.sticky) mark(el, { ...cssOf(el), position: 'relative', inset: 'auto', transition: 'none' });

  // A sticky element becomes a relative one, moved by as much as it had been stuck. One inside another needs a second look.
  const moved = new Map();
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    const boxes = found.sticky.map(([el]) => el.getBoundingClientRect());
    found.sticky.forEach(([el, before, opacity], i) => {
      const dx = before.left + page.startX - boxes[i].left - scrollX, dy = before.top + page.startY - boxes[i].top - scrollY;
      if (Math.abs(dx) < 0.5 && Math.abs(dy) < 0.5) return;
      const [x, y] = moved.get(el) || [0, 0];
      moved.set(el, [x + dx, y + dy]);
      const css = { ...cssOf(el), inset: 'auto', left: `${x + dx}px`, top: `${y + dy}px`, transition: 'opacity .12s' };
      if (settings.fixFixedTransparency && before.width * before.height < area / 2) css.faded = Math.max(0.1, opacity - 0.5);
      mark(el, css);
      changed = true;
    });
    if (!changed) break;
  }

  // Absolute elements measured against the window are now measured against the page. Pin the ones that moved.
  const dx = page.startX - scrollX, dy = page.startY - scrollY;
  const now = found.absolute.map(([el]) => el.getBoundingClientRect());
  found.absolute.forEach(([el, was, css], i) => {
    const is = now[i];
    if (['left', 'top', 'right', 'bottom'].every((side) => Math.abs(is[side] - was[side] - (/left|right/.test(side) ? dx : dy)) < 1)) return;
    mark(el, { ...cssOf(el), ...css, transition: 'none' });
  });

  scrollTo({ left: page.startX, top: page.startY, behavior: 'instant' });
  page.ready = true;
  watch();
}

function restorePage(left, top) {
  watcher?.disconnect();
  cancelAnimationFrame(pending);
  pending = null;
  document.removeEventListener('animationend', onAnimationEnd, true);
  // First without transitions, or headers would slide back into place.
  layer.cssRules[0].style.cssText = 'transition:none!important';
  for (const { rule } of rules.values()) {
    rule.style.cssText = 'transition:none!important';
    if (rule.cssRules.length) rule.deleteRule(0);
  }
  scrollTo({ left: page.lockX ? page.startX : left, top: page.lockY ? page.startY : top, behavior: 'instant' });
  for (const el of rules.keys()) getComputedStyle(el).opacity;
  for (const root of roots) {
    // By attribute, because the page may have copied an element while it was marked.
    for (const el of root.querySelectorAll(`[${ATTR}]`)) el.removeAttribute(ATTR);
    const at = root.adoptedStyleSheets.indexOf(main);
    if (at !== -1) root.adoptedStyleSheets.splice(at, 1);
  }
  for (const el of rules.keys()) el.removeAttribute(ATTR);
  main.replaceSync('');
  layer = null;
  roots.clear();
  rules.clear();
  overlays.clear();
  asleep.clear();
  page.ready = false;
}

// Frames only need sharper layers. The zoom itself happens in the top page.
function sharpenFrame(on) {
  if (on === page.ready) return;
  if (!on) return restorePage(scrollX, scrollY);
  openSheet();
  for (const el of everything(document)) if (/transform|translate|scale|rotate|perspective/.test(getComputedStyle(el).willChange)) mark(el, { 'will-change': 'filter' });
  page.startX = scrollX;
  page.startY = scrollY;
  page.ready = true;
}

// ---- Things that appear while zoomed: menus, dialogs, tooltips ----
//
// The page places these for a window without zoom, so they are shown as if there were none: at their normal size, at
// their normal place on the screen.

function watch() {
  const touched = new Set();
  const added = new Set();
  watcher = new MutationObserver((records) => {
    for (const r of records) {
      if (r.type === 'attributes') touched.add(r.target);
      else {
        touched.add(r.target);
        for (const node of r.addedNodes) if (node instanceof Element) added.add(node);
      }
    }
    pending ??= requestAnimationFrame(() => {
      pending = null;
      if (page.ready) review(touched, added);
      touched.clear();
      added.clear();
    });
  });
  watcher.observe(html, { subtree: true, childList: true, attributes: true, attributeFilter: ['class', 'style', 'hidden', 'open'] });
  document.addEventListener('animationend', onAnimationEnd, true);
}

function onAnimationEnd(event) {
  if (overlays.has(event.target)) placeOverlays([event.target]);
}

function review(touched, added) {
  const { fixFixed, fixAbsolute } = page.settings;
  if (!fixFixed && !fixAbsolute) return;
  const fresh = new Set();
  const candidates = new Set([...asleep.keys(), ...touched]);
  const isNew = new Set();
  for (const [el, why] of asleep) if (why === 'hidden' || touched.has(el)) isNew.add(el);
  for (const node of added) {
    for (const el of [node, ...everything(node), ...(node.shadowRoot ? everything(node.shadowRoot) : [])]) {
      candidates.add(el);
      isNew.add(el);
    }
  }
  for (const el of overlays.keys()) {
    if (!isShown(el)) {
      unmark(el);
      if (el.isConnected) asleep.set(el, 'hidden');
    } else if ([...touched].some((t) => el.contains(t))) fresh.add(el);
  }
  for (const el of candidates) {
    if (overlays.has(el) || cssOf(el)?.left) continue;
    if (!el.isConnected) { asleep.delete(el); continue; }
    if (asleep.has(el) && !el.checkVisibility()) continue; // reading the style of a hidden element is slow
    const s = getComputedStyle(el);
    const fixed = s.position === 'fixed';
    if (!(fixed ? fixFixed : fixAbsolute && s.position === 'absolute')) continue;
    if (el.matches(':modal, :popover-open, :fullscreen')) continue; // the browser shows these above the zoomed page
    if (!isShown(el, s)) { asleep.set(el, 'hidden'); continue; }
    if (fixed) {
      if (!isHeld(el)) fresh.add(el);
    } else if (isNew.has(el) && isLoose(el) && !touchesWindow(el.getBoundingClientRect())) fresh.add(el);
  }
  if (fresh.size) placeOverlays(fresh);
}

// Takes the zoom away for a moment, reads where the page wants the elements, and brings it back. Nothing is painted in between.
function placeOverlays(elements) {
  const x = scrollX, y = scrollY;
  setSpacer(html.scrollWidth, html.scrollHeight); // or the scroll position would not fit
  for (const el of elements) mark(el, { transition: 'none' });
  setTransform('none');
  for (const el of elements) {
    const s = getComputedStyle(el);
    const fixed = s.position === 'fixed';
    if (!fixed && !touchesWindow(el.getBoundingClientRect())) { // not a menu that the zoom sent away
      asleep.set(el, 'parked');
      overlays.delete(el);
      continue;
    }
    const [ox, oy] = s.transformOrigin.split(' ').map(px);
    const size = [el.offsetWidth, el.offsetHeight];
    overlays.set(el, {
      fixed, zoom: zoomNow(), css: frozen(s), left: px(s.left), top: px(s.top),
      // The point that scaling leaves where it is.
      x: px(s.left) + px(s.marginLeft) + ox, y: px(s.top) + px(s.marginTop) + oy,
      scale: s.scale === 'none' ? [1] : s.scale.split(' ').map(Number),
      translate: s.translate === 'none' ? null : s.translate.split(' ').map((v, i) => v.endsWith('%') ? px(v) / 100 * size[i] : px(v)),
    });
    asleep.delete(el);
  }
  for (const el of elements) if (!overlays.has(el)) unmark(el);
  setTransform(`scale(${zoomNow()})`);
  setSpacer(page.width, page.height);
  moveOverlays(x, y);
  if (scrollX !== x || scrollY !== y) scrollTo({ left: x, top: y, behavior: 'instant' });
}

// Fixed ones follow the scrolling and the zoom. Absolute ones belong to a place on the page and stay there.
function moveOverlays(x = scrollX, y = scrollY) {
  const zoom = zoomNow();
  // Where the left edge of the unzoomed page is on the screen. In right-to-left pages the right edge stays put.
  const shift = page.rtl ? page.width * (zoom - 1) : 0;
  for (const [el, o] of overlays) {
    const toX = o.fixed ? (x + o.x + shift) / zoom : page.rtl ? page.width + (o.x - page.width) / o.zoom : o.x / o.zoom;
    const toY = o.fixed ? (y + o.y) / zoom : o.y / o.zoom;
    const css = {
      ...o.css, transition: 'none', left: `${o.left + toX - o.x}px`, top: `${o.top + toY - o.y}px`,
      scale: o.scale.map((v) => v / zoom).join(' '),
    };
    if (o.translate) css.translate = o.translate.map((v) => `${v / zoom}px`).join(' ');
    if (!o.fixed && page.settings.fixAbsoluteBorder) css.outline = '3px solid red';
    mark(el, css);
  }
}
