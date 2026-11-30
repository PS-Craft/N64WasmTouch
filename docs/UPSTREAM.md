# Staying in sync with upstream

This repository is a fork of [nbarkhina/n64wasm](https://github.com/nbarkhina/n64wasm) (MIT). The initial import is a 1:1 copy of upstream at:

```
bfac222f8a27287022844b47000328531834e9c1
```

On top of it we only add touch controls (see [TOUCH_CONTROLS.md](TOUCH_CONTROLS.md)). Files we changed on purpose:

- `dist/index.html`, `dist/script.js`, `dist/input_controller.js` (mobile mode integration)
- new files: `dist/touch_controls.js`, `dist/touch_controls.css`, `tests/`, `docs/`, tooling and `.github/`

Everything else (notably `code/`, `dist/n64wasm.js`, `dist/n64wasm.wasm`, `server/`) should stay identical to upstream.

## Merging upstream changes

```sh
git remote add upstream https://github.com/nbarkhina/n64wasm.git   # once
git fetch upstream
git log --oneline bfac222f8a27287022844b47000328531834e9c1..upstream/master   # what is new
git checkout -b merge-upstream
git merge upstream/master
```

Upstream's default branch may be named `master` or `main`; check with `git branch -r`.

Because the baseline was imported as a separate commit without upstream history, git may not find a common ancestor. If `git merge` complains about unrelated histories, either:

1. `git merge --allow-unrelated-histories upstream/master` and resolve conflicts by hand, or
2. diff instead: `git diff bfac222f8a27287022844b47000328531834e9c1 upstream/master` and apply the result with `git apply -3`.

## Resolving conflicts

- `dist/script.js`, `dist/input_controller.js`, `dist/index.html`: keep upstream's changes and re-apply the mobile integration (look for `TouchControls`, `setupMobileMode`, `tcLayer`, `updateMobileControls`).
- `dist/n64wasm.js` and `dist/n64wasm.wasm`: take upstream's version. The touch controller depends only on the `neil_send_mobile_controls` interface (button string plus stick x/y).
- Check that this interface still exists after merging; if upstream changes it, adapt `InputController.updateMobileControls()`.

## After merging

1. Update the baseline hash in this file and note the merge in `CHANGELOG.md`.
2. Run `npm test` and try a game on a real touch device.
3. Open a pull request.
