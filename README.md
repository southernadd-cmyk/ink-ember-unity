# Ink & Ember — Unity vertical-slice project

A GitHub-ready **Unity 6000.0.62f1** project folder. It is a small source-level prototype of the Connect Four / solidifying-stones idea, **not a full port** of the existing browser game. The browser prototype remains separate and unchanged.

**Important:** Unity is not installed in the environment where this folder was prepared. The C# project, Unity scene generation, GameCI activation, actual Web build and communication between Unity and HTML have **not** been compiled or executed in Unity yet. The first GitHub Actions run is an integration test and may reveal issues that need fixing. The included JavaScript wrapper tests passed with mocked Unity, not with a Unity runtime.

## What is included

- `Assets/Scripts/InkGame.cs`: seven-column, eight-row game; first to two solidified lines; a basic rules-following AI; Unity procedural board rendering.
- `Assets/Editor/BuildWeb.cs`: generates the prototype scene and builds the Web player; exposed in the Unity Editor under **Ink & Ember**.
- `Assets/Plugins/WebGL/InkBridge.jslib`: sends Unity state to the browser wrapper.
- `Assets/WebGLTemplates/InkAccessible/`: HTML buttons, optional speech, initial switch scanning and review text, plus Unity loader. This layer is a prototype and is not yet a complete hub implementation.
- `.github/workflows/unity-web.yml`: manual GitHub Actions workflow that uses GameCI and uploads a Web build artifact.
- `Assets/Resources/`: generated ink-style paper and portrait placeholders and the Kalam font, with its licence.
- `docs/`: scope and accessibility gaps.

**Not included:** special chips and seals, shops, a roguelite run, multiple opponents, game saves, full hub settings/profile bridges, verified exit, physical-switch testing, a compiled Unity build or final commissioned artwork. See [scope](docs/GAME-DESIGN-SCOPE.md) and [accessibility status](docs/ACCESSIBILITY.md).

## Option A: open in Unity

1. Install **Unity Hub**, the **6000.0.62f1** editor and its **Web Build Support** module.
2. Add this folder to Unity Hub and open it. The first import may take several minutes. Unity will generate project metadata and default settings not included in this minimal source folder.
3. In the Editor choose **Ink & Ember → Generate prototype scene**, then press Play. Press **1–7** for a column; **R** restarts. These shortcuts are for editor testing, not a complete accessibility solution.
4. For a local Web build choose **Ink & Ember → Generate scene and build Web slice**. The output is written to `build/WebGL/`. Serve that folder with an HTTP server; do not open the Web build directly as `file://`.
5. Test the Unity canvas and HTML controls together in a browser. No complete hub compatibility is claimed.

The generated scene is deliberately created by the Editor build script, so it is not included as a pre-built `.unity` file. Generate it before pressing Play or building through ordinary Unity menus.

## Option B: build with GitHub Actions

1. Create an empty GitHub repository and upload **the contents of this folder to the repository root**, including the hidden `.github/workflows/unity-web.yml` file. Git is the most reliable way to include hidden files. Do **not** upload this folder inside another folder unless you also adjust the workflow's project path.
2. Set up a valid Unity licence for CI. Follow the current [GameCI activation guide](https://game.ci/docs/github/activation/); activation and required secrets differ by licence type. The supplied workflow is configured for **Personal** with `UNITY_LICENSE`, `UNITY_EMAIL` and `UNITY_PASSWORD` read from GitHub Actions secrets. Professional or licence-server users must adjust it according to the guide.
3. Add those values under the repository's **Settings → Secrets and variables → Actions**. Never commit credentials, licence files or passwords to the repository, and do not paste them into chat. GitHub Actions must be enabled for the repository.
4. Go to **Actions → Unity Web vertical slice → Run workflow**. The workflow is manual (`workflow_dispatch`) so it will not unexpectedly run on every commit. Unity activation, runner availability, available Actions minutes and network access are external prerequisites.
5. If the workflow succeeds, download the **ink-ember-unity-web** artifact. Unzip it and serve the extracted folder with an HTTP server; for example, run `python3 -m http.server 8000` from the extracted folder. Open `http://localhost:8000/` on that same computer. The first build is intentionally uncompressed to avoid web-server compression-header requirements; production download size will need work.
6. If it fails, inspect the Actions log **without sharing secrets**. Share the relevant error after checking it contains no private values.

Unity's licence terms, GitHub Actions usage limits and the selected editor/build-image availability are the user's responsibility to verify. The included workflow hasn't been run here. GameCI documentation: https://game.ci/docs/github/builder/ and https://game.ci/docs/github/activation/.

## Browser-wrapper tests (no Unity required)

Install Node.js, then run `npm install` and `npm test` in this folder. The tests use jsdom to mock the Unity instance and verify basic state flow, a column command, board review, mode changes and restart. They do **not** compile C#, test the real Unity loader, validate screen readers or physical switches, or establish hub compatibility.

## Privacy and save behaviour

This slice does not save progress. The exit action asks for confirmation and attempts a `closeApp` message when embedded with an identifiable parent; it is not verified against either hub. Browser speech is optional and may be unavailable. No account or analytics are built into the game.

## Playing without WebGL

The published browser build now has a 2D presentation if the browser cannot start Unity's
WebGL renderer. It uses the same C# match controller, rules, rivals, chip mechanics, nine
puzzles and save format as the 3D build, compiled separately to browser WebAssembly.
The HTML switch choices, floor/column review, achievements and profile storage are shared;
the fixed 2D floor maps replace the rotating tower (no gameplay choices are removed).
A browser still needs WebAssembly support. This is not a substitute for physical-switch,
screen-reader or full Unity hardware testing.

CI builds and tests the fallback and packages its files under `fallback/` in the Unity
Web build. To include it in a local Unity Web export, install the .NET 10 SDK (LTS, supported until November 2028) and run:

```sh
cd Browser2D
dotnet workload install wasm-tools --skip-manifest-update
dotnet publish -c Release
cd ..
# Copy the contents of Browser2D/bin/Release/net10.0/browser-wasm/AppBundle/
# into build/WebGL/fallback/ before serving or publishing the Unity build.
```

The real no-WebGL Chromium regression, independent of Unity installation, runs after
building the fallback: `npm ci && npx playwright install chromium && node tests/browser-2d.mjs`.

## Licence

The [MIT licence](LICENSE) covers this game's own source code only. The Kalam font (SIL Open Font License, `Assets/Resources/OFL-Kalam.txt`) and the museum pictures (CC0, `Assets/WebGLTemplates/InkAccessible/art/CREDITS.txt`) keep their own terms.
