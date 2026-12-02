'use strict';
/*
 * Full-page integration test of dist/index.html as an iPad (UA "Macintosh" + maxTouchPoints=5).
 *
 *   NODE_PATH=$(npm root -g) node --test tests/integration.nodetest.js
 *
 * What is real:  index.html, script.js, input_controller.js, touch_controls.js(+css), the CDN libraries
 *                (jQuery, rivets, bootstrap, popper, toastr, FileSaver are fetched through the sandbox
 *                proxy; if they are unreachable the suite is skipped with a message), real multi-touch
 *                through CDP Input.dispatchTouchEvent.
 * What is faked: dist/n64wasm.js (+ .wasm is never requested). The stub provides Module.callMain, cwrap
 *                (recorders), FS, HEAP16 and no-op _neil_* functions. After callMain it polls
 *                inputController.updateMobileControls() every 16 ms exactly like code/mymain.cpp does,
 *                and the recorded neil_send_mobile_controls(string, vx, vy) calls land in window.__mobile.
 *                A tiny fake ROM is uploaded through the real #file-upload input.
 * Screenshots go to $SHOT_DIR (default /tmp/claude-0/shots), never into the repo.
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const L = require('./lib');

const IPAD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
const FAKE_N64WASM = `
(function () {
  var real = window.Module;
  window.__mobile = []; window.__calls = []; window.__fsWrites = [];
  window.FS = { writeFile: function (n) { window.__fsWrites.push(n); }, readFile: function () { return new Uint8Array(0); } };
  real.HEAP16 = new Int16Array(70000);
  real._neilGetSoundBufferResampledAddress = function () { return 0; };
  real.cwrap = function (name) {
    return function () {
      var a = Array.prototype.slice.call(arguments);
      if (name === 'neil_send_mobile_controls') window.__frame = { s: a[0], vx: parseFloat(a[1]), vy: parseFloat(a[2]) };
      else window.__calls.push({ name: name, args: a });
    };
  };
  real.callMain = function (args) {
    window.__mainArgs = args;
    // the real core calls this once per frame from mymain.cpp (EM_ASM)
    // like the real core: all buttons are cleared at the start of every frame, so a frame in which JS made
    // no call (idle) is an all-released frame
    window.__poll = setInterval(function () {
      window.__frame = null;
      window.myApp.rivetsData.inputController.updateMobileControls();
      window.__mobile.push(window.__frame || { s: '00000000000000', vx: 0, vy: 0 });
      if (window.__mobile.length > 600) window.__mobile.splice(0, 300);
    }, 16);
  };
  // any other _neil_* export is a harmless no-op
  window.Module = new Proxy(real, { get: function (t, k) { if (k in t) return t[k]; if (typeof k === 'string' && k[0] === '_') return function () { return 0; }; return undefined; }, set: function (t, k, v) { t[k] = v; return true; } });
  window.Module.onRuntimeInitialized && window.Module.onRuntimeInitialized();
})();`;

const CDN = /^https?:\/\/(code\.jquery\.com|cdnjs\.cloudflare\.com|maxcdn\.bootstrapcdn\.com|cdn\.jsdelivr\.net|stackpath\.bootstrapcdn\.com)\//;
let srv, browser;
test.before(async () => {
    srv = await L.serveRoot();
    browser = await L.loadPlaywright().chromium.launch();
});
test.after(async () => { await browser.close(); await srv.close(); });

async function openIpad(viewport) {
    const ctx = await browser.newContext({ userAgent: IPAD_UA, viewport, hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }); });
    // CDN libraries: fetch through the sandbox proxy (Node side); abort when unreachable
    await ctx.route(CDN, async (route) => {
        try { const r = await route.fetch(); await route.fulfill({ response: r }); } catch (e) { await route.abort(); }
    });
    await ctx.route('**/dist/n64wasm.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_N64WASM }));
    await ctx.route('**/dist/n64wasm.wasm', (route) => route.fulfill({ status: 200, contentType: 'application/wasm', body: '' }));
    const t = await L.touchPage(ctx);
    t.ctx = ctx; t.errors = []; t.logs = [];
    t.page.on('pageerror', (e) => t.errors.push(e.message));
    t.page.on('console', (m) => t.logs.push(m.text()));
    await t.page.goto(srv.url + '/dist/index.html');
    return t;
}

async function boot(t) {
    const ok = await t.page.waitForFunction(() => window.jQuery && window.rivets && window.myApp && window.myApp.rivetsData && window.myApp.rivetsData.inputController, null, { timeout: 15000 }).then(() => true).catch(() => false);
    if (!ok) return false;
    await t.page.waitForFunction(() => window.Module && window.Module.callMain, null, { timeout: 15000 });
    // upload a fake ROM through the real file input
    await t.page.setInputFiles('#file-upload', { name: 'fake.z64', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1024, 1) });
    await t.page.waitForFunction(() => window.__mainArgs && window.myApp.mobileMode !== undefined && document.documentElement.classList.contains('tc-active'), null, { timeout: 15000 });
    await t.page.waitForFunction(() => window.__mobile.length > 3);
    return true;
}

const last = (t) => t.page.evaluate(() => window.__mobile[window.__mobile.length - 1]);
async function waitFor(t, pred, arg, msg) {
    try { await t.page.waitForFunction(pred, arg, { timeout: 3000 }); }
    catch (e) { assert.fail(msg + ' (last=' + JSON.stringify(await last(t)) + ')'); }
}
const ctr = (s) => [s.cx, s.cy];

test('iPad: full page boots into touch mode and the controls drive neil_send_mobile_controls', async (tt) => {
    const t = await openIpad({ width: 1194, height: 834 });
    if (!(await boot(t))) { await t.ctx.close(); return tt.skip('CDN libraries (jQuery/rivets) unreachable from the sandbox: ' + t.errors.join(' | ')); }
    const IDX = { up: 0, down: 1, left: 2, right: 3, a: 4, b: 5, start: 6, z: 7, l: 8, r: 9, cu: 10, cd: 11, cl: 12, cr: 13 };
    const geo = () => t.page.evaluate(() => JSON.parse(JSON.stringify(myApp.rivetsData.inputController.touch.geo)));
    const g = await geo();

    await tt.test('mobile mode detected for iPad UA, layer populated, ROM boot path ran', async () => {
        assert.equal(await t.page.evaluate(() => navigator.maxTouchPoints), 5);
        assert.equal(await t.page.evaluate(() => myApp.mobileMode), true);
        assert.equal(await t.page.evaluate(() => myApp.iosMode), true);
        assert.deepEqual(await t.page.evaluate(() => window.__mainArgs), ['custom.v64']);
        assert.equal(await t.page.evaluate(() => document.documentElement.classList.contains('tc-active')), true);
        const n = await t.page.evaluate(() => ({
            layer: document.getElementById('tcLayer').classList.contains('tc-layer'),
            keys: [...document.querySelectorAll('#tcLayer [data-key]')].map((e) => e.dataset.key).sort(),
            dpad: !!document.querySelector('#tcLayer .tc-dpad'), stick: !!document.querySelector('#tcLayer .tc-stick-base'),
            canvasInBox: document.getElementById('canvas').parentElement.id,
            mobileVisible: getComputedStyle(document.getElementById('mobileDiv')).display,
            mainHidden: getComputedStyle(document.getElementById('maindiv')).display
        }));
        assert.equal(n.layer, true);
        assert.deepEqual(n.keys, ['a', 'b', 'cd', 'cl', 'cr', 'cu', 'l', 'menu', 'r', 'start', 'z']);
        assert.equal(n.dpad && n.stick, true);
        assert.equal(n.canvasInBox, 'mobileCanvas');
        assert.notEqual(n.mobileVisible, 'none'); assert.equal(n.mainHidden, 'none');
        // the emulator is polled continuously with an all-zero state
        const s = await last(t);
        assert.equal(s.s, '00000000000000'); assert.equal(s.vx, 0); assert.equal(s.vy, 0);
        // canvas 4:3 and inside the viewport
        const c = await t.page.evaluate(() => { const r = document.getElementById('canvas').getBoundingClientRect(); return { w: r.width, h: r.height, l: r.left, t: r.top, W: innerWidth, H: innerHeight }; });
        assert.ok(Math.abs(c.w / c.h - 4 / 3) < 0.01); assert.ok(c.l >= -0.5 && c.t >= -0.5 && c.l + c.w <= c.W + 0.5 && c.t + c.h <= c.H + 0.5);
        await t.page.screenshot({ path: L.SHOTS + '/ipad-landscape-1194x834.png' });
    });

    await tt.test('tapping each button sets exactly its index in the sent string', async () => {
        for (const k of ['a', 'b', 'start', 'z', 'l', 'r', 'cu', 'cd', 'cl', 'cr']) {
            await t.fingers.down(1, ...ctr(g.shapes[k]));
            await waitFor(t, (i) => window.__mobile[window.__mobile.length - 1].s[i] === '1', IDX[k], 'index of ' + k + ' never became 1');
            const s = (await last(t)).s;
            assert.equal(s.split('').filter((c) => c === '1').length, 1, k + ' => ' + s);
            assert.equal(s[IDX[k]], '1');
            await t.fingers.up(1);
            await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, k + ' stuck after release');
        }
    });

    await tt.test('A index 4 (explicit), A+B+C-up multi-touch, release', async () => {
        await t.fingers.down(1, ...ctr(g.shapes.a));
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s[4] === '1', null, 'A');
        await t.fingers.down(2, ...ctr(g.shapes.b)); await t.fingers.down(3, ...ctr(g.shapes.cu));
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00001100001000', null, 'A+B+CU string');
        await t.fingers.upAll();
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'released');
    });

    await tt.test('d-pad indexes 0-3 and diagonals', async () => {
        const dp = g.dpad, r = dp.R * 0.85;
        const cases = [['up', 0, -1, '1000'], ['down', 0, 1, '0100'], ['left', -1, 0, '0010'], ['right', 1, 0, '0001'], ['ur', 0.71, -0.71, '1001'], ['dl', -0.71, 0.71, '0110']];
        for (const [name, ux, uy, want] of cases) {
            await t.fingers.down(1, dp.cx + ux * r, dp.cy + uy * r);
            await waitFor(t, (w) => window.__mobile[window.__mobile.length - 1].s.slice(0, 4) === w, want, 'dpad ' + name);
            assert.equal((await last(t)).s.slice(4), '0000000000');
            await t.fingers.up(1);
            await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'dpad release');
        }
    });

    await tt.test('analog stick: up gives vy>0, down vy<0, release resets, never exceeds 1', async () => {
        const st = g.stick;
        await t.fingers.down(1, st.cx, st.cy);
        await t.fingers.move(1, st.cx, st.cy - st.R * 2);
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].vy > 0.9, null, 'stick up');
        let s = await last(t); assert.ok(Math.hypot(s.vx, s.vy) <= 1 + 1e-9); assert.equal(s.s, '00000000000000', 'stick does not press d-pad keys');
        await t.fingers.move(1, st.cx + st.R * 2, st.cy + st.R * 2);
        await waitFor(t, () => { const m = window.__mobile[window.__mobile.length - 1]; return m.vy < -0.5 && m.vx > 0.5; }, null, 'stick down-right');
        s = await last(t); assert.ok(Math.hypot(s.vx, s.vy) <= 1 + 1e-9);
        await t.fingers.up(1);
        await waitFor(t, () => { const m = window.__mobile[window.__mobile.length - 1]; return m.vx === 0 && m.vy === 0; }, null, 'stick reset');
    });

    await tt.test('on-screen menu opens with the menu button and closes with Resume (real taps)', async () => {
        await t.fingers.down(1, ...ctr(g.shapes.a));
        await t.fingers.down(2, ...ctr(g.shapes.menu));
        await t.fingers.upAll();
        await t.page.waitForSelector('#mobileButtons.tc-open', { timeout: 3000 });
        assert.equal(await t.page.evaluate(() => getComputedStyle(document.getElementById('mobileButtons')).display !== 'none'), true);
        assert.equal(await t.page.evaluate(() => myApp.rivetsData.inputController.touch.menuOpen), true);
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'A released by opening the menu');
        await t.page.screenshot({ path: L.SHOTS + '/ipad-landscape-menu.png' });
        // controls underneath do not react while the menu is open
        await t.fingers.down(1, ...ctr(g.shapes.b)); await t.fingers.up(1);
        assert.equal((await last(t)).s, '00000000000000');
        // settings in the panel are wired to TouchControls (real tap on the checkbox label)
        await t.page.locator('#tcFloating').tap();
        assert.equal(await t.page.evaluate(() => myApp.rivetsData.inputController.touch.settings.floatingStick), true);
        await t.page.locator('#tcFloating').tap();
        assert.equal(await t.page.evaluate(() => myApp.rivetsData.inputController.touch.settings.floatingStick), false);
        await t.page.locator('.tc-close').tap();
        await t.page.waitForFunction(() => !document.getElementById('mobileButtons').classList.contains('tc-open'));
        assert.equal(await t.page.evaluate(() => myApp.rivetsData.inputController.touch.menuOpen), false);
        // and the controls work again
        await t.fingers.down(1, ...ctr(g.shapes.a));
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s[4] === '1', null, 'A after menu closed');
        await t.fingers.up(1);
    });

    await tt.test('hide setting keeps the menu reachable; backgrounding the tab releases keys', async () => {
        await t.page.evaluate(() => myApp.rivetsData.inputController.touch.setSetting('hidden', true));
        await t.fingers.down(1, ...ctr(g.shapes.a)); await t.fingers.up(1);
        assert.equal((await last(t)).s, '00000000000000');
        await t.fingers.down(1, ...ctr(g.shapes.menu)); await t.fingers.up(1);
        await t.page.waitForSelector('#mobileButtons.tc-open');
        await t.page.evaluate(() => { myApp.hideMobileMenu(); myApp.rivetsData.inputController.touch.setSetting('hidden', false); });
        await t.fingers.down(1, ...ctr(g.shapes.a));
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s[4] === '1', null, 'A held');
        await t.page.evaluate(() => { Object.defineProperty(document, 'hidden', { configurable: true, get: () => true }); document.dispatchEvent(new Event('visibilitychange')); });
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'tab hidden releases A');
        await t.page.evaluate(() => { delete document.hidden; });
        await t.fingers.upAll();
    });

    await tt.test('rotation to portrait: layout recalculated, controls still map correctly', async () => {
        await t.fingers.down(1, ...ctr(g.shapes.a)); // finger held during the rotation
        await t.page.setViewportSize({ width: 834, height: 1194 });
        await t.page.waitForFunction(() => !myApp.rivetsData.inputController.touch.geo.landscape);
        await t.fingers.upAll();
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'nothing stuck after rotation');
        const gp = await geo();
        assert.equal(gp.landscape, false);
        await t.fingers.down(1, ...ctr(gp.shapes.b));
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].s[5] === '1', null, 'B in portrait');
        await t.fingers.up(1);
        await t.fingers.down(1, gp.stick.cx, gp.stick.cy); await t.fingers.move(1, gp.stick.cx, gp.stick.cy - gp.stick.R * 2);
        await waitFor(t, () => window.__mobile[window.__mobile.length - 1].vy > 0.9, null, 'stick up in portrait');
        await t.fingers.up(1);
        await t.page.screenshot({ path: L.SHOTS + '/ipad-portrait-834x1194.png' });
        await t.page.setViewportSize({ width: 1194, height: 834 });
        await t.page.waitForFunction(() => myApp.rivetsData.inputController.touch.geo.landscape);
    });

    const real = t.errors.filter((e) => !/AudioContext|ScriptProcessor|play\(\)/i.test(e));
    assert.deepEqual(real, [], 'uncaught page errors: ' + real.join(' | '));
    await t.ctx.close();
});

test('desktop UA (no touch, wide window) stays in desktop mode', async (tt) => {
    const ctx = await browser.newContext({ viewport: { width: 1280, height: 800 }, serviceWorkers: 'block' });
    await ctx.route(CDN, async (route) => { try { const r = await route.fetch(); await route.fulfill({ response: r }); } catch (e) { await route.abort(); } });
    const page = await ctx.newPage();
    await page.goto(srv.url + '/dist/index.html');
    const ok = await page.waitForFunction(() => window.myApp && window.jQuery, null, { timeout: 15000 }).then(() => true).catch(() => false);
    if (!ok) { await ctx.close(); return tt.skip('CDN unreachable'); }
    assert.equal(await page.evaluate(() => myApp.mobileMode), false);
    assert.equal(await page.evaluate(() => document.documentElement.classList.contains('tc-active')), false);
    await ctx.close();
});
