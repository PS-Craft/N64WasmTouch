'use strict';
/*
 * Performance-path tests (full page, iPad UA, fake emulator core):
 *   (a) InputController.updateMobileControls skips the JS->WASM call while idle
 *   (b) audioAvailable()/hasEnoughSamples() equal the original O(n) loops
 *   (c) AudioContext suspend/resume around the touch menu (+ perf HUD "Paused")
 *   (d) stick thumb is moved with transform only; layout() mid-drag releases cleanly; dpad group class
 *   (e) micro-benchmark of the pointer handlers under 4x CPU throttle (skip with N64_SKIP_BENCH=1)
 *
 *   NODE_PATH=$(npm root -g) node --test tests/perf.nodetest.js
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const L = require('./lib');

const IPAD_UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Safari/605.1.15';
// Fake core: records every neil_send_mobile_controls call in __sendCalls and models the real core's
// per-frame "clear all buttons" in a 16 ms poll (a frame without a call is an all-released frame).
const FAKE_N64WASM = `
(function () {
  var real = window.Module;
  window.__mobile = []; window.__calls = []; window.__sendCalls = 0;
  window.FS = { writeFile: function () {}, readFile: function () { return new Uint8Array(0); } };
  real.HEAP16 = new Int16Array(70000);
  real._neilGetSoundBufferResampledAddress = function () { return 0; };
  real.cwrap = function (name) {
    return function () {
      var a = Array.prototype.slice.call(arguments);
      if (name === 'neil_send_mobile_controls') { window.__sendCalls++; window.__frame = { s: a[0], vx: parseFloat(a[1]), vy: parseFloat(a[2]) }; }
      else window.__calls.push({ name: name, args: a });
    };
  };
  real.callMain = function (args) {
    window.__mainArgs = args;
    window.__poll = setInterval(function () {
      window.__frame = null;
      window.myApp.rivetsData.inputController.updateMobileControls();
      window.__mobile.push(window.__frame || { s: '00000000000000', vx: 0, vy: 0 });
      if (window.__mobile.length > 600) window.__mobile.splice(0, 300);
    }, 16);
  };
  window.Module = new Proxy(real, { get: function (t, k) { if (k in t) return t[k]; if (typeof k === 'string' && k[0] === '_') return function () { return 0; }; return undefined; }, set: function (t, k, v) { t[k] = v; return true; } });
  window.Module.onRuntimeInitialized && window.Module.onRuntimeInitialized();
})();`;
// Fake AudioContext with a recorded call log (window.__acLog) and real state transitions.
const FAKE_AUDIO = `
(function () {
  window.__acLog = [];
  function FakeAC() { this.state = 'running'; this.sampleRate = 44100; this.destination = {}; window.__ac = this; }
  FakeAC.prototype.createGain = function () { return { gain: { value: 0 }, connect: function () {} }; };
  FakeAC.prototype.createScriptProcessor = function () { return { connect: function () {} }; };
  FakeAC.prototype.suspend = function () { window.__acLog.push('suspend'); this.state = 'suspended'; return Promise.resolve(); };
  FakeAC.prototype.resume = function () { window.__acLog.push('resume'); this.state = 'running'; return Promise.resolve(); };
  window.AudioContext = FakeAC; window.webkitAudioContext = FakeAC;
})();`;

const CDN = /^https?:\/\/(code\.jquery\.com|cdnjs\.cloudflare\.com|maxcdn\.bootstrapcdn\.com|cdn\.jsdelivr\.net|stackpath\.bootstrapcdn\.com)\//;
let srv, browser;
test.before(async () => {
    srv = await L.serveRoot();
    browser = await L.loadPlaywright().chromium.launch();
});
test.after(async () => { await browser.close(); await srv.close(); });

async function openIpad(opts) {
    opts = opts || {};
    const ctx = await browser.newContext({ userAgent: IPAD_UA, viewport: { width: 1194, height: 834 }, hasTouch: true, isMobile: true, deviceScaleFactor: 2, serviceWorkers: 'block' });
    await ctx.addInitScript(() => { Object.defineProperty(Navigator.prototype, 'maxTouchPoints', { get: () => 5 }); });
    if (opts.audio) await ctx.addInitScript(FAKE_AUDIO);
    await ctx.route(CDN, async (route) => { try { const r = await route.fetch(); await route.fulfill({ response: r }); } catch (e) { await route.abort(); } });
    await ctx.route('**/dist/n64wasm.js*', (route) => route.fulfill({ contentType: 'text/javascript', body: FAKE_N64WASM }));
    await ctx.route('**/dist/n64wasm.wasm', (route) => route.fulfill({ status: 200, contentType: 'application/wasm', body: '' }));
    const t = await L.touchPage(ctx);
    t.ctx = ctx; t.errors = [];
    t.page.on('pageerror', (e) => t.errors.push(e.message));
    await t.page.goto(srv.url + '/dist/index.html');
    return t;
}

async function boot(t) {
    const ok = await t.page.waitForFunction(() => window.jQuery && window.rivets && window.myApp && window.myApp.rivetsData && window.myApp.rivetsData.inputController, null, { timeout: 15000 }).then(() => true).catch(() => false);
    if (!ok) return false;
    await t.page.waitForFunction(() => window.Module && window.Module.callMain, null, { timeout: 15000 });
    await t.page.setInputFiles('#file-upload', { name: 'fake.z64', mimeType: 'application/octet-stream', buffer: Buffer.alloc(1024, 1) });
    await t.page.waitForFunction(() => window.__mainArgs && document.documentElement.classList.contains('tc-active'), null, { timeout: 15000 });
    await t.page.waitForFunction(() => window.__mobile.length > 3);
    return true;
}
const lastFrame = (t) => t.page.evaluate(() => window.__mobile[window.__mobile.length - 1]);
const sendCount = (t) => t.page.evaluate(() => window.__sendCalls);
const ctr = (s) => [s.cx, s.cy];
const geoOf = (t) => t.page.evaluate(() => JSON.parse(JSON.stringify(myApp.rivetsData.inputController.touch.geo)));
async function waitFrame(t, pred, arg, msg) {
    try { await t.page.waitForFunction(pred, arg, { timeout: 3000 }); }
    catch (e) { assert.fail(msg + ' (last=' + JSON.stringify(await lastFrame(t)) + ')'); }
}
const IDLE = '00000000000000';

// ---------------------------------------------------------------------------------------------
test('(a) idle skip of updateMobileControls (full page)', async (tt) => {
    const t = await openIpad();
    if (!(await boot(t))) { await t.ctx.close(); return tt.skip('CDN libraries unreachable from the sandbox'); }
    const g = await geoOf(t);

    await tt.test('idle: no neil_send_mobile_controls calls for ~500 ms of polls', async () => {
        await t.fingers.upAll();
        await L.sleep(100);
        const n0 = await sendCount(t), f0 = await t.page.evaluate(() => window.__mobile.length);
        await L.sleep(500);
        const n1 = await sendCount(t), f1 = await t.page.evaluate(() => window.__mobile.length);
        assert.ok(f1 - f0 >= 10, 'polls must keep running (frames=' + (f1 - f0) + ')');
        assert.equal(n1, n0, 'idle frames must not call into WASM');
        assert.equal((await lastFrame(t)).s, IDLE);
    });

    await tt.test('press A resumes calls immediately (index 4 = 1), stick sets vy>0', async () => {
        const n0 = await sendCount(t);
        await t.fingers.down(1, ...ctr(g.shapes.a));
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s[4] === '1', null, 'A never reached the core');
        assert.ok((await sendCount(t)) > n0);
        assert.equal((await lastFrame(t)).s, '00001000000000');
        await t.fingers.up(1);
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'A stuck');
        const st = g.stick;
        await t.fingers.down(2, st.cx, st.cy);
        await t.fingers.move(2, st.cx, st.cy - st.R * 2);
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].vy > 0, null, 'stick vy never > 0');
        await t.fingers.up(2);
    });

    await tt.test('release returns to idle: calls stop, final frame is all-released (nothing stuck)', async () => {
        await waitFrame(t, () => { const m = window.__mobile[window.__mobile.length - 1]; return m.s === '00000000000000' && m.vx === 0 && m.vy === 0; }, null, 'not released');
        await L.sleep(100);
        const n0 = await sendCount(t);
        await L.sleep(300);
        assert.equal(await sendCount(t), n0, 'calls must stop after release');
        const tail = await t.page.evaluate(() => window.__mobile.slice(-10));
        for (const f of tail) { assert.equal(f.s, IDLE); assert.equal(f.vx, 0); assert.equal(f.vy, 0); }
        assert.equal(await t.page.evaluate(() => myApp.rivetsData.inputController.touch.state.mask), 0);
    });

    await tt.test('keyboard flag (real "d" keydown = Key_Action_A) still produces calls; keyup returns to idle', async () => {
        const n0 = await sendCount(t);
        await t.page.keyboard.down('d');
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s[4] === '1', null, 'keyboard A not sent');
        assert.ok((await sendCount(t)) > n0);
        // while held, calls continue every frame
        const n1 = await sendCount(t); await L.sleep(150);
        assert.ok((await sendCount(t)) - n1 >= 3, 'held keyboard key must keep sending');
        await t.page.keyboard.up('d');
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'keyboard A stuck');
        await L.sleep(100);
        const n2 = await sendCount(t); await L.sleep(250);
        assert.equal(await sendCount(t), n2, 'idle again after keyup');
    });

    await tt.test('keyboard and touch combine (A via keyboard + B via touch)', async () => {
        await t.page.keyboard.down('d');
        await t.fingers.down(1, ...ctr(g.shapes.b));
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s === '00001100000000', null, 'A+B');
        await t.fingers.up(1);
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s === '00001000000000', null, 'B released, A held');
        await t.page.keyboard.up('d');
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s === '00000000000000', null, 'all released');
    });

    const real = t.errors.filter((e) => !/AudioContext|ScriptProcessor|play\(\)/i.test(e));
    assert.deepEqual(real, [], real.join(' | '));
    await t.ctx.close();
});

// ---------------------------------------------------------------------------------------------
test('(b) audioAvailable()/hasEnoughSamples() equal the original reference loops', async (tt) => {
    const t = await openIpad();
    if (!(await boot(t))) { await t.ctx.close(); return tt.skip('CDN libraries unreachable from the sandbox'); }
    const res = await t.page.evaluate(() => {
        const A = Object.getPrototypeOf(myApp);
        const avail = A.audioAvailable, enough = A.hasEnoughSamples;
        const SIZE = AUDIOBUFFSIZE;
        // reference 1: hasEnoughSamples from commit 753dc73
        function refEnough(w, r) {
            let rt = r, ok = true;
            for (let s = 0; s < SIZE; s++) {
                if (w != rt) { rt += 2; if (rt == 64000) rt = 0; } else ok = false;
            }
            return ok;
        }
        // reference 2: "calculate remaining audio" loop from commit 753dc73
        function refRemaining(w, r) {
            let rem = 0, rt = r;
            for (let i = 0; i < 64000; i++) {
                if (rt != w) { rt += 2; rem += 2; if (rt == 64000) rt = 0; }
            }
            return rem;
        }
        const cases = [];
        const evens = (n) => (Math.floor(n) >> 1) << 1;
        // fixed boundary cases
        const B = [0, 2, 2046, 2048, 2050, 4094, 4096, 31998, 32000, 62000, 62950, 63950, 63996, 63998];
        for (const w of B) for (const r of B) cases.push([w, r]);
        for (let r = 0; r < 64000; r += 2) { cases.push([r, r]); cases.push([(r + 2048) % 64000, r]); cases.push([(r + 2046) % 64000, r]); cases.push([(r + 2050) % 64000, r]); cases.push([(r + 63998) % 64000, r]); }
        for (let i = 0; i < 4000; i++) cases.push([evens(Math.random() * 64000), evens(Math.random() * 64000)]);
        let bad = [], n = 0;
        for (const [w, r] of cases) {
            const o = { audioWritePosition: w, audioReadPosition: r };
            const a = avail.call(o), e = enough.call({ audioWritePosition: w, audioReadPosition: r, audioAvailable: avail });
            n++;
            if (a !== refRemaining(w, r) || e !== refEnough(w, r)) { if (bad.length < 5) bad.push({ w, r, a, ra: refRemaining(w, r), e, re: refEnough(w, r) }); }
        }
        return { n, bad, ok: typeof AUDIOBUFFSIZE };
    });
    assert.ok(res.n > 36000);
    assert.deepEqual(res.bad, []);
    await t.ctx.close();
});

// ---------------------------------------------------------------------------------------------
test('(c) AudioContext pause/resume around the touch menu', async (tt) => {
    const t = await openIpad({ audio: true });
    if (!(await boot(t))) { await t.ctx.close(); return tt.skip('CDN libraries unreachable from the sandbox'); }
    const g = await geoOf(t);
    const log = () => t.page.evaluate(() => window.__acLog.slice());
    const state = () => t.page.evaluate(() => window.__ac.state);
    const openMenu = async () => { await t.fingers.down(1, ...ctr(g.shapes.menu)); await t.fingers.up(1); await t.page.waitForSelector('#mobileButtons.tc-open', { timeout: 3000 }); };
    assert.equal(await t.page.evaluate(() => !!window.__ac), true, 'fake AudioContext must be in use');

    await tt.test('opening the menu suspends the AudioContext; HUD says Paused (if present)', async () => {
        await t.page.evaluate(() => { window.__acLog.length = 0; });
        await openMenu();
        assert.deepEqual(await log(), ['suspend']);
        assert.equal(await state(), 'suspended');
        const hud = await t.page.evaluate(() => { const e = document.getElementById('tcPerf'); return e ? e.textContent : null; });
        if (hud !== null) {
            assert.match(hud, /Paused/);
            await L.sleep(1200); // after a HUD tick it still says Paused while suspended
            assert.match(await t.page.evaluate(() => document.getElementById('tcPerf').textContent), /Paused/);
        }
    });

    await tt.test('any button inside #mobileButtons resumes BEFORE its onclick action runs', async () => {
        await t.page.evaluate(() => {
            window.__seq = [];
            const b = document.createElement('button'); b.id = 'testAction'; b.textContent = 'x';
            b.onclick = () => window.__seq.push('action:' + window.__ac.state);
            document.getElementById('mobileButtons').appendChild(b);
            const log = window.__acLog, push = log.push.bind(log);
            log.push = (v) => { window.__seq.push(v); return push(v); };
        });
        await t.page.evaluate(() => document.getElementById('testAction').click());
        const seq = await t.page.evaluate(() => window.__seq.slice());
        assert.deepEqual(seq, ['resume', 'action:running'], 'resume must precede the action and the context must already be running');
        assert.equal(await state(), 'running');
    });

    await tt.test('closing the menu leaves the context running and stops the HUD refresh', async () => {
        await t.page.evaluate(() => { window.__acLog.length = 0; });
        await t.page.evaluate(() => myApp.hideMobileMenu());
        assert.equal(await state(), 'running');
        assert.equal(await t.page.evaluate(() => document.getElementById('mobileButtons').classList.contains('tc-open')), false);
        assert.equal(await t.page.evaluate(() => myApp.perfTimer), null);
    });

    await tt.test('re-open suspends again; the Resume/close button resumes via real tap', async () => {
        await t.page.evaluate(() => { window.__acLog.length = 0; });
        await openMenu();
        assert.equal(await state(), 'suspended');
        await t.page.locator('.tc-close').tap();
        await t.page.waitForFunction(() => !document.getElementById('mobileButtons').classList.contains('tc-open'));
        assert.equal(await state(), 'running');
        const l = await log();
        assert.equal(l[0], 'suspend'); assert.ok(l.includes('resume'));
        assert.equal(l.filter((x) => x === 'suspend').length, 1, 'no repeated suspends: ' + l);
    });

    await tt.test('pause/resume are idempotent on an already suspended / running context', async () => {
        await t.page.evaluate(() => { window.__acLog.length = 0; myApp.resumeEmulation(); myApp.pauseEmulation(); myApp.pauseEmulation(); myApp.resumeEmulation(); myApp.resumeEmulation(); });
        assert.deepEqual(await log(), ['suspend', 'resume']);
    });

    await t.ctx.close();
});

// ---------------------------------------------------------------------------------------------
test('(d) stick thumb via transform, layout() mid-drag, dpad group class', async (tt) => {
    const t = await openIpad();
    if (!(await boot(t))) { await t.ctx.close(); return tt.skip('CDN libraries unreachable from the sandbox'); }
    const g = await geoOf(t);
    const thumb = () => t.page.evaluate(() => { const s = document.querySelector('.tc-stick-thumb').style; return { left: s.left, top: s.top, w: s.width, transform: s.transform }; });

    await tt.test('dragging the stick changes only transform (left/top/width untouched)', async () => {
        const before = await thumb();
        const st = g.stick;
        await t.fingers.down(1, st.cx, st.cy);
        const seen = [];
        for (const [dx, dy] of [[0.5, 0], [1.5, -1], [-2, 2], [0, -2]]) {
            await t.fingers.move(1, st.cx + st.R * dx, st.cy + st.R * dy);
            seen.push(await thumb());
        }
        for (const s of seen) { assert.equal(s.left, before.left); assert.equal(s.top, before.top); assert.equal(s.w, before.w); assert.match(s.transform, /translate3d/); }
        assert.notEqual(seen[0].transform, seen[3].transform, 'transform must follow the finger');
        await t.fingers.up(1);
        assert.match((await thumb()).transform, /translate3d\(0(\.0)?px,\s*0(\.0)?px/, 'thumb recentred on release');
    });

    await tt.test('layout() (viewport change) mid-drag releases the stick cleanly', async () => {
        const st = g.stick;
        await t.fingers.down(1, st.cx, st.cy);
        await t.fingers.move(1, st.cx, st.cy - st.R * 2);
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].vy > 0.9, null, 'stick up');
        await t.page.setViewportSize({ width: 1100, height: 800 });
        await t.page.waitForFunction(() => innerWidth === 1100 && myApp.rivetsData.inputController.touch.geo.canvas.width > 0);
        await waitFrame(t, () => { const m = window.__mobile[window.__mobile.length - 1]; return m.vx === 0 && m.vy === 0; }, null, 'stick not released by layout');
        const s = await t.page.evaluate(() => { const tc = myApp.rivetsData.inputController.touch; return { mask: tc.state.mask, vx: tc.state.vx, vy: tc.state.vy, pointers: tc.pointers.size }; });
        assert.deepEqual(s, { mask: 0, vx: 0, vy: 0, pointers: 0 });
        assert.match((await thumb()).transform, /translate3d\(0(\.0)?px,\s*0(\.0)?px/);
        await t.fingers.cancel();
        // and the new geometry works
        const g2 = await geoOf(t);
        await t.fingers.down(1, ...ctr(g2.shapes.a));
        await waitFrame(t, () => window.__mobile[window.__mobile.length - 1].s[4] === '1', null, 'A after relayout');
        await t.fingers.up(1);
        await t.page.setViewportSize({ width: 1194, height: 834 });
        await t.page.waitForFunction(() => innerWidth === 1194);
    });

    await tt.test('.tc-dpad.on toggles with any direction (no :has() needed)', async () => {
        const g3 = await geoOf(t);
        const dp = g3.dpad, r = dp.R * 0.85;
        const on = () => t.page.evaluate(() => document.querySelector('.tc-dpad').classList.contains('on'));
        assert.equal(await on(), false);
        await t.fingers.down(1, dp.cx + r, dp.cy);
        assert.equal(await on(), true);
        await t.fingers.move(1, dp.cx, dp.cy - r);   // right -> up stays on
        assert.equal(await on(), true);
        await t.fingers.up(1);
        assert.equal(await on(), false);
        const css = fs.readFileSync(path.join(L.ROOT, 'dist', 'touch_controls.css'), 'utf8');
        const code = css.replace(/\/\*[\s\S]*?\*\//g, '');
        assert.ok(!/:has\(/.test(code), 'touch_controls.css must not use :has()');
        assert.ok(!/will-change|backdrop-filter/.test(code), 'no will-change/backdrop-filter in overlay css');
        assert.match(css, /\.tc-dpad\.on/);
    });

    await t.ctx.close();
});

// ---------------------------------------------------------------------------------------------
test('(e) micro-benchmark: pointer handler time under 4x CPU throttle', { skip: process.env.N64_SKIP_BENCH ? 'N64_SKIP_BENCH set' : false }, async (tt) => {
    const t = await openIpad();
    if (!(await boot(t))) { await t.ctx.close(); return tt.skip('CDN libraries unreachable from the sandbox'); }
    await t.cdp.send('Emulation.setCPUThrottlingRate', { rate: 4 });
    const r = await t.page.evaluate(() => {
        const tc = myApp.rivetsData.inputController.touch, g = tc.geo, layer = document.getElementById('tcLayer');
        const fire = (type, id, x, y) => layer.dispatchEvent(new PointerEvent(type, { pointerId: id, pointerType: 'touch', clientX: x, clientY: y, bubbles: true, cancelable: true, isPrimary: id === 1 }));
        const keys = ['a', 'b', 'z', 'cu'];
        let events = 0;
        const t0 = performance.now();
        for (let round = 0; round < 60; round++) {
            // 4 buttons + stick = 5 fingers
            keys.forEach((k, i) => { fire('pointerdown', 10 + i, g.shapes[k].cx, g.shapes[k].cy); events++; });
            fire('pointerdown', 20, g.stick.cx, g.stick.cy); events++;
            for (let m = 0; m < 40; m++) {
                const a = (m / 40) * Math.PI * 2;
                fire('pointermove', 20, g.stick.cx + Math.cos(a) * g.stick.R * 1.5, g.stick.cy + Math.sin(a) * g.stick.R * 1.5); events++;
                keys.forEach((k, i) => { fire('pointermove', 10 + i, g.shapes[k].cx + (m % 3), g.shapes[k].cy); events++; });
            }
            keys.forEach((k, i) => { fire('pointerup', 10 + i, g.shapes[k].cx, g.shapes[k].cy); events++; });
            fire('pointerup', 20, g.stick.cx, g.stick.cy); events++;
        }
        const dt = performance.now() - t0;
        return { events, perEvent: dt / events, mask: tc.state.mask, vx: tc.state.vx, vy: tc.state.vy, pointers: tc.pointers.size };
    });
    await t.cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
    console.log('# bench: ' + r.events + ' events, ' + r.perEvent.toFixed(4) + ' ms/event at 4x throttle');
    assert.ok(r.events > 10000);
    assert.deepEqual({ mask: r.mask, vx: r.vx, vy: r.vy, pointers: r.pointers }, { mask: 0, vx: 0, vy: 0, pointers: 0 }, 'everything released after the run');
    assert.ok(r.perEvent < 0.25, 'handler time per event ' + r.perEvent.toFixed(4) + ' ms exceeds the 0.25 ms budget (4x throttle)');
    await t.ctx.close();
});
