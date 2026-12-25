// Tests the unpacked extension in a real Chrome, on pages served from this computer.
// Run: node tests/run.mjs            all groups
//      node tests/run.mjs frames     one group
import { createServer } from 'node:http';
import { ALT, CTRL, launch, sleep } from './cdp.mjs';

const text = '<p>Some text to fill the page and give it a height worth scrolling.</p>'.repeat(150);
const doc = (body, css = '', attrs = '') => `<!doctype html><html ${attrs}><meta charset=utf-8><style>body{margin:8px}${css}</style><body>${body}</body></html>`;
const spot = (x, y) => `<div id=spot style="position:absolute;left:${x}px;top:${y}px;width:40px;height:40px;background:red"></div>`;
const pages = {
  '/plain': doc(`${spot(700, 1500)}${text}<a id=link href="#x" style="position:absolute;left:300px;top:100px;width:200px;height:50px;background:#ccc">link</a>`),
  '/short': doc(`${spot(1000, 600)}short`),
  '/rtl': doc(spot(700, 1500) + text, '', 'dir=rtl'),
  '/fixed': doc(`<div><nav id=stick>sticky</nav>${text}</div><header id=head>head</header><footer id=foot>foot</footer>
    <div id=side>side</div><div id=mid>mid</div><div id=blur>will-change</div><div id=held style="transform:translateX(5px)"><i id=inner>held</i></div>
    <div id=box><div id=boxhead>inside</div>${text}</div><div id=modal class=""><b id=dialog>dialog</b></div>`,
  `#head{position:fixed;top:0;left:0;right:0;height:50px;background:#ccf;transition:all .3s}
   #foot{position:fixed;bottom:0;right:10px;width:50%;height:30px;background:#cfc}
   #side{position:fixed;top:60px;bottom:40px;left:0;width:100px;background:#fcc}
   #mid{position:fixed;top:50%;left:50%;width:100px;height:40px;translate:-50% -50%;transform:scale(1.5);background:#ffc}
   #stick{position:sticky;top:50px;height:30px;background:#cff;transition:top .3s}
   #blur{will-change:transform}#inner{position:fixed;top:0;left:0}
   #box{height:200px;overflow:auto}#boxhead{position:sticky;top:0}
   #modal{display:none;position:fixed;inset:0;align-items:center;justify-content:center;background:#0008}
   #modal.open{display:flex}#dialog{width:300px;height:100px;background:#fff}`),
  '/locked': doc(text, 'html,body{height:100%;overflow:hidden}'),
  '/inner': doc('<div style="height:3000px;background:linear-gradient(red,blue)">inner</div>', 'html{height:100%;overflow:hidden}body{margin:0;height:100%;overflow:auto}'),
  '/frames': doc('<iframe id=f src="//b.test:PORT/middle" style="position:absolute;left:100px;top:100px;width:600px;height:400px;border:10px solid;padding:5px"></iframe>' +
    '<iframe id=s srcdoc="<p>srcdoc" style="position:absolute;left:800px;top:100px;width:200px;height:200px"></iframe>' + text),
  '/middle': doc('middle<iframe src="//a.test:PORT/leaf" style="position:absolute;left:50px;top:50px;width:300px;height:200px;border:0"></iframe>'),
  '/leaf': doc('<div style="height:900px">leaf</div><script>addEventListener("message", (e) => top.postMessage({ seen: JSON.stringify(e.data) }, "*")); addEventListener("mousemove", () => top.postMessage("awake", "*"))</script>'),
};

let port;
const server = createServer((req, res) => {
  const body = pages[new URL(req.url, 'http://x').pathname];
  res.writeHead(body ? 200 : 404, { 'content-type': 'text/html' }).end(body?.replaceAll('PORT', port));
});

let failed = 0, passed = 0;
const near = (a, b, by = 1.5) => Math.abs(a - b) <= by;
function check(name, ok, detail) {
  if (ok) passed++; else failed++;
  if (!ok) console.log(`FAIL ${name}${detail === undefined ? '' : `: ${JSON.stringify(detail).slice(0, 600)}`}`);
}

const url = (path) => `http://a.test:${port}${path}`;
const zoom = (p) => p.eval(() => new DOMMatrix(getComputedStyle(document.documentElement).transform).a);
const rect = (p, sel) => p.eval((s) => { const r = document.querySelector(s).getBoundingClientRect(); return { x: r.x, y: r.y, w: r.width, h: r.height }; }, sel);
// Waits for painted frames and not only for time, so a busy computer doesn't fail the tests.
const frames = (p, n = 3) => p.eval((k) => new Promise((done) => { const f = () => (k-- ? requestAnimationFrame(f) : done()); f(); }), n);
async function settle(p) {
  for (let i = 0, last = -1; i < 40; i++) { await frames(p); const z = await zoom(p); if (z === last) return z; last = z; }
}
async function spin(p, x, y, delta, times = 1, mods = ALT, buttons = 0) {
  for (let i = 0; i < times; i++) await p.wheel(x, y, delta, mods, buttons);
  await sleep(p.slow || 40);
  return settle(p);
}
const esc = async (p) => { await p.key('keyDown', 'Escape'); await p.key('keyUp', 'Escape'); await sleep(p.slow || 40); await frames(p); };
const scrollTo = async (p, y) => { await p.eval((v) => window.scrollTo(0, v), y); await sleep(80); };
// Everything the extension could leave behind: attributes, stylesheets, the scroll position and the place of every element.
const picture = (p) => p.eval(() => JSON.stringify([scrollX, scrollY, document.adoptedStyleSheets.length, document.documentElement.outerHTML,
  [...document.querySelectorAll('body, body *')].map((e) => { const r = e.getBoundingClientRect(); return [r.x, r.y, r.width, r.height, getComputedStyle(e).opacity].join(); })]));

const groups = {
  async input(b) {
    const p = await b.open(url('/plain'));
    await p.eval(() => {
      window.log = [];
      for (const t of ['contextmenu', 'click', 'auxclick', 'wheel', 'keyup', 'selectstart']) addEventListener(t, (e) => window.log.push(`${t},${e.defaultPrevented}`));
    });
    const log = () => p.eval(() => { const l = window.log; window.log = []; return l; });

    check('scrolling without Alt is left alone', await spin(p, 600, 400, 100, 1, 0) === 1 && (await log()).includes('wheel,false'));
    await scrollTo(p, 0);
    await p.key('keyDown', 'Alt', ALT, 'AltLeft'); await p.key('keyUp', 'Alt', 0, 'AltLeft');
    check('Alt on its own still reaches Chrome', (await log()).includes('keyup,false'));
    await p.key('keyDown', 'Alt', ALT, 'AltRight');
    check('Alt and scroll zooms by the set speed', near(await spin(p, 600, 400, -100), 1.4, 0.001), await zoom(p));
    await p.key('keyUp', 'Alt', 0, 'AltRight');
    check('letting go of Alt after a zoom skips the menu', (await log()).includes('keyup,true'));
    check('nothing sticks after Alt', near(await spin(p, 600, 400, 100, 1, 0), 1.4, 0.001));
    check('scrolling back ends at 100%', await spin(p, 600, 400, 100) === 1, await zoom(p));
    check('fast scrolling loses nothing', near(await spin(p, 600, 400, -100, 5), 1.4 ** 5, 0.01), await zoom(p));
    await esc(p);
    check('Esc resets', await zoom(p) === 1);

    await spin(p, 600, 400, -100); await log();
    await p.press(600, 400, 'middle', 4, ALT); await p.release(600, 400, 'middle', 0, ALT); await sleep(60);
    check('the middle click resets and opens no link', await zoom(p) === 1 && !(await log()).some((x) => x.startsWith('auxclick')));
    check('the zoom has a limit', await spin(p, 600, 400, -500, 12) === 100, await zoom(p));
    await esc(p);

    await sleep(350);
    check('one small movement does nothing', await spin(p, 600, 400, -10) === 1);
    await sleep(350);
    check('small movements add up', await spin(p, 600, 400, -10, 8) > 1.1, await zoom(p));
    await esc(p);
    await p.eval(() => { document.body.dispatchEvent(new WheelEvent('wheel', { altKey: true, deltaY: -500, bubbles: true, cancelable: true })); });
    await sleep(100);
    check("a page's own fake events do nothing", await zoom(p) === 1);
    await p.eval(() => { document.body.addEventListener('wheel', (e) => { window.stolen = true; e.stopPropagation(); }); });
    check('a page that catches the wheel cannot get in first', await spin(p, 600, 400, -100) > 1 && !await p.eval(() => window.stolen));
    await esc(p);

    await b.set({ mode: 1 }); await log();
    check('changing the mode works at once', await spin(p, 600, 400, -100, 1, ALT) === 1);
    await p.press(600, 300, 'right', 2); await p.release(600, 300, 'right');
    check('a plain right-click opens the menu', (await log()).includes('contextmenu,false'));
    await p.press(600, 300, 'right', 2);
    check('right button and scroll zooms', near(await spin(p, 600, 300, -100, 1, 0, 2), 1.4, 0.001), await zoom(p));
    await p.release(600, 300, 'right');
    check('no menu after a right button zoom', !(await log()).some((x) => x.startsWith('contextmenu')));
    await p.press(600, 300, 'right', 2); await p.release(600, 300, 'right');
    check('the next right-click opens the menu', (await log()).includes('contextmenu,false'));
    await p.press(600, 300, 'right', 2); await p.press(600, 300, 'middle', 6); await p.release(600, 300, 'middle', 2); await p.release(600, 300, 'right');
    check('right and middle click resets without a menu', await zoom(p) === 1 && !(await log()).some((x) => x.startsWith('contextmenu')));

    await b.set({ mode: 2 }); await scrollTo(p, 0); await log();
    await p.press(400, 120, 'left', 1); await p.release(400, 120, 'left');
    check('a plain click works', (await log()).includes('click,false'));
    await scrollTo(p, 0);
    await p.press(400, 120, 'left', 1);
    check('left button and scroll zooms', near(await spin(p, 400, 120, -100, 1, 0, 1), 1.4, 0.001), await zoom(p));
    await p.mouse('mouseMoved', 500, 300, { button: 'left', buttons: 1 });
    await p.release(500, 300, 'left');
    const after = await log();
    check('no click and no selection after a left button zoom', !after.some((x) => /click|select/.test(x)) && await p.eval(() => getSelection().isCollapsed), after);
    await esc(p); await scrollTo(p, 0);
    await p.press(100, 300, 'left', 1); await p.mouse('mouseMoved', 300, 330, { button: 'left', buttons: 1 });
    check('scrolling while selecting does not zoom', await spin(p, 300, 330, -100, 1, 0, 1) === 1 && await p.eval(() => !getSelection().isCollapsed));
    await p.release(300, 330, 'left');

    await b.set({ mode: 3 });
    await p.key('keyDown', 'Control', CTRL);
    check('Ctrl and scroll zooms', near(await spin(p, 600, 300, -100, 1, CTRL), 1.4, 0.001), await zoom(p));
    await p.key('keyUp', 'Control'); await esc(p); await log();
    await spin(p, 600, 300, -8, 5, CTRL);
    check('a touchpad pinch is left to Chrome', await zoom(p) === 1);
    check('no errors', !p.errors.length, p.errors);
  },

  async layout(b) {
    const p = await b.open(url('/plain'));
    async function keepsSpot(name, x, y) {
      const place = (s) => { const r = document.querySelector('#spot').getBoundingClientRect(); return [(s.x - r.x) / r.width, (s.y - r.y) / r.height, r.width]; };
      const [x0, y0] = await p.eval(place, { x, y });
      const z = await spin(p, x, y, -100, 4);
      const [x1, y1, w] = await p.eval(place, { x, y });
      check(`${name}: the spot under the pointer stays there`, z > 3 && near(x1 * w, x0 * w) && near(y1 * w, y0 * w), [z, x0, y0, x1, y1]);
    }
    await scrollTo(p, 1200);
    const before = await picture(p);
    await keepsSpot('scrolled page', 710, 310);
    await p.eval(() => window.scrollTo(1e9, 1e9)); await sleep(80);
    const end = await p.eval(() => { const r = document.querySelector('body > p:last-of-type').getBoundingClientRect(); return [r.right, r.bottom, innerWidth, innerHeight]; });
    check('the far edges can be reached', end[0] <= end[2] && end[1] <= end[3], end);
    await scrollTo(p, 0);
    check('the near edges can be reached', near((await rect(p, 'body')).x, 8 * 1.4 ** 4), await rect(p, 'body'));
    await esc(p); await scrollTo(p, 1200);
    check('a reset leaves nothing behind', await picture(p) === before);
    await spin(p, 200, 500, -100, 3); await esc(p);
    check('Esc goes back to where the zoom began', near(await p.eval(() => scrollY), 1200), await p.eval(() => scrollY));
    await spin(p, 710, 310, -100, 3); await spin(p, 710, 310, 100, 3);
    check('zooming in and out returns to the same place', near(await p.eval(() => scrollY), 1200), await p.eval(() => scrollY));

    await p.goto(url('/short')); await keepsSpot('short page', 1010, 620); await esc(p);
    await p.goto(url('/rtl')); await scrollTo(p, 1200); await keepsSpot('right-to-left page', 710, 310); await esc(p);

    await p.goto(url('/locked'));
    const locked = await picture(p);
    await spin(p, 900, 700, -100, 4); await esc(p);
    check('a page that cannot scroll is back where it was', await picture(p) === locked);
    await p.goto(url('/inner'));
    await p.eval(() => { document.body.scrollTop = 500; }); await sleep(50);
    await spin(p, 600, 400, -100, 3);
    check('a scrolling body keeps its place while zoomed', await p.eval(() => document.body.scrollTop) === 500);
    await esc(p);
    check('and afterwards', await p.eval(() => document.body.scrollTop) === 500);

    await p.goto(url('/plain')); await spin(p, 600, 400, -100, 2);
    await p.eval(() => history.pushState({}, '', '/other')); await sleep(100);
    check('a new page in a single-page app starts at 100%', await zoom(p) === 1);
    await spin(p, 600, 400, -100, 2);
    await p.eval(() => document.querySelector('#spot').requestFullscreen()); await sleep(300);
    check('fullscreen ends the zoom', await zoom(p) === 1);
    check('and does not zoom the page behind it', await spin(p, 600, 400, -100, 2) === 1);
    check('no errors', !p.errors.length, p.errors);
  },

  async fixed(b) {
    const p = await b.open(url('/fixed'));
    const ids = ['#head', '#foot', '#side', '#mid', '#stick', '#inner', '#boxhead'];
    await p.eval(() => { document.querySelector('#box').scrollTop = 40; });
    await scrollTo(p, 700);
    const before = await picture(p), was = {};
    for (const id of ids) was[id] = await rect(p, id);
    await p.mouse('mouseMoved', 600, 300);
    const z = await spin(p, 600, 300, -100, 2);
    for (const id of ids) {
      const is = await rect(p, id), old = was[id];
      const want = { x: 600 + (old.x - 600) * z, y: 300 + (old.y - 300) * z, w: old.w * z, h: old.h * z };
      check(`${id} stays in its place on the page`, Object.keys(want).every((k) => near(is[k], want[k], 2)), { is, want });
    }
    check('fixed parts are see-through', near(await p.eval(() => +getComputedStyle(document.querySelector('#head')).opacity), 0.5, 0.01));
    check('blurry layers are switched off', await p.eval(() => getComputedStyle(document.querySelector('#blur')).willChange) === 'filter');

    const toggle = (on) => p.eval((v) => { document.querySelector('#modal').classList.toggle('open', v); }, on).then(() => sleep(120));
    const [w, h] = await p.eval(() => [document.documentElement.clientWidth, document.documentElement.clientHeight]);
    await toggle(true);
    const d = await rect(p, '#dialog');
    check('a dialog opened while zoomed is at its normal place and size', near(d.w, 300) && near(d.x + d.w / 2, w / 2) && near(d.y + d.h / 2, h / 2), d);
    await spin(p, 600, 300, 100, 1, 0); await spin(p, 600, 300, -100, 1); await sleep(300);
    const d2 = await rect(p, '#dialog');
    check('and stays there while scrolling and zooming', near(d2.x, d.x) && near(d2.y, d.y) && near(d2.w, 300), [d, d2]);
    await toggle(false); await toggle(true);
    const d3 = await rect(p, '#dialog');
    check('also the second time', near(d3.w, 300) && near(d3.y, d.y), d3);
    await toggle(false);

    // A menu placed the way most sites do it: the button's place in the window plus the scroll position.
    const menu = await p.eval(async () => {
      const el = document.createElement('div');
      el.style.cssText = `position:absolute;width:120px;height:80px;left:${500 + scrollX}px;top:${250 + scrollY}px`;
      document.body.append(el);
      await new Promise((r) => setTimeout(r, 120));
      const r = el.getBoundingClientRect();
      el.remove();
      return [r.x, r.y, r.width];
    });
    check('a menu opened while zoomed is next to its button', near(menu[0], 500) && near(menu[1], 250) && near(menu[2], 120), menu);
    const top = await p.eval(async () => {
      const el = document.createElement('dialog');
      el.style.cssText = 'width:200px;height:50px;padding:0;border:0';
      document.body.append(el); el.showModal();
      await new Promise((r) => setTimeout(r, 120));
      const r = el.getBoundingClientRect();
      el.remove();
      return [r.x, r.width];
    });
    check("the browser's own dialogs are not touched", near(top[1], 200) && near(top[0], (w - 200) / 2), top);

    await esc(p); await scrollTo(p, 700);
    const left = await picture(p), at = [...left].findIndex((c, i) => c !== before[i]);
    check('a reset leaves nothing behind, and nothing slides back', left === before, [before.slice(at - 100, at + 60), left.slice(at - 100, at + 60)]);

    await b.set({ fixFixedTransparency: false }); await spin(p, 600, 300, -100);
    check('see-through can be turned off', await p.eval(() => getComputedStyle(document.querySelector('#head')).opacity) === '1');
    await b.set({ fixFixed: false }); await sleep(50);
    check('changing a fix ends the zoom', await zoom(p) === 1);
    check('no errors', !p.errors.length, p.errors);
  },

  async frames(b) {
    const p = await b.open(url('/frames'));
    p.slow = 250; // messages between processes take a moment
    let x, y, awake;
    // Headless Chrome sometimes never sends the mouse to a frame in another process, extension or not. A reload helps.
    for (let load = 0; load < 4 && !awake; load++) {
      if (load) { console.log('(reloading, the inner frame gets no mouse)'); await p.goto(url('/frames')); }
      await p.eval(() => { window.seen = []; addEventListener('message', (e) => { if (e.data === 'awake') window.awake = true; else window.seen.push(e.data); }); });
      const f = await rect(p, '#f');
      // Inside the frame in the frame: 10px border and 5px padding, then 50px to the inner one.
      x = f.x + 15 + 50 + 100; y = f.y + 15 + 50 + 100;
      for (let i = 0; i < 30 && !awake; i++) { await p.mouse('mouseMoved', x + i % 9, y); await sleep(100); awake = await p.eval(() => window.awake); }
    }
    check('the inner frame gets the mouse', awake);
    await sleep(300);
    for (const round of ['', ', also while zoomed']) {
      const old = await rect(p, '#f'), z0 = await zoom(p);
      const k = await spin(p, x, y, -100, 2) / z0;
      const is = await rect(p, '#f');
      check(`frames in frames from other sites zoom at the pointer${round}`, k > 1.5 && near(is.x, x + (old.x - x) * k, 3) && near(is.y, y + (old.y - y) * k, 3), { k, is, old });
    }
    await p.press(x, y, 'middle', 4, ALT); await p.release(x, y, 'middle', 0, ALT); await sleep(150);
    check('the middle click in a frame resets', await zoom(p) === 1);
    check('frames without an address work', await spin(p, 900, 200, -100, 2) > 1.5, await zoom(p));
    await p.press(900, 200, 'left', 1); await p.release(900, 200, 'left'); await esc(p);
    check('Esc in a frame resets', await zoom(p) === 1);
    check("pages never see the extension's messages", await p.eval(() => window.seen.length) === 0, await p.eval(() => window.seen));
    await p.eval(() => { for (const key of [undefined, null, 'x']) postMessage({ tag: 'alt-zoom', key, type: 'wheel', delta: -500, x: 5, y: 5 }, '*'); });
    await sleep(100);
    check('faked messages do nothing', await zoom(p) === 1);
    await b.set({ mode: 1 }); await scrollTo(p, 0);
    await p.press(x, y, 'right', 2);
    check('the right button works in frames', await spin(p, x, y, -100, 1, 0, 2) > 1.3);
    await p.release(x, y, 'right'); await esc(p); await sleep(100);
    await b.set({ mode: 0, offSites: ['a.test'] });
    check('a switched off site is off, frames included', await spin(p, x, y, -100, 2) === 1 && await spin(p, 1100, 600, -100, 2) === 1);
    check('no errors', !p.errors.length, p.errors);
  },

  async settings(b) {
    const s = b.settings, p = await b.open(url('/plain'));
    const saved = () => s.eval(() => chrome.storage.sync.get());
    const pick = (sel) => s.eval((q) => document.querySelector(q).click(), sel).then(() => sleep(120));
    const type = (sel, v) => s.send('Page.bringToFront').then(() => s.eval((q, x) => { const e = document.querySelector(q); e.value = x; e.dispatchEvent(new Event('input', { bubbles: true })); }, sel, v)).then(() => sleep(600)).then(() => p.send('Page.bringToFront'));
    await pick('[name=speed][value="2"]');
    check('a choice saves itself', (await saved()).mult === 0.5 && (await saved()).speed === 2, await saved());
    check('and works in open tabs', near(await spin(p, 600, 400, -100), 1.5, 0.001), await zoom(p)); await esc(p);
    await pick('[name=speed][value="3"]'); await type('[name=speedCustom]', '1');
    check('a custom speed works', near(await spin(p, 600, 400, -100), 2, 0.001), await zoom(p)); await esc(p);
    await type('[name=speedCustom]', '');
    check('an empty box is not saved', (await saved()).mult === 1);
    await type('[name=offSites]', 'https://www.Example.com/page\nmaps.test\n\nmaps.test');
    check('site names are tidied', (await saved()).offSites.join() === 'example.com,maps.test', (await saved()).offSites);
    await pick('[name=fixFixed]');
    check('settings that depend on another are greyed out', await s.eval(() => document.querySelector('[name=fixFixedTransparency]').disabled));
    await pick('#defaults');
    const reset = await saved();
    check('reset to defaults', reset.mult === 0.4 && reset.offSites.length === 0 && reset.fixFixed, reset);
    // What version 2.5.2 could leave behind, a broken value included.
    await b.set({ advanced: 1, mode: 1, speed: 3, speedCustom: 0.8, mult: 0.8, smoothness: 2, steps: 6, fixTouchpadScrollThreshold: null });
    await s.send('Page.reload'); await sleep(500);
    const old = await s.eval(() => [document.querySelector('[name=mode]:checked').value, document.querySelector('[name=speedCustom]').value,
      document.querySelector('[name=smoothness]:checked').value, document.querySelector('[name=fixTouchpadScrollThreshold]').value, document.querySelector('#advanced').open].join());
    check('settings from older versions are kept', old === '1,0.8,2,30,true', old);
    check('every control has a name', await s.eval(() => [...document.querySelectorAll('input,textarea,button')].every((e) => (e.labels?.[0] || e).textContent.trim())));
    check('no errors', !s.errors.length && !p.errors.length, [...s.errors, ...p.errors]);
  },
};

await new Promise((r) => { server.listen(0, r); });
port = server.address().port;
const chosen = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(groups);
async function run(name) {
  const started = Date.now();
  let b;
  try { b = await launch(); await groups[name](b); } catch (error) { check(`${name} ran to the end`, false, error.stack); } finally { await b?.close(); }
  console.log(`${name}: ${((Date.now() - started) / 1000).toFixed(1)} s`);
}
// Three browsers at a time. More of them only slow each other down.
await Promise.all([1, 2, 3].map(async () => { while (chosen.length) await run(chosen.shift()); }));
server.closeAllConnections();
console.log(`${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
