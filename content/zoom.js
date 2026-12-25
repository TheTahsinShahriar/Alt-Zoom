'use strict';

// The zoom level, its animation, and the scrolling that keeps the same spot under the pointer. Top page only.

const MAX_ZOOM = 100;
const isTop = window === window.top;

const state = { zoom: 1, target: 1, from: 1, start: 0, frame: 0, pointer: null, anchor: null };
const zoomNow = () => state.zoom;
const isZoomed = () => (isTop ? state.zoom !== 1 || state.frame !== 0 : page.ready);

// "delta" is the wheel movement, and x and y the pointer's place in the window.
function zoomBy(delta, x, y, settings) {
  if (!document.body || showsFullscreen()) return;
  // Scrolling up and then down by the same amount ends where it began.
  const target = Math.min(MAX_ZOOM, Math.max(1, state.target * (1 + settings.mult) ** (-delta / 100)));
  if (state.zoom === 1 && target === 1) return;
  if (!page.ready) {
    preparePage(settings);
    addEventListener('scroll', onScroll, { passive: true });
  }
  if (!state.pointer || Math.hypot(state.pointer.x - x, state.pointer.y - y) > 2) {
    state.pointer = { x, y };
    state.anchor = null;
  }
  state.target = target;
  state.from = state.zoom;
  state.start = performance.now();
  state.duration = (settings.steps - 1) * 1000 / 60;
  if (!state.frame) {
    state.frame = requestAnimationFrame(animate);
    tellFrames(target);
  }
}

function animate(now) {
  const part = state.duration ? Math.min(1, Math.max(0, now - state.start) / state.duration) : 1;
  const done = part === 1;
  applyZoom(done ? state.target : state.from * (state.target / state.from) ** part);
  state.frame = done ? 0 : requestAnimationFrame(animate);
  if (done && state.zoom < 1.001) resetZoom();
}

// Where a spot in the window is on the unzoomed page. Right-to-left pages grow from the right edge.
const edge = () => (page.rtl ? page.width : 0);
const toPage = ({ x, y }) => ({ x: edge() + (scrollX + x - edge()) / state.zoom, y: (scrollY + y) / state.zoom });

function applyZoom(zoom) {
  const { pointer } = state;
  // Kept from frame to frame, because the scroll position is rounded and the error would grow.
  state.anchor ??= toPage(pointer);
  state.zoom = zoom;
  setScale(zoom);
  const left = edge() + (state.anchor.x - edge()) * zoom - pointer.x;
  const top = state.anchor.y * zoom - pointer.y;
  scrollTo({ left, top, behavior: 'instant' });
  state.scrolledTo = [scrollX, scrollY];
  if (Math.abs(scrollX - left) > 1 || Math.abs(scrollY - top) > 1) state.anchor = null; // reached an edge of the page
  if (overlays.size) moveOverlays();
}

function onScroll() {
  if (!page.ready) return;
  const [x, y] = state.scrolledTo || [];
  if (Math.abs(scrollX - x) > 1 || Math.abs(scrollY - y) > 1) state.anchor = null; // the user or the page scrolled
  if (overlays.size) moveOverlays();
}

// Back to 100% at once. A click keeps what is under the pointer there. Esc goes back to where the zoom began, or keeps the
// middle of the window if the page was scrolled since.
function resetZoom(pointer) {
  if (!page.ready) return;
  cancelAnimationFrame(state.frame);
  const at = pointer || (state.anchor && state.pointer) || { x: page.width / 2, y: page.height / 2 };
  const spot = !pointer && state.anchor ? state.anchor : toPage(at);
  removeEventListener('scroll', onScroll);
  restorePage(spot.x - at.x, spot.y - at.y);
  Object.assign(state, { zoom: 1, target: 1, frame: 0, pointer: null, anchor: null, scrolledTo: null });
  tellFrames(1);
}

// A fullscreen video covers the page, so zooming the page behind it would only be a surprise later.
const showsFullscreen = () => Boolean(document.fullscreenElement) && document.fullscreenElement !== html;

if (isTop) {
  document.addEventListener('fullscreenchange', () => { if (showsFullscreen()) resetZoom(); });
  let width = innerWidth;
  addEventListener('resize', () => {
    if (innerWidth !== width) resetZoom(); // the page has a new layout
    width = innerWidth;
  });
  // Sites that change page without loading one.
  let path = location.pathname + location.search;
  window.navigation?.addEventListener('currententrychange', (event) => {
    const now = location.pathname + location.search;
    if (event.navigationType !== 'replace' && now !== path) resetZoom();
    path = now;
  });
}
