# N64 Wasm Touch

An N64 emulator that runs in the browser, with **Delta-style on-screen touch controls** for iPad, iPhone and Android.

> **Credit where it is due:** this project is a 1:1 copy of [**nbarkhina/n64wasm**](https://github.com/nbarkhina/n64wasm) by Neil Barkhina (MIT), a WebAssembly port of the RetroArch ParaLLEl N64 core. All the emulation work is his. This fork only adds the touch controls, tests, docs and hosting setup. See [docs/UPSTREAM.md](docs/UPSTREAM.md).

## Features

Touch controls (new in this fork):

- Analog stick, fixed or floating
- 8-way D-pad
- A / B, C-button diamond, L / R / Z and Start
- True multi-touch; slide a finger between buttons
- Haptic feedback where supported
- Settings for opacity, size, floating stick and hiding the controls
- iPad landscape and portrait layouts, safe-area aware
- Add to Home Screen for a full-screen, app-like experience
- Controls hide automatically when a gamepad is connected

Everything from upstream is still there: gamepad support, button and keyboard remapping, save states and SRAM, import/export of saves, zoom, full screen, dark mode, audio, cloud save states (self-hosted), multiple controllers, Gameshark codes, software renderer option and mouse controls.

## Screenshots

Screenshots will go into [`docs/img`](docs/img).

## Quick start

```sh
git clone https://github.com/PS-Craft/N64WasmTouch.git
cd N64WasmTouch
npm run serve        # python3 -m http.server -d dist 8080
```

Open http://localhost:8080, then load a ROM file you own. On a touch device the controls appear automatically. No build step is needed; the WebAssembly core is prebuilt in `dist/`.

## Hosting

Any static host works: serve the contents of `dist/`. To host your own ROM list, create `dist/roms/`, copy your ROMs there and edit `dist/romlist.js`:

```javascript
var ROMLIST = [
    {url:"roms/rom1.z64",title:"Game 1"},
    {url:"roms/rom2.v64",title:"Game 2"},
];
```

Cloud save states need extra configuration, see [server/README.md](server/README.md).

### GitHub Pages

The workflow in `.github/workflows/pages.yml` deploys `dist/` on every push to `main` or `master`. Enable it once:

1. Repository **Settings -> Pages**
2. **Source: GitHub Actions**

The site will be at `https://ps-craft.github.io/N64WasmTouch/`. Do not put ROMs in a public repository.

## iPad tips

- Open the page in Safari, tap Share, then **Add to Home Screen**. Launch it from the icon to play full screen without browser bars.
- Both orientations work; landscape overlays the controls on the picture, portrait puts them below it.
- Open the pause menu (button at the top center) to change opacity, size, haptics or the floating stick.
- Haptics depend on iOS/iPadOS support and may be unavailable in some browsers.
- Bluetooth gamepads work too; the on-screen controls hide while one is connected.

More in [docs/TOUCH_CONTROLS.md](docs/TOUCH_CONTROLS.md).

## Build from source

Only needed if you change the C++ core in `code/`. I used WSL on Windows but any Linux works. Install Emscripten 2.0.7:

```sh
git clone https://github.com/emscripten-core/emsdk.git
cd emsdk
./emsdk install 2.0.7
./emsdk activate 2.0.7
source ./emsdk_env.sh
cd /path/to/N64WasmTouch/code
make
```

The updated `n64wasm.js` and `n64wasm.wasm` land in `dist/`. Alternatively use GitHub Codespaces: the dev container has all tools installed; click **Code -> Create codespace**, then run `make`.

## Tests

```sh
npm install
npx playwright install chromium
npm test
```

## Windows version

For real debugging, the upstream author used a Windows build with Visual Studio 2019 (`N64_Wasm.vcxproj`; SDL2 2.0.14, SDL2_image 2.0.5, SDL2_ttf 2.0.15, GLEW 2.2.0; set the ROM name in `mymain.cpp`; Release mode is much faster). Details are in the [upstream README](https://github.com/nbarkhina/n64wasm#windows-version).

## Legal

No ROMs or BIOS files are included or distributed. You must supply your own, legally obtained game dumps. Nintendo 64 is a trademark of Nintendo; this project is not affiliated with or endorsed by Nintendo.

## References

- ParaLLEl N64 core: https://github.com/libretro/parallel-n64
- Upstream project: https://github.com/nbarkhina/n64wasm
- Contributing: [CONTRIBUTING.md](CONTRIBUTING.md), changes: [CHANGELOG.md](CHANGELOG.md), security: [SECURITY.md](SECURITY.md)

## License

MIT. Copyright (c) 2021 Neil Barkhina, (c) 2026 PS-Craft. See [LICENSE](LICENSE).
