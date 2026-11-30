'use strict';
/*
 * Real multi-touch tests of TouchControls on tests/harness.html (CDP Input.dispatchTouchEvent).
 * Run everything:  NODE_PATH=$(npm root -g) node --test "tests/*.nodetest.js"
 * Run this file:   NODE_PATH=$(npm root -g) node --test tests/state.nodetest.js
 * Needs Chromium from the preinstalled Playwright (never runs "playwright install").
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const L = require('./lib');

const LAND = { width: 1194, height: 834 };
const PORT = { width: 834, height: 1194 };
let srv, browser;

test.before(async () => {
    srv = await L.serveRoot();
    browser = await L.loadPlaywright().chromium.launch();
});
test.after(async () => { await browser.close(); await srv.close(); });

/** open the harness in a fresh touch context */
async function open(viewport = LAND, opts = {}) {
    const ctx = await L.newTouchContext(browser, Object.assign({ viewport }, opts));
    const t = await L.touchPage(ctx);
    t.ctx = ctx;
    t.errors = [];
    t.page.on('pageerror', (e) => t.errors.push(e.message));
    await t.page.goto(srv.url + '/tests/harness.html');
    await t.page.waitForFunction(() => window.tc && window.tc.geo);
    t.geo = () => t.page.evaluate(() => JSON.parse(JSON.stringify(window.tc.geo)));
    t.state = () => t.page.evaluate(() => Object.assign({}, window.tc.state));
    t.pressed = async () => { const s = await t.state(); return Object.keys(s).filter((k) => s[k] === true).sort(); };
    t.holders = () => t.page.evaluate(() => Object.keys(tc.holders).filter((k) => tc.holders[k].size));
    t.npointers = () => t.page.evaluate(() => tc.pointers.size);
    t.close = async () => { assert.deepEqual(t.errors, [], 'page errors'); await ctx.close(); };
    t.g = await t.geo();
    return t;
}
const ctr = (s) => [s.cx, s.cy];
// every case must end with nothing held
async function assertClean(t) {
    assert.deepEqual(await t.pressed(), [], 'stuck keys');
    assert.deepEqual(await t.holders(), [], 'stuck holders');
    assert.equal(await t.npointers(), 0, 'stuck pointers');
    const s = await t.state(); assert.ok(s.vx === 0 && s.vy === 0, 'stick not reset'); // -0 === 0
}

test('tap A sets state.a and clears it again', async () => {
    const t = await open();
    const [x, y] = ctr(t.g.shapes.a);
    await t.fingers.down(1, x, y);
    assert.deepEqual(await t.pressed(), ['a']);
    assert.equal(await t.page.evaluate(() => tc.els.a.classList.contains('on')), true, 'visual feedback');
    await t.fingers.up(1);
    assert.equal(await t.page.evaluate(() => tc.els.a.classList.contains('on')), false);
    await assertClean(t);
    await t.close();
});

test('every face/shoulder/C/start button maps to its own key', async () => {
    const t = await open();
    for (const k of ['a', 'b', 'cu', 'cd', 'cl', 'cr', 'l', 'r', 'z', 'start']) {
        await t.fingers.down(1, ...ctr(t.g.shapes[k]));
        assert.deepEqual(await t.pressed(), [k], k);
        await t.fingers.up(1);
        await assertClean(t);
    }
    await t.close();
});

test('three simultaneous fingers: A + B + C-up', async () => {
    const t = await open();
    await t.fingers.down(1, ...ctr(t.g.shapes.a));
    await t.fingers.down(2, ...ctr(t.g.shapes.b));
    await t.fingers.down(3, ...ctr(t.g.shapes.cu));
    assert.deepEqual(await t.pressed(), ['a', 'b', 'cu']);
    await t.fingers.up(2);
    assert.deepEqual(await t.pressed(), ['a', 'cu']);
    await t.fingers.up(1); await t.fingers.up(3);
    await assertClean(t);
    await t.close();
});

test('five fingers: stick + d-pad + A + L + R at once', async () => {
    const t = await open();
    const st = t.g.stick, dp = t.g.dpad;
    await t.fingers.down(1, st.cx, st.cy);
    await t.fingers.move(1, st.cx, st.cy - st.R);
    await t.fingers.down(2, dp.cx + dp.R * 0.8, dp.cy);
    await t.fingers.down(3, ...ctr(t.g.shapes.a));
    await t.fingers.down(4, ...ctr(t.g.shapes.l));
    await t.fingers.down(5, ...ctr(t.g.shapes.r));
    assert.deepEqual(await t.pressed(), ['a', 'l', 'r', 'right']);
    assert.ok((await t.state()).vy > 0.9);
    await t.fingers.upAll();
    await assertClean(t);
    await t.close();
});

test('sliding a finger from A to B releases A and presses B, then off-button releases B', async () => {
    const t = await open();
    const A = t.g.shapes.a, B = t.g.shapes.b;
    await t.fingers.down(1, ...ctr(A));
    assert.deepEqual(await t.pressed(), ['a']);
    const steps = 6;
    for (let i = 1; i <= steps; i++) await t.fingers.move(1, A.cx + (B.cx - A.cx) * i / steps, A.cy + (B.cy - A.cy) * i / steps);
    assert.deepEqual(await t.pressed(), ['b']);
    await t.fingers.move(1, t.g.canvas.left + t.g.canvas.width / 2, t.g.canvas.top + t.g.canvas.height / 2);
    assert.deepEqual(await t.pressed(), [], 'sliding off every button releases');
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('two fingers on the same button: releasing one keeps it pressed', async () => {
    const t = await open();
    const A = t.g.shapes.a;
    await t.fingers.down(1, A.cx - A.r * 0.3, A.cy);
    await t.fingers.down(2, A.cx + A.r * 0.3, A.cy);
    assert.equal(await t.page.evaluate(() => tc.holders.a.size), 2);
    await t.fingers.up(1);
    assert.deepEqual(await t.pressed(), ['a']);
    await t.fingers.up(2);
    await assertClean(t);
    await t.close();
});

test('forgiving hit area: just outside a button still presses it', async () => {
    const t = await open();
    const A = t.g.shapes.a;
    await t.fingers.down(1, A.cx, A.cy - A.r - t.g.u * 0.15);
    assert.deepEqual(await t.pressed(), ['a']);
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('d-pad: all 8 directions and a slide around the pad', async () => {
    const t = await open();
    const dp = t.g.dpad, r = dp.R * 0.85;
    const dirs = {
        right: [1, 0, ['right']], left: [-1, 0, ['left']], up: [0, -1, ['up']], down: [0, 1, ['down']],
        ur: [1, -1, ['right', 'up']], ul: [-1, -1, ['left', 'up']], dr: [1, 1, ['down', 'right']], dl: [-1, 1, ['down', 'left']]
    };
    for (const [name, [ux, uy, want]] of Object.entries(dirs)) {
        const n = Math.hypot(ux, uy);
        await t.fingers.down(1, dp.cx + ux / n * r, dp.cy + uy / n * r);
        assert.deepEqual(await t.pressed(), want.slice().sort(), name);
        await t.fingers.up(1);
        await assertClean(t);
    }
    // slide: right -> up-right -> up
    await t.fingers.down(1, dp.cx + r, dp.cy);
    await t.fingers.move(1, dp.cx + r * 0.7, dp.cy - r * 0.7);
    assert.deepEqual(await t.pressed(), ['right', 'up']);
    await t.fingers.move(1, dp.cx, dp.cy - r);
    assert.deepEqual(await t.pressed(), ['up']);
    await t.fingers.move(1, dp.cx, dp.cy); // centre: dead area
    assert.deepEqual(await t.pressed(), []);
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('analog stick: full deflection stays within the unit circle, up is +y, release resets', async () => {
    const t = await open();
    const st = t.g.stick, far = st.R * 3;
    await t.fingers.down(1, st.cx, st.cy);
    let s = await t.state(); assert.ok(s.vx === 0 && s.vy === 0);
    for (let a = 0; a < 360; a += 30) {
        const r = a * Math.PI / 180;
        // keep the finger inside the viewport
        const d = Math.min(far, st.cx - 5, st.cy - 5, t.g.canvas.width - st.cx);
        await t.fingers.move(1, st.cx + Math.cos(r) * d, st.cy + Math.sin(r) * d);
        s = await t.state();
        assert.ok(Math.hypot(s.vx, s.vy) <= 1 + 1e-9, `|v|=${Math.hypot(s.vx, s.vy)} at ${a}`);
        assert.ok(Math.hypot(s.vx, s.vy) > 0.99, 'full deflection reaches 1');
    }
    await t.fingers.move(1, st.cx, st.cy - far * 0.6);
    s = await t.state(); assert.ok(s.vy > 0.99 && Math.abs(s.vx) < 1e-6, 'up => vy>0');
    await t.fingers.move(1, st.cx, st.cy + st.R * 0.6);
    s = await t.state(); assert.ok(s.vy < 0, 'down => vy<0');
    await t.fingers.move(1, st.cx + st.R * 0.6, st.cy);
    s = await t.state(); assert.ok(s.vx > 0, 'right => vx>0');
    await t.fingers.move(1, st.cx + 2, st.cy); // inside the deadzone
    s = await t.state(); assert.ok(s.vx === 0, 'deadzone => 0'); // (-0 is fine)
    // thumb follows the finger but is clamped to the base
    await t.fingers.move(1, st.cx, st.cy - far * 0.6);
    const th = await t.page.evaluate(() => { const b = tc.els.stickBase.getBoundingClientRect(), m = tc.els.stickThumb.getBoundingClientRect(); return { dy: (m.top + m.height / 2) - (b.top + b.height / 2), R: b.height / 2 }; });
    assert.ok(th.dy < 0 && Math.abs(th.dy) <= th.R, 'thumb moved up and stays in the base');
    await t.fingers.up(1);
    await assertClean(t);
    await L.sleep(400); // thumb has a return transition
    const th2 = await t.page.evaluate(() => { const b = tc.els.stickBase.getBoundingClientRect(), m = tc.els.stickThumb.getBoundingClientRect(); return Math.hypot((m.left + m.width / 2) - (b.left + b.width / 2), (m.top + m.height / 2) - (b.top + b.height / 2)); });
    assert.ok(th2 < 3, 'thumb re-centred (within the 2px border offset, see report)');
    await t.close();
});

test('only one finger may own the stick', async () => {
    const t = await open();
    const st = t.g.stick;
    await t.fingers.down(1, st.cx, st.cy);
    await t.fingers.move(1, st.cx, st.cy - st.R);
    await t.fingers.down(2, st.cx + st.R * 0.5, st.cy + st.R * 0.5); // second finger on the stick: ignored
    const s = await t.state();
    assert.ok(s.vy > 0.9, 'first finger still drives the stick');
    await t.fingers.up(2);
    assert.ok((await t.state()).vy > 0.9, 'ignored finger leaving does not reset the stick');
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('floating stick: base appears under the finger and returns afterwards', async () => {
    const t = await open();
    await t.page.evaluate(() => tc.setSetting('floatingStick', true));
    t.g = await t.geo();
    const g = t.g, z = g.stickZone, st = g.stick, dp = g.dpad;
    // pick a point inside the zone that is neither on the fixed stick, d-pad nor a button
    let pt = null;
    for (let fx = 0.95; fx > 0.1 && !pt; fx -= 0.05) for (let fy = 0.1; fy < 0.95 && !pt; fy += 0.05) {
        const x = z.x0 + (z.x1 - z.x0) * fx, y = z.y0 + (z.y1 - z.y0) * fy;
        if (Math.hypot(x - st.cx, y - st.cy) > st.R * 1.6 && Math.hypot(x - dp.cx, y - dp.cy) > dp.R * 1.4 && x > st.R && y < 834 - st.R) {
            const near = await t.page.evaluate(([x, y]) => TouchControls.pickButtons(tc.geo.shapes, x, y, tc.geo.u * 0.3).length, [x, y]);
            if (!near) pt = [x, y];
        }
    }
    assert.ok(pt, 'found a floating start point');
    await t.fingers.down(1, pt[0], pt[1]);
    const c = await t.page.evaluate(() => tc.stickCenter);
    assert.ok(Math.abs(c.x - pt[0]) < 1 && Math.abs(c.y - pt[1]) < 1, `base placed at touch (${c.x},${c.y}) vs ${pt}`);
    await t.fingers.move(1, pt[0], pt[1] - st.R);
    assert.ok((await t.state()).vy > 0.9, 'floating stick up => vy>0');
    await t.fingers.up(1);
    await assertClean(t);
    const c2 = await t.page.evaluate(() => tc.stickCenter);
    assert.ok(Math.abs(c2.x - st.cx) < 1 && Math.abs(c2.y - st.cy) < 1, 'base back at home');
    // without the setting the same point does nothing
    await t.page.evaluate(() => tc.setSetting('floatingStick', false));
    await t.fingers.down(1, pt[0], pt[1]); await t.fingers.move(1, pt[0], pt[1] - st.R);
    assert.equal((await t.state()).vy, 0);
    await t.fingers.up(1);
    await t.close();
});

test('pointercancel (touchCancel) releases everything', async () => {
    const t = await open();
    const st = t.g.stick;
    await t.fingers.down(1, ...ctr(t.g.shapes.a));
    await t.fingers.down(2, st.cx, st.cy);
    await t.fingers.move(2, st.cx, st.cy - st.R);
    assert.deepEqual(await t.pressed(), ['a']);
    await t.fingers.cancel();
    await L.sleep(50);
    await assertClean(t);
    await t.close();
});

test('document hidden (visibilitychange) releases everything', async () => {
    const t = await open();
    await t.fingers.down(1, ...ctr(t.g.shapes.a));
    await t.fingers.down(2, ...ctr(t.g.shapes.cl));
    assert.deepEqual(await t.pressed(), ['a', 'cl']);
    await t.page.evaluate(() => {
        Object.defineProperty(document, 'hidden', { configurable: true, get: () => true });
        document.dispatchEvent(new Event('visibilitychange'));
    });
    await assertClean(t);
    await t.page.evaluate(() => { delete document.hidden; });
    await t.fingers.upAll(); // late touchend must not throw or re-trigger
    await assertClean(t);
    await t.close();
});

test('window blur releases everything', async () => {
    const t = await open();
    const dp = t.g.dpad;
    await t.fingers.down(1, dp.cx, dp.cy - dp.R * 0.8);
    await t.fingers.down(2, ...ctr(t.g.shapes.b));
    assert.deepEqual(await t.pressed(), ['b', 'up']);
    await t.page.evaluate(() => window.dispatchEvent(new Event('blur')));
    await assertClean(t);
    await t.fingers.upAll();
    await assertClean(t);
    await t.close();
});

test('menu button: calls onMenu once, releases inputs, blocks input until menuClosed()', async () => {
    const t = await open();
    await t.fingers.down(1, ...ctr(t.g.shapes.a)); // held while the menu is hit
    assert.deepEqual(await t.pressed(), ['a']);
    await t.fingers.down(2, ...ctr(t.g.shapes.menu));
    assert.equal(await t.page.evaluate(() => window.menuCalls), 1);
    assert.equal(await t.page.evaluate(() => tc.menuOpen), true);
    assert.deepEqual(await t.pressed(), [], 'A released when the menu opens');
    await t.fingers.up(2); await t.fingers.up(1);
    // blocked while the menu is open
    await t.fingers.down(1, ...ctr(t.g.shapes.b));
    assert.deepEqual(await t.pressed(), [], 'input blocked while menuOpen');
    await t.fingers.up(1);
    await t.fingers.down(1, ...ctr(t.g.shapes.menu)); await t.fingers.up(1);
    assert.equal(await t.page.evaluate(() => window.menuCalls), 1, 'menu not re-fired while open');
    await t.page.evaluate(() => tc.menuClosed());
    assert.equal(await t.page.evaluate(() => tc.menuOpen), false);
    await t.fingers.down(1, ...ctr(t.g.shapes.b));
    assert.deepEqual(await t.pressed(), ['b'], 'input works after menuClosed()');
    await t.fingers.up(1);
    await t.fingers.down(1, ...ctr(t.g.shapes.menu)); await t.fingers.up(1);
    assert.equal(await t.page.evaluate(() => window.menuCalls), 2, 'menu can be opened again');
    await t.page.evaluate(() => tc.menuClosed());
    await assertClean(t);
    await t.close();
});

test('sliding a held finger across the menu button does NOT open the menu (pointerdown only)', async () => {
    const t = await open();
    const A = t.g.shapes.a, M = t.g.shapes.menu;
    await t.fingers.down(1, ...ctr(A));
    await t.fingers.move(1, ...ctr(M));
    assert.equal(await t.page.evaluate(() => window.menuCalls), 0);
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('settings persist in localStorage and are clamped / validated', async () => {
    const t = await open();
    await t.page.evaluate(() => { tc.setSetting('opacity', 0.4); tc.setSetting('scale', 1.2); tc.setSetting('haptics', false); tc.setSetting('floatingStick', true); tc.setSetting('nonsense', 5); });
    const raw = JSON.parse(await t.page.evaluate(() => localStorage.getItem('n64wasm-touch')));
    assert.deepEqual(raw, { opacity: 0.4, scale: 1.2, haptics: false, floatingStick: true, hidden: false });
    assert.equal(await t.page.evaluate(() => tc.layer.style.getPropertyValue('--tc-o')), '0.4');
    await t.page.evaluate(() => { tc.setSetting('opacity', 9); tc.setSetting('scale', 0); });
    const s = await t.page.evaluate(() => tc.settings);
    assert.equal(s.opacity, 1); assert.equal(s.scale, 0.7);
    await t.page.evaluate(() => { tc.setSetting('opacity', 0.4); tc.setSetting('scale', 1.2); });
    // reload: a brand new controller reads them back
    await t.page.reload();
    await t.page.waitForFunction(() => window.tc && window.tc.geo);
    assert.deepEqual(await t.page.evaluate(() => tc.settings), { opacity: 0.4, scale: 1.2, haptics: false, floatingStick: true, hidden: false });
    // corrupt storage falls back to defaults without throwing
    await t.page.evaluate(() => { localStorage.setItem('n64wasm-touch', '{not json'); });
    const d = await t.page.evaluate(() => new TouchControls().settings);
    assert.deepEqual(d, await t.page.evaluate(() => TouchControls.DEFAULTS));
    // out-of-range stored values are clamped
    await t.page.evaluate(() => { localStorage.setItem('n64wasm-touch', JSON.stringify({ opacity: 50, scale: -3, hidden: 'yes' })); });
    const c = await t.page.evaluate(() => new TouchControls().settings);
    assert.equal(c.opacity, 1); assert.equal(c.scale, 0.7); assert.equal(c.hidden, false);
    await t.close();
});

test('changing a setting while a finger is down releases it (no stuck key)', async () => {
    const t = await open();
    await t.fingers.down(1, ...ctr(t.g.shapes.a));
    await t.page.evaluate(() => tc.setSetting('scale', 1.3));
    await assertClean(t);
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('"hidden" setting hides the controls but keeps the menu button usable', async () => {
    const t = await open();
    await t.page.evaluate(() => tc.setSetting('hidden', true));
    assert.equal(await t.page.evaluate(() => tc.layer.classList.contains('tc-hidden')), true);
    const vis = await t.page.evaluate(() => {
        const o = (e) => { const c = getComputedStyle(e); return c.display !== 'none' && c.visibility !== 'hidden' && parseFloat(c.opacity) > 0.05; };
        return { a: o(tc.els.a), stick: o(tc.els.stickBase), dpad: o(tc.els.dpad), menu: o(tc.els.menu) };
    });
    assert.deepEqual(vis, { a: false, stick: false, dpad: false, menu: true });
    const g = await t.geo();
    await t.fingers.down(1, ...ctr(g.shapes.a));
    assert.deepEqual(await t.pressed(), [], 'A inert while hidden');
    await t.fingers.move(1, ...ctr(g.shapes.b));
    assert.deepEqual(await t.pressed(), []);
    await t.fingers.up(1);
    await t.fingers.down(1, g.stick.cx, g.stick.cy); await t.fingers.move(1, g.stick.cx, g.stick.cy - g.stick.R);
    assert.equal((await t.state()).vy, 0, 'stick inert while hidden');
    await t.fingers.up(1);
    await t.fingers.down(1, ...ctr(g.shapes.menu));
    assert.equal(await t.page.evaluate(() => window.menuCalls), 1, 'menu still works while hidden');
    await t.fingers.up(1);
    await t.page.evaluate(() => { tc.menuClosed(); tc.setSetting('hidden', false); });
    await t.fingers.down(1, ...ctr(g.shapes.a));
    assert.deepEqual(await t.pressed(), ['a'], 'works again when unhidden');
    await t.fingers.up(1);
    await assertClean(t);
    await t.close();
});

test('rotation landscape -> portrait -> landscape while fingers are down: layout follows, nothing sticks', async () => {
    const t = await open(LAND);
    const st = t.g.stick;
    assert.equal(t.g.landscape, true);
    await t.fingers.down(1, ...ctr(t.g.shapes.a));
    await t.fingers.down(2, st.cx, st.cy);
    await t.fingers.move(2, st.cx, st.cy - st.R);
    await t.page.setViewportSize(PORT);
    await t.page.waitForFunction(() => !tc.geo.landscape);
    let g = await t.geo();
    assert.equal(g.landscape, true === false);
    assert.equal(await t.page.evaluate(() => tc.layer.classList.contains('tc-portrait')), true);
    assert.ok(Math.abs(g.canvas.width - PORT.width) < 1, 'canvas spans the portrait width');
    // finger lift events after the rotation must clean up
    await t.fingers.upAll();
    await L.sleep(50);
    await assertClean(t);
    // controls work at their new positions
    await t.fingers.down(1, ...ctr(g.shapes.b));
    assert.deepEqual(await t.pressed(), ['b']);
    await t.page.setViewportSize(LAND);
    await t.page.waitForFunction(() => tc.geo.landscape);
    g = await t.geo();
    assert.equal(await t.page.evaluate(() => tc.layer.classList.contains('tc-landscape')), true);
    await t.fingers.upAll();
    await L.sleep(50);
    await assertClean(t);
    await t.fingers.down(1, ...ctr(g.shapes.a));
    assert.deepEqual(await t.pressed(), ['a']);
    await t.fingers.up(1);
    await assertClean(t);
    // DOM matches the model after the rotation
    const dom = await t.page.evaluate(() => { const r = tc.els.a.getBoundingClientRect(), s = tc.geo.shapes.a; return [r.left + r.width / 2 - s.cx, r.top + r.height / 2 - s.cy]; });
    assert.ok(Math.abs(dom[0]) < 1 && Math.abs(dom[1]) < 1, 'A element sits where the model says');
    await t.close();
});

test('layout follows the safe-area inset (env() probe) and the DOM matches the model', async () => {
    const t = await open(LAND);
    await t.page.addStyleTag({ content: '.tc-safe-probe{padding:24px 47px 20px 47px !important}' });
    await t.page.evaluate(() => tc.layout());
    const g = await t.geo();
    for (const [id, s] of Object.entries(g.shapes)) {
        const w = s.r !== undefined ? s.r * 2 : s.w, h = s.r !== undefined ? s.r * 2 : s.h;
        assert.ok(s.cx - w / 2 >= 47 - 0.5 && s.cx + w / 2 <= LAND.width - 47 + 0.5, id + ' inside side insets');
        assert.ok(s.cy - h / 2 >= 24 - 0.5 && s.cy + h / 2 <= LAND.height - 20 + 0.5, id + ' inside top/bottom insets');
    }
    await t.close();
});
