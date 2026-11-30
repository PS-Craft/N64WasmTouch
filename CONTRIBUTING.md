# Contributing

Thanks for helping out. This is a fork of [nbarkhina/n64wasm](https://github.com/nbarkhina/n64wasm); the goal is to stay close to upstream and add good touch controls.

## Where to send what

- Touch controls, web UI, docs, CI, tests: here.
- Emulation core (C++ in `code/`, graphics, audio, compatibility): ideally upstream. See [docs/UPSTREAM.md](docs/UPSTREAM.md).

## Setup

```sh
npm install
npx playwright install chromium   # once, downloads the test browser
npm run serve                     # http://localhost:8080 (serves dist/)
npm test                          # runs the browser tests (node:test + Playwright)
```

There is no build step for the web app. Only changes to `code/` need Emscripten 2.0.7 (see the README).

## Guidelines

- Keep the code in plain browser JavaScript (no bundler, no framework).
- Layout and hit-testing logic belongs in the pure helpers of `touch_controls.js` (`computeLayout`, `pickButtons`, ...) so it can be tested without a browser. See [docs/TOUCH_CONTROLS.md](docs/TOUCH_CONTROLS.md).
- Add or update tests for behavior changes. Run `node --check` on edited JS files.
- Keep upstream files as untouched as practical to make merges easy.
- Update `CHANGELOG.md` under "Unreleased".
- Never commit ROMs or other copyrighted game data.
- Write code, comments and docs in English.

## Pull requests

Keep them focused, describe what you tested (device and orientation), and fill in the template. By contributing you agree your work is licensed under the MIT License.
