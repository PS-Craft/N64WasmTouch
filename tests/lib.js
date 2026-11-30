'use strict';
// Shared helpers for the node:test suites in this folder (not a test file itself).
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const { createRequire } = require('node:module');
const { execSync } = require('node:child_process');

const ROOT = path.resolve(__dirname, '..');
const SHOTS = process.env.SHOT_DIR || path.join(require('node:os').tmpdir(), 'n64touch-shots');

function loadPlaywright() {
    try { return require('playwright'); } catch (e) { /* fall through */ }
    const roots = [process.env.NODE_PATH, (() => { try { return execSync('npm root -g').toString().trim(); } catch (e) { return ''; } })()];
    for (const r of roots.filter(Boolean).flatMap((s) => s.split(path.delimiter))) {
        try { return createRequire(path.join(r, 'x.js'))('playwright'); } catch (e) { /* next */ }
    }
    throw new Error('playwright not found (set NODE_PATH=$(npm root -g))');
}

const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.webmanifest': 'application/manifest+json', '.wasm': 'application/wasm', '.zip': 'application/zip' };

/** Tiny static server for the repository root. Returns {url, close}. */
function serveRoot() {
    return new Promise((resolve) => {
        const srv = http.createServer((req, res) => {
            let p = decodeURIComponent(req.url.split('?')[0]);
            if (p.endsWith('/')) p += 'index.html';
            const f = path.join(ROOT, p);
            if (!f.startsWith(ROOT) || !fs.existsSync(f) || fs.statSync(f).isDirectory()) { res.writeHead(404); res.end('nf'); return; }
            res.writeHead(200, { 'content-type': MIME[path.extname(f)] || 'application/octet-stream', 'cache-control': 'no-store' });
            fs.createReadStream(f).pipe(res);
        });
        srv.listen(0, '127.0.0.1', () => resolve({ url: 'http://127.0.0.1:' + srv.address().port, close: () => new Promise((r) => srv.close(r)) }));
    });
}

/** Real multi-touch through CDP Input.dispatchTouchEvent. Fingers are tracked by id. */
class Fingers {
    constructor(cdp) { this.cdp = cdp; this.active = new Map(); }
    // touchmove is frame-aligned in Chromium: wait two animation frames so handlers have run
    async _settle() { await this.cdp.send('Runtime.evaluate', { expression: 'new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r)))', awaitPromise: true }); }
    _pts() { return [...this.active.entries()].map(([id, p]) => ({ x: p.x, y: p.y, id, radiusX: 1, radiusY: 1, force: 1 })); }
    async down(id, x, y) { this.active.set(id, { x, y }); await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: this._pts() }); await this._settle(); }
    async move(id, x, y) { this.active.set(id, { x, y }); await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: this._pts() }); await this._settle(); }
    async up(id) {
        // CDP semantics: touchEnd lists the points that LIFT, not the remaining ones
        const p = this.active.get(id);
        this.active.delete(id);
        await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [{ x: p.x, y: p.y, id }] });
        await this._settle();
    }
    async cancel() { this.active.clear(); await this.cdp.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] }); await this._settle(); }
    async upAll() { for (const id of [...this.active.keys()]) await this.up(id); }
}

async function newTouchContext(browser, opts) {
    const ctx = await browser.newContext(Object.assign({ hasTouch: true, isMobile: true, viewport: { width: 1194, height: 834 }, deviceScaleFactor: 1 }, opts));
    return ctx;
}

async function touchPage(ctx) {
    const page = await ctx.newPage();
    const cdp = await ctx.newCDPSession(page);
    return { page, cdp, fingers: new Fingers(cdp) };
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

module.exports = { ROOT, SHOTS, loadPlaywright, serveRoot, Fingers, newTouchContext, touchPage, sleep };
