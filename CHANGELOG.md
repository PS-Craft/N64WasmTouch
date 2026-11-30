# Changelog

All notable changes to this project are documented here.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/).

## [Unreleased]

## [1.0.0] - 2026-11-30

First release of the fork: upstream [nbarkhina/n64wasm](https://github.com/nbarkhina/n64wasm) at `bfac222` plus Delta-style touch controls.

### Added
- On-screen touch controller (`dist/touch_controls.js`, `dist/touch_controls.css`) built on Pointer Events with true multi-touch.
- Analog stick in fixed or floating mode, 8-way D-pad, A/B, C-button diamond, L/R/Z and Start.
- Sliding a finger between buttons presses and releases them like a real controller.
- Landscape layout (overlay on the picture) and portrait layout (controls below the picture), safe-area aware.
- Settings for opacity, size, haptics, floating stick and showing or hiding the controls, stored in the browser.
- Haptic feedback where the platform supports it.
- Add to Home Screen support for a full-screen app experience on iPad and iPhone.
- Controls hide automatically while a gamepad is connected.
- Playwright tests (`tests/`) and a test harness page.
- GitHub Actions workflows for CI and GitHub Pages deployment.
- Project documentation: README, design doc for the touch controls, upstream merge guide.

### Changed
- Mobile mode detection and the mobile pause menu in `script.js` and `index.html` now drive the new controller instead of the previous virtual stick.
- `InputController.updateMobileControls()` reads its state from `TouchControls`.

### Unchanged
- The WebAssembly core (`n64wasm.js`, `n64wasm.wasm`) is the upstream build and needs no rebuild.
