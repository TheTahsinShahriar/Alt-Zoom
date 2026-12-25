// A small Chrome DevTools client, so the tests need nothing but Node and Chrome for Testing.
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

export const EXT = resolve(import.meta.dirname, '..');
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
export const ALT = 1, CTRL = 2;

// Chrome works out the id of an unpacked extension from its folder.
const ID = createHash('sha256').update(Buffer.from(EXT, process.platform === 'win32' ? 'utf16le' : 'utf8')).digest('hex').slice(0, 32)
  .replace(/./g, (c) => String.fromCharCode(97 + parseInt(c, 16)));

function findChrome() {
  if (process.env.CHROME) return process.env.CHROME;
  const dir = join(homedir(), '.cache/puppeteer/chrome');
  const found = existsSync(dir) && readdirSync(dir).sort().reverse().map((v) => join(dir, v, 'chrome-win64/chrome.exe')).find(existsSync);
  if (!found) throw new Error('Set CHROME to a Chrome for Testing or Chromium binary.');
  return found;
}

// Chrome sometimes hangs while starting. A new try gets past that.
export async function launch(options) {
  for (let i = 1; ; i++) { try { return await start(options); } catch (error) { if (i === 3) throw error; } }
}

// Whatever went wrong, leave no browsers or profiles behind.
const started = [];
process.on('exit', () => {
  for (const { proc, profile } of started) {
    if (proc.exitCode === null) proc.kill();
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* still in use */ }
  }
});

async function start({ size = [1200, 800], args = [] } = {}) {
  const profile = mkdtempSync(join(tmpdir(), 'alt-zoom-'));
  const proc = spawn(findChrome(), ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${profile}`, `--window-size=${size}`,
    '--disable-gpu', '--mute-audio', '--disable-background-networking', '--disable-component-update', '--no-first-run', '--no-default-browser-check',
    '--host-resolver-rules=MAP *.test 127.0.0.1', `--load-extension=${EXT}`, `--disable-extensions-except=${EXT}`, ...args, 'about:blank']);
  started.push({ proc, profile });
  const url = await new Promise((ok, no) => {
    let out = '';
    const late = setTimeout(() => { proc.kill(); no(new Error(`Chrome did not start: ${out}`)); }, 12000);
    proc.stderr.on('data', (d) => { out += d; const m = out.match(/ws:\/\/\S+/); if (m) { clearTimeout(late); ok(m[0]); } });
  });
  const ws = new WebSocket(url);
  await new Promise((r) => { ws.onopen = r; });
  let n = 0;
  const waits = new Map(), listeners = [];
  ws.onmessage = ({ data }) => {
    const m = JSON.parse(data);
    if (!m.id) return listeners.forEach((f) => f(m));
    const w = waits.get(m.id); waits.delete(m.id);
    if (m.error) w?.no(new Error(m.error.message)); else w?.ok(m.result);
  };
  const call = (method, params = {}, sessionId) => new Promise((ok, no) => {
    const id = ++n, late = setTimeout(() => { waits.delete(id); no(new Error(`No answer to ${method}`)); }, 15000);
    waits.set(id, { ok: (v) => { clearTimeout(late); ok(v); }, no: (e) => { clearTimeout(late); no(e); } });
    ws.send(JSON.stringify({ id, method, params, sessionId }));
  });

  async function attach(targetId) {
    const { sessionId } = await call('Target.attachToTarget', { targetId, flatten: true });
    const s = (m, p) => call(m, p, sessionId);
    const errors = [];
    listeners.push((m) => { if (m.sessionId === sessionId && m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); });
    await s('Runtime.enable');
    const mouse = (type, x, y, more = {}) => s('Input.dispatchMouseEvent', { type, x, y, ...more });
    const page = {
      send: s, errors, mouse,
      async eval(fn, ...args) {
        const r = await s('Runtime.evaluate', { expression: `(${fn})(...${JSON.stringify(args)})`, awaitPromise: true, returnByValue: true, userGesture: true });
        if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description || r.exceptionDetails.text);
        return r.result.value;
      },
      async until(fn, ...args) {
        for (let i = 0; i < 60; i++) { const v = await page.eval(fn, ...args).catch(() => null); if (v) return v; await sleep(40); }
        throw new Error(`Timed out waiting for ${fn}`);
      },
      async goto(u) { await s('Page.navigate', { url: u }); await sleep(100); await page.until(() => document.readyState === 'complete'); await sleep(150); },
      wheel: (x, y, deltaY, modifiers = 0, buttons = 0) => mouse('mouseWheel', x, y, { deltaX: 0, deltaY, modifiers, buttons }),
      press: (x, y, button, buttons, modifiers = 0) => mouse('mousePressed', x, y, { button, buttons, modifiers, clickCount: 1 }),
      release: (x, y, button, buttons = 0, modifiers = 0) => mouse('mouseReleased', x, y, { button, buttons, modifiers, clickCount: 1 }),
      key: (type, key, modifiers = 0, code = key) => s('Input.dispatchKeyEvent', { type, key, code, modifiers, windowsVirtualKeyCode: { Escape: 27, Alt: 18, Control: 17 }[key] || 0 }),
      async shot(path) { writeFileSync(path, Buffer.from((await s('Page.captureScreenshot', { format: 'png' })).data, 'base64')); },
    };
    await s('Page.enable').catch(() => {});
    return page;
  }

  const open = async (u) => { const p = await attach((await call('Target.createTarget', { url: u })).targetId); await sleep(150); await p.until(() => location.href !== 'about:blank' && document.readyState === 'complete'); await sleep(100); return p; };
  async function close() {
    const gone = new Promise((r) => proc.once('exit', r));
    call('Browser.close').catch(() => {});
    await Promise.race([gone, sleep(3000)]);
    if (proc.exitCode === null) proc.kill();
    ws.close();
    try { rmSync(profile, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch { /* a temp folder */ }
  }
  // The settings page stays open, unlike the worker. It can only load once the extension has.
  for (let i = 0; i < 40; i++) {
    const { targetId } = await call('Target.createTarget', { url: `chrome-extension://${ID}/options/options.html` });
    const settings = await attach(targetId);
    for (let j = 0; j < 10; j++) {
      if (await settings.eval(async () => (await chrome.storage.local.get('frameKey')).frameKey).catch(() => null)) {
        return { open, close, settings, set: (v) => settings.eval((x) => chrome.storage.sync.set(x), v).then(() => sleep(80)) };
      }
      await sleep(50);
    }
    await call('Target.closeTarget', { targetId });
  }
  await close();
  throw new Error('The extension did not load');
}
