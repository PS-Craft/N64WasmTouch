/*
 * N64 Wasm Touch - on-screen touch controls
 *
 * Delta-style translucent overlay controller for the N64 emulator:
 *   - analog stick (fixed or floating), 8-way D-pad
 *   - A / B, C-buttons (diamond), L / R / Z, Start
 *   - true multi-touch (Pointer Events), finger sliding between buttons
 *   - landscape (overlay on top of the picture) and portrait (below the picture) layouts
 *   - safe-area aware, persistent settings, haptics where the platform allows it
 *
 * The emulator core already understands every N64 button through
 * `neil_send_mobile_controls`, so this file only has to produce a state object.
 * InputController.updateMobileControls() polls `TouchControls.state` every frame.
 *
 * MIT License - see LICENSE
 */
(function (global) {
    'use strict';

    var STORAGE_KEY = 'n64wasm-touch';
    var ASPECT = 4 / 3; // N64 canvas is 640x480

    var DEFAULTS = {
        opacity: 0.6,       // 0.2 - 1
        scale: 1,           // 0.7 - 1.2
        haptics: true,
        floatingStick: false,
        hidden: false       // user choice: hide the on-screen controls
    };

    // every key the emulator understands (order is irrelevant)
    var KEYS = ['up', 'down', 'left', 'right', 'a', 'b', 'start', 'z', 'l', 'r', 'cu', 'cd', 'cl', 'cr'];

    function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }

    // ---- pure helpers (exported for tests) ----------------------------------

    /** Analog stick maths. dx/dy in px relative to the base centre, y grows downwards. */
    function stickVector(dx, dy, travel, dead) {
        if (dead === undefined) dead = 0.1;
        var dist = Math.sqrt(dx * dx + dy * dy);
        if (dist === 0 || travel <= 0) return { x: 0, y: 0, mag: 0 };
        var norm = Math.min(1, dist / travel);
        var mag = norm < dead ? 0 : (norm - dead) / (1 - dead);
        // y is flipped: up is positive (same convention nipplejs used before)
        return { x: (dx / dist) * mag, y: (-dy / dist) * mag, mag: mag };
    }

    /** D-pad: returns {up,down,left,right} for an offset from the pad centre. */
    function dpadDirections(dx, dy, radius) {
        var h = Math.sqrt(dx * dx + dy * dy);
        var out = { up: false, down: false, left: false, right: false };
        if (h < radius * 0.2) return out;
        out.right = dx > 0.4 * h;
        out.left = dx < -0.4 * h;
        out.down = dy > 0.4 * h;
        out.up = dy < -0.4 * h;
        return out;
    }

    /** Distance from point to a button shape (0 when inside). */
    function shapeDistance(shape, px, py) {
        if (shape.r !== undefined) {
            return Math.max(0, Math.sqrt((px - shape.cx) * (px - shape.cx) + (py - shape.cy) * (py - shape.cy)) - shape.r);
        }
        var dx = Math.max(Math.abs(px - shape.cx) - shape.w / 2, 0);
        var dy = Math.max(Math.abs(py - shape.cy) - shape.h / 2, 0);
        return Math.sqrt(dx * dx + dy * dy);
    }

    /** Buttons touched at a point: everything inside, otherwise the nearest within `forgive`. */
    function pickButtons(shapes, px, py, forgive) {
        var inside = [];
        var best = null, bestD = Infinity;
        for (var id in shapes) {
            if (!Object.prototype.hasOwnProperty.call(shapes, id)) continue;
            var d = shapeDistance(shapes[id], px, py);
            if (d === 0) inside.push(id);
            else if (d <= forgive && d < bestD) { best = id; bestD = d; }
        }
        if (inside.length) return inside;
        return best ? [best] : [];
    }

    /**
     * Pure layout. Returns geometry in viewport pixels for a given viewport.
     * Everything (hit-testing and drawing) uses these numbers, so what you see is what you hit.
     */
    function computeLayout(W, H, safe, scale) {
        safe = safe || { top: 0, right: 0, bottom: 0, left: 0 };
        scale = scale || 1;
        var land = W >= H;
        var sx = safe.left, ex = W - safe.right, ty = safe.top, by = H - safe.bottom;
        var g = { landscape: land, u: 0, canvas: {}, shapes: {}, dpad: null, stick: null };
        var u, cw, ch, cTop, cLeft;

        if (land) {
            u = Math.min(clamp(H * 0.078, 30, 80) * scale, (by - ty) / 11.8, (ex - sx) / 14);
            u = Math.max(u, 18);
            cw = Math.min(W, H * ASPECT);
            ch = cw / ASPECT;
            cLeft = (W - cw) / 2;
            cTop = (H - ch) / 2;
            g.u = u;
            g.canvas = { left: cLeft, top: cTop, width: cw, height: ch };

            var lx = sx + 2.6 * u, rx = ex - 2.6 * u;
            var row1 = ty + 1.2 * u;
            g.shapes.l = { cx: sx + 2.5 * u, cy: row1, w: 3.2 * u, h: 1.15 * u };
            g.shapes.z = { cx: sx + 2.5 * u, cy: row1 + 1.6 * u, w: 2.4 * u, h: 1.15 * u };
            g.shapes.r = { cx: ex - 2.5 * u, cy: row1, w: 3.2 * u, h: 1.15 * u };
            g.dpad = { cx: lx, cy: ty + 5.55 * u, R: 1.5 * u };
            g.stick = { cx: lx, cy: by - 2.7 * u, R: 1.75 * u, thumbR: 0.8 * u };
            var cc = { cx: rx, cy: ty + 4.35 * u }, off = 1.15 * u, cr = 0.62 * u;
            g.shapes.cu = { cx: cc.cx, cy: cc.cy - off, r: cr };
            g.shapes.cd = { cx: cc.cx, cy: cc.cy + off, r: cr };
            g.shapes.cl = { cx: cc.cx - off, cy: cc.cy, r: cr };
            g.shapes.cr = { cx: cc.cx + off, cy: cc.cy, r: cr };
            g.shapes.a = { cx: ex - 1.9 * u, cy: by - 2.0 * u, r: 0.95 * u };
            g.shapes.b = { cx: ex - 3.95 * u, cy: by - 2.85 * u, r: 0.8 * u };
            g.shapes.start = { cx: W / 2, cy: by - 0.95 * u, w: 2.4 * u, h: 0.95 * u };
            g.shapes.menu = { cx: W / 2, cy: ty + 0.75 * u, w: 1.7 * u, h: 0.95 * u };
            // floating stick may start anywhere in the lower-left quadrant
            g.stickZone = { x0: sx, x1: Math.max(sx + 4 * u, W * 0.42), y0: ty + 7.2 * u, y1: by + 1 };
        } else {
            cw = W;
            ch = cw / ASPECT;
            cLeft = 0;
            cTop = ty;
            var areaTop = cTop + ch;
            var areaH = Math.max(1, by - areaTop);
            u = Math.min(W / 11.2, areaH / 8.9) * Math.min(scale, 1);
            u = Math.max(u, 18);
            g.u = u;
            g.canvas = { left: cLeft, top: cTop, width: cw, height: ch };

            var y0 = areaTop + Math.max(0, (areaH - 8.9 * u)) * 0.35;
            var plx = sx + 2.65 * u, prx = ex - 2.65 * u;
            g.shapes.l = { cx: sx + 2.4 * u, cy: y0 + 0.75 * u, w: 3.6 * u, h: 1.15 * u };
            g.shapes.r = { cx: ex - 2.4 * u, cy: y0 + 0.75 * u, w: 3.6 * u, h: 1.15 * u };
            g.shapes.z = { cx: W / 2, cy: y0 + 0.75 * u, w: 2.4 * u, h: 1.15 * u };
            g.dpad = { cx: plx, cy: y0 + 3.4 * u, R: 1.5 * u };
            var ccx = prx, ccy = y0 + 3.4 * u, off2 = 1.15 * u, cr2 = 0.62 * u;
            g.shapes.cu = { cx: ccx, cy: ccy - off2, r: cr2 };
            g.shapes.cd = { cx: ccx, cy: ccy + off2, r: cr2 };
            g.shapes.cl = { cx: ccx - off2, cy: ccy, r: cr2 };
            g.shapes.cr = { cx: ccx + off2, cy: ccy, r: cr2 };
            g.stick = { cx: plx, cy: y0 + 6.95 * u, R: 1.75 * u, thumbR: 0.8 * u };
            g.shapes.a = { cx: prx + 0.8 * u, cy: y0 + 7.0 * u, r: 0.95 * u };
            g.shapes.b = { cx: prx - 1.25 * u, cy: y0 + 6.1 * u, r: 0.8 * u };
            g.shapes.start = { cx: W / 2, cy: y0 + 7.6 * u, w: 2.4 * u, h: 0.95 * u };
            g.shapes.menu = { cx: W / 2, cy: ty + 0.75 * u, w: 1.7 * u, h: 0.95 * u };
            g.stickZone = { x0: sx, x1: Math.max(sx + 4 * u, W * 0.42), y0: y0 + 4.9 * u, y1: by + 1 };
        }
        return g;
    }

    // ---- controller ---------------------------------------------------------

    function TouchControls(opts) {
        opts = opts || {};
        this.onMenu = opts.onMenu || function () { };
        this.onFirstTouch = opts.onFirstTouch || null;
        this.settings = {};
        for (var k in DEFAULTS) this.settings[k] = DEFAULTS[k];
        this._loadSettings();

        this.state = { vx: 0, vy: 0, mask: 0 }; // mask: number of pressed buttons (0 = idle, lets the per-frame poll return early)
        KEYS.forEach(function (key) { this.state[key] = false; }, this);

        this.holders = {};            // key -> Set(pointerId)
        KEYS.forEach(function (key) { this.holders[key] = new Set(); }, this);
        this.pointers = new Map();    // pointerId -> {kind, keys:Set, ...}
        this.stickPointer = null;
        this.gamepadActive = false;
        this.menuOpen = false;
        this.mounted = false;
        this.els = {};
        this.geo = null;
        this._raf = 0;
    }

    TouchControls.prototype._loadSettings = function () {
        try {
            var raw = global.localStorage.getItem(STORAGE_KEY);
            if (!raw) return;
            var parsed = JSON.parse(raw);
            if (typeof parsed.opacity === 'number') this.settings.opacity = clamp(parsed.opacity, 0.2, 1);
            if (typeof parsed.scale === 'number') this.settings.scale = clamp(parsed.scale, 0.7, 1.2);
            if (typeof parsed.haptics === 'boolean') this.settings.haptics = parsed.haptics;
            if (typeof parsed.floatingStick === 'boolean') this.settings.floatingStick = parsed.floatingStick;
            if (typeof parsed.hidden === 'boolean') this.settings.hidden = parsed.hidden;
        } catch (e) { /* storage unavailable or corrupt - use defaults */ }
    };

    TouchControls.prototype._saveSettings = function () {
        try { global.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.settings)); } catch (e) { }
    };

    TouchControls.prototype.setSetting = function (name, value) {
        if (!(name in DEFAULTS)) return;
        if (name === 'opacity') value = clamp(Number(value), 0.2, 1);
        if (name === 'scale') value = clamp(Number(value), 0.7, 1.2);
        if (typeof DEFAULTS[name] === 'boolean') value = !!value;
        this.settings[name] = value;
        this._saveSettings();
        this.releaseAll();
        this._applySettings();
        this.layout();
    };

    // ---- DOM ----------------------------------------------------------------

    function el(tag, cls, parent) {
        var e = document.createElement(tag);
        if (cls) e.className = cls;
        if (parent) parent.appendChild(e);
        return e;
    }

    /**
     * @param {HTMLElement} layer   full-viewport container that receives the pointer events
     * @param {HTMLElement} canvasBox element that hosts the emulator canvas (positioned by layout)
     */
    TouchControls.prototype.mount = function (layer, canvasBox) {
        if (this.mounted) return;
        this.layer = layer;
        this.canvasBox = canvasBox;
        layer.classList.add('tc-layer');
        layer.innerHTML = '';

        var self = this;
        var els = this.els;

        // buttons
        var defs = [
            ['a', 'tc-btn tc-round tc-a', 'A'],
            ['b', 'tc-btn tc-round tc-b', 'B'],
            ['cu', 'tc-btn tc-round tc-c', '▲'],
            ['cd', 'tc-btn tc-round tc-c', '▼'],
            ['cl', 'tc-btn tc-round tc-c', '◀'],
            ['cr', 'tc-btn tc-round tc-c', '▶'],
            ['l', 'tc-btn tc-pill tc-shoulder', 'L'],
            ['r', 'tc-btn tc-pill tc-shoulder', 'R'],
            ['z', 'tc-btn tc-pill tc-shoulder', 'Z'],
            ['start', 'tc-btn tc-pill tc-start', 'Start'],
            ['menu', 'tc-btn tc-pill tc-menu', 'Menu']
        ];
        defs.forEach(function (d) {
            var b = el('div', d[1], layer);
            b.textContent = d[2];
            b.setAttribute('data-key', d[0]);
            els[d[0]] = b;
        });

        // D-pad (four arms + hub)
        var dp = el('div', 'tc-dpad', layer);
        els.dpad = dp;
        ['up', 'down', 'left', 'right'].forEach(function (dir) {
            els[dir] = el('div', 'tc-arm tc-arm-' + dir, dp);
        });
        el('div', 'tc-hub', dp);

        // analog stick
        var sb = el('div', 'tc-stick-base', layer);
        els.stickBase = sb;
        els.stickThumb = el('div', 'tc-stick-thumb', sb);

        // haptics helper for iOS 17.4+ (a "switch" checkbox produces a tick when toggled by a gesture)
        try {
            var lab = el('label', 'tc-haptic', layer);
            var inp = el('input', null, lab);
            inp.type = 'checkbox';
            inp.setAttribute('switch', '');
            this._hapticLabel = lab;
        } catch (e) { }

        // events
        var opt = { passive: false };
        layer.addEventListener('pointerdown', function (e) { self._onDown(e); }, opt);
        layer.addEventListener('pointermove', function (e) { self._onMove(e); }, opt);
        layer.addEventListener('pointerup', function (e) { self._onUp(e); }, opt);
        layer.addEventListener('pointercancel', function (e) { self._onUp(e); }, opt);
        layer.addEventListener('lostpointercapture', function (e) { self._onUp(e); }, opt);
        layer.addEventListener('contextmenu', function (e) { e.preventDefault(); });

        var relayout = function () {
            if (self._raf) return;
            self._raf = global.requestAnimationFrame(function () { self._raf = 0; self.layout(); });
        };
        global.addEventListener('resize', relayout);
        global.addEventListener('orientationchange', function () { relayout(); setTimeout(relayout, 250); });
        if (global.visualViewport) global.visualViewport.addEventListener('resize', relayout);
        document.addEventListener('visibilitychange', function () { if (document.hidden) self.releaseAll(); });
        global.addEventListener('blur', function () { self.releaseAll(); });

        // hide the overlay while a physical gamepad drives the game (emulator ignores touch then)
        global.addEventListener('gamepadconnected', function () { self.gamepadActive = true; self._applySettings(); });
        global.addEventListener('gamepaddisconnected', function () {
            var any = false;
            try { var pads = navigator.getGamepads ? navigator.getGamepads() : []; for (var i = 0; i < pads.length; i++) if (pads[i]) any = true; } catch (e) { }
            self.gamepadActive = any;
            self._applySettings();
        });

        this.mounted = true;
        this._applySettings();
        this.layout();
    };

    TouchControls.prototype._applySettings = function () {
        if (!this.mounted) return;
        var s = this.settings;
        this.layer.style.setProperty('--tc-o', String(s.opacity));
        this.layer.classList.toggle('tc-hidden', s.hidden || this.gamepadActive);
    };

    TouchControls.prototype._readSafeArea = function () {
        if (!this._probe) {
            var p = el('div', 'tc-safe-probe', document.body);
            this._probe = p;
        }
        var cs = global.getComputedStyle(this._probe);
        return {
            top: parseFloat(cs.paddingTop) || 0,
            right: parseFloat(cs.paddingRight) || 0,
            bottom: parseFloat(cs.paddingBottom) || 0,
            left: parseFloat(cs.paddingLeft) || 0
        };
    };

    function place(e, cx, cy, w, h) {
        var s = e.style;
        s.width = w + 'px';
        s.height = h + 'px';
        s.left = (cx - w / 2) + 'px';
        s.top = (cy - h / 2) + 'px';
    }

    TouchControls.prototype.layout = function () {
        if (!this.mounted) return;
        var W = global.innerWidth, H = global.innerHeight;
        if (this.pointers.size && (this._lw !== W || this._lh !== H)) this.releaseAll(); // geometry changed under a finger
        this._lw = W; this._lh = H;
        var g = computeLayout(W, H, this._readSafeArea(), this.settings.scale);
        this.geo = g;
        var els = this.els, u = g.u;

        // canvas
        var cb = this.canvasBox;
        if (cb) {
            cb.style.left = g.canvas.left + 'px';
            cb.style.top = g.canvas.top + 'px';
            cb.style.width = g.canvas.width + 'px';
            cb.style.height = g.canvas.height + 'px';
        }
        this.layer.classList.toggle('tc-landscape', g.landscape);
        this.layer.classList.toggle('tc-portrait', !g.landscape);
        this.layer.style.setProperty('--tc-u', u + 'px');

        for (var id in g.shapes) {
            var sh = g.shapes[id], e = els[id];
            if (!e) continue;
            if (sh.r !== undefined) place(e, sh.cx, sh.cy, sh.r * 2, sh.r * 2);
            else place(e, sh.cx, sh.cy, sh.w, sh.h);
            e.style.fontSize = (sh.r !== undefined ? sh.r * 0.95 : sh.h * 0.5) + 'px';
        }
        els.start.style.fontSize = (g.shapes.start.h * 0.36) + 'px';
        els.menu.style.fontSize = (g.shapes.menu.h * 0.55) + 'px';
        ['cu', 'cd', 'cl', 'cr'].forEach(function (k) { els[k].style.fontSize = (g.shapes[k].r * 0.7) + 'px'; });

        // d-pad
        var d = g.dpad, R = d.R, arm = R * 0.66;
        place(els.dpad, d.cx, d.cy, R * 2, R * 2);
        var lenArm = R * 0.98;
        function arm_(e, x, y, w, h) { var s = e.style; s.left = x + 'px'; s.top = y + 'px'; s.width = w + 'px'; s.height = h + 'px'; }
        arm_(els.up, R - arm / 2, 0, arm, lenArm);
        arm_(els.down, R - arm / 2, R * 2 - lenArm, arm, lenArm);
        arm_(els.left, 0, R - arm / 2, lenArm, arm);
        arm_(els.right, R * 2 - lenArm, R - arm / 2, lenArm, arm);

        // stick
        this._placeStick(g.stick.cx, g.stick.cy);
        var tr = g.stick.thumbR;
        els.stickThumb.style.width = els.stickThumb.style.height = (tr * 2) + 'px';
        els.stickThumb.style.left = (g.stick.R - tr) + 'px';
        els.stickThumb.style.top = (g.stick.R - tr) + 'px';
        this._positionThumb(0, 0);
    };

    TouchControls.prototype._placeStick = function (cx, cy) {
        var st = this.geo.stick;
        place(this.els.stickBase, cx, cy, st.R * 2, st.R * 2);
        this.stickCenter = { x: cx, y: cy };
    };

    TouchControls.prototype._positionThumb = function (dx, dy) {
        var st = this.geo.stick, t = this.els.stickThumb;
        // transform only: no layout/style recalculation on every pointermove
        t.style.transform = 'translate3d(' + dx.toFixed(1) + 'px,' + dy.toFixed(1) + 'px,0)';
    };

    // ---- input --------------------------------------------------------------

    TouchControls.prototype._onDown = function (e) {
        if (this.menuOpen || !this.geo) return;
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        e.preventDefault();
        if (this.onFirstTouch) { try { this.onFirstTouch(); } catch (err) { } }
        if (this.pointers.has(e.pointerId)) return;
        var hidden = this.layer.classList.contains('tc-hidden');
        var x = e.clientX, y = e.clientY, g = this.geo;
        var p = { kind: 'none', keys: new Set() };
        this.pointers.set(e.pointerId, p);
        try { this.layer.setPointerCapture(e.pointerId); } catch (err) { }

        if (hidden) {
            // only the menu button stays active while the controls are hidden
            var onlyMenu = shapeDistance(g.shapes.menu, x, y) <= g.u * 0.35;
            if (onlyMenu) this._fireMenu();
            return;
        }

        var st0 = g.stick;
        if (this.stickPointer === null && Math.hypot(x - st0.cx, y - st0.cy) <= st0.R * 1.1) {
            p.kind = 'stick';
            this.stickPointer = e.pointerId;
            this._haptic();
            this._updateStick(x, y);
            return;
        }
        var hit = pickButtons(g.shapes, x, y, g.u * 0.3);
        if (hit.length) {
            p.kind = 'btn';
            this._assign(e.pointerId, hit);
            return;
        }
        var dp = g.dpad;
        if (Math.hypot(x - dp.cx, y - dp.cy) <= dp.R * 1.2) {
            p.kind = 'dpad';
            this._updateDpad(e.pointerId, p, x, y);
            return;
        }
        if (this.stickPointer === null) {
            var st = g.stick;
            var inFixed = Math.hypot(x - st.cx, y - st.cy) <= st.R * 1.45;
            var z = g.stickZone;
            var inFloat = this.settings.floatingStick && x >= z.x0 && x <= z.x1 && y >= z.y0 && y <= z.y1;
            if (inFixed || inFloat) {
                p.kind = 'stick';
                this.stickPointer = e.pointerId;
                if (inFloat && !inFixed) {
                    var m = st.R * 0.9;
                    this._placeStick(clamp(x, m, global.innerWidth - m), clamp(y, m, global.innerHeight - m));
                }
                this._haptic();
                this._updateStick(x, y);
            }
        }
    };

    TouchControls.prototype._onMove = function (e) {
        var p = this.pointers.get(e.pointerId);
        if (!p || this.menuOpen) return;
        e.preventDefault();
        var x = e.clientX, y = e.clientY, g = this.geo;
        if (p.kind === 'stick') this._updateStick(x, y);
        else if (p.kind === 'dpad') this._updateDpad(e.pointerId, p, x, y);
        else if (p.kind === 'btn' || p.kind === 'none') {
            if (this.layer.classList.contains('tc-hidden')) return;
            var hit = pickButtons(g.shapes, x, y, g.u * 0.3).filter(function (k) { return k !== 'menu'; });
            // a finger that slides off every button releases them; sliding onto one presses it
            p.kind = hit.length ? 'btn' : 'none';
            this._assign(e.pointerId, hit);
        }
    };

    TouchControls.prototype._onUp = function (e) {
        if (!this.pointers.has(e.pointerId)) return;
        e.preventDefault && e.preventDefault();
        this._release(e.pointerId);
    };

    TouchControls.prototype._release = function (pid) {
        var p = this.pointers.get(pid);
        if (!p) return;
        this._assign(pid, []);
        if (p.kind === 'stick') this._endStick();
        this.pointers.delete(pid);
        try { this.layer.releasePointerCapture(pid); } catch (err) { }
    };

    TouchControls.prototype.releaseAll = function () {
        var ids = [];
        this.pointers.forEach(function (_, id) { ids.push(id); });
        for (var i = 0; i < ids.length; i++) this._release(ids[i]);
        // belt and braces: guarantee nothing stays stuck
        this.state.mask = 0;
        for (var k = 0; k < KEYS.length; k++) {
            this.holders[KEYS[k]].clear();
            this.state[KEYS[k]] = false;
            if (this.els[KEYS[k]]) this.els[KEYS[k]].classList.remove('on');
        }
        this.state.vx = 0; this.state.vy = 0;
        this.stickPointer = null;
        if (this.mounted && this.geo) { this._placeStick(this.geo.stick.cx, this.geo.stick.cy); this._positionThumb(0, 0); this.els.stickBase.classList.remove('on'); }
    };

    TouchControls.prototype._assign = function (pid, ids) {
        var p = this.pointers.get(pid);
        if (!p) return;
        var next = new Set();
        for (var i = 0; i < ids.length; i++) next.add(ids[i]);
        var pressedNew = false, self = this;

        p.keys.forEach(function (k) {
            if (next.has(k)) return;
            if (k === 'menu') return;
            self.holders[k].delete(pid);
            self._refresh(k);
        });
        next.forEach(function (k) {
            if (p.keys.has(k)) return;
            if (k === 'menu') { self._fireMenu(); return; }
            if (!self.pointers.has(pid)) return; // menu opened and released everything
            self.holders[k].add(pid);
            self._refresh(k);
            pressedNew = true;
        });
        p.keys = next;
        if (pressedNew) this._haptic();
    };

    TouchControls.prototype._refresh = function (k) {
        var on = this.holders[k].size > 0;
        if (on !== this.state[k]) this.state.mask += on ? 1 : -1;
        this.state[k] = on;
        var e = this.els[k];
        if (e) e.classList.toggle('on', on);
        if (k === 'up' || k === 'down' || k === 'left' || k === 'right') {
            var s = this.state;
            this.els.dpad.classList.toggle('on', s.up || s.down || s.left || s.right);
        }
    };

    TouchControls.prototype._updateDpad = function (pid, p, x, y) {
        var dp = this.geo.dpad;
        var dir = dpadDirections(x - dp.cx, y - dp.cy, dp.R);
        var ids = [];
        if (dir.up) ids.push('up');
        if (dir.down) ids.push('down');
        if (dir.left) ids.push('left');
        if (dir.right) ids.push('right');
        this._assign(pid, ids);
    };

    TouchControls.prototype._updateStick = function (x, y) {
        var st = this.geo.stick, c = this.stickCenter;
        var travel = st.R * 0.85;
        var dx = x - c.x, dy = y - c.y;
        var dist = Math.sqrt(dx * dx + dy * dy);
        var vec = stickVector(dx, dy, travel, 0.1);
        this.state.vx = vec.x;
        this.state.vy = vec.y;
        if (dist > travel) { dx = dx / dist * travel; dy = dy / dist * travel; }
        this._positionThumb(dx, dy);
        this.els.stickBase.classList.add('on');
    };

    TouchControls.prototype._endStick = function () {
        this.stickPointer = null;
        this.state.vx = 0;
        this.state.vy = 0;
        this._placeStick(this.geo.stick.cx, this.geo.stick.cy);
        this._positionThumb(0, 0);
        this.els.stickBase.classList.remove('on');
    };

    TouchControls.prototype._fireMenu = function () {
        this.releaseAll();
        this.menuOpen = true;
        this._haptic();
        try { this.onMenu(); } catch (e) { console.error(e); this.menuOpen = false; }
    };

    /** Call when the in-game menu panel closes. */
    TouchControls.prototype.menuClosed = function () {
        this.menuOpen = false;
        this.releaseAll();
        this.layout();
    };

    TouchControls.prototype._haptic = function () {
        if (!this.settings.haptics) return;
        try {
            if (navigator.vibrate && navigator.vibrate(6)) return;
        } catch (e) { }
        try { if (this._hapticLabel) this._hapticLabel.click(); } catch (e) { }
    };

    // ---- exports ------------------------------------------------------------

    TouchControls.KEYS = KEYS;
    TouchControls.DEFAULTS = DEFAULTS;
    TouchControls.computeLayout = computeLayout;
    TouchControls.stickVector = stickVector;
    TouchControls.dpadDirections = dpadDirections;
    TouchControls.pickButtons = pickButtons;
    TouchControls.shapeDistance = shapeDistance;

    global.TouchControls = TouchControls;
    if (typeof module !== 'undefined' && module.exports) module.exports = TouchControls;
})(typeof window !== 'undefined' ? window : globalThis);
