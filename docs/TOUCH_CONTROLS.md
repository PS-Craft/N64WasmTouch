# Touch controls design

The controller lives in `dist/touch_controls.js` (logic, exposed as `window.TouchControls`) and `dist/touch_controls.css` (look). It is modelled after Delta emulator: translucent buttons overlaid on the game picture.

## Overview

- Input is handled with Pointer Events on a single full-screen layer (`#tcLayer`). Every finger is tracked by `pointerId`, so any number of buttons can be held at once.
- Layout and hit-testing use the same geometry, so what you see is what you hit.
- The result is a plain state object that the emulator polls once per frame.

## Layout

`TouchControls.computeLayout(W, H, safe, scale)` is a pure function that returns the geometry in viewport pixels: the canvas rectangle, button shapes (circles `{cx, cy, r}` or rectangles `{cx, cy, w, h}`), the D-pad and the stick. Everything is expressed in a unit `u` derived from the viewport and the user's size setting.

**Landscape** (width >= height): the 4:3 canvas is centered at full height and the controls overlay the picture and the black side areas. Left side: L, Z, D-pad, analog stick. Right side: R, C-button diamond, B, A. Start is at the bottom center, the menu button at the top center.

**Portrait**: the canvas is full width at the top, the controls fill the area below. Shoulder buttons in the top row, D-pad and C-buttons in the middle, stick, B/A and Start below.

The safe-area insets (notch, home indicator) are read through a hidden probe element using `env(safe-area-inset-*)` and passed as `safe`.

## Hit-testing

- `shapeDistance(shape, x, y)`: 0 inside a shape, otherwise the distance to its edge.
- `pickButtons(shapes, x, y, forgive)`: all buttons containing the point, otherwise the nearest one within `forgive` pixels (0.3 u). This lets a thumb press two adjacent buttons (for example A and B) and forgives slightly missed taps.
- On `pointerdown` the order is: buttons, then D-pad (radius x 1.2), then the stick (fixed base, or the lower-left zone in floating mode).
- A pointer that started on a button keeps tracking: sliding to another button releases the first and presses the next; sliding off all buttons releases.
- `dpadDirections(dx, dy, radius)` gives 8-way directions with a dead center and a 0.4 threshold, so diagonals are easy.
- `stickVector(dx, dy, travel, dead)` returns a vector in the range -1..1 with a 10 percent dead zone, rescaled so the output starts at 0 after the dead zone. Y is flipped so up is positive.

The stick follows the finger relative to its base. In floating mode the base jumps to where the touch started (clamped to the screen).

## Settings

Stored as JSON in `localStorage` under `n64wasm-touch`:

| Key | Range | Default | Meaning |
| --- | --- | --- | --- |
| `opacity` | 0.2 - 1 | 0.6 | Button transparency |
| `scale` | 0.7 - 1.4 | 1 | Size of the controls |
| `haptics` | bool | true | Vibration / tick feedback |
| `floatingStick` | bool | false | Stick appears where you touch |
| `hidden` | bool | false | Hide controls (menu button stays) |

They are edited in the pause menu (`bindTouchSettings` in `script.js`) and applied through `setSetting(name, value)`. The controls are also hidden automatically while a gamepad is connected.

## How state reaches the emulator

1. `TouchControls` maintains `state`: booleans for `up down left right a b start z l r cu cd cl cr` plus `vx`, `vy` (stick, -1..1). `holders[key]` is a set of pointer IDs holding that key, so a key is released only when the last finger leaves.
2. The WASM core calls `InputController.updateMobileControls()` every frame.
3. That method builds a 14-character string of `0`/`1` (same order as above), ORs in keyboard flags, and calls `myApp.sendMobileControls(buttons, vx, vy)`, which forwards to the core's `neil_send_mobile_controls`.

The core itself is unchanged from upstream, so no rebuild is required.

## Tweaking the layout

Edit the numbers in `computeLayout`. For example in landscape, `g.shapes.a = { cx: ex - 1.9 * u, cy: by - 2.0 * u, r: 0.95 * u }` places A 1.9 units from the right edge and 2 units above the bottom. Visuals (colors, fonts, pressed state) are in `touch_controls.css` and driven by the custom properties `--tc-o` (opacity) and `--tc-u` (unit).

Because `computeLayout`, `pickButtons` and the other helpers are pure, they can be unit-tested without a browser; `tests/harness.html` mounts the full controller with a fake canvas for end-to-end tests (`npm test`).
