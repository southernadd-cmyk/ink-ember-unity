# Ink & Ember

**A turn-based four-in-a-row strategy game set in an illustrated garden pagoda.**

[Play Ink & Ember](https://southernadd-cmyk.github.io/ink-ember-unity/) · [Switch Game Hub](https://southernadd-cmyk.github.io/switch/) · [Hub accessibility guide](https://github.com/southernadd-cmyk/switch/blob/main/accessibility.md)

The current browser game is built in Unity 6000.0.62f1 and has an HTML switch-control layer. It has developed well beyond the original vertical-slice scope; a separate 2D renderer runs the same match engine when 3D is unavailable.

## How to play

Choose the 4 × 4 × 4 tower, the 5 × 5 × 5 big tower or the flat 7 × 8 board. Drop counters into a column or tower shaft. A counter falls to the lowest empty space; make four in a line across a floor, up a stack or diagonally through the tower. Scored counters turn to stone, making subsequent moves more strategic. Win by scoring two lines, or three on the big tower.

- Play against the Gardener, Tea Master or Monk, or share the device with a friend and take turns.
- Use the two special chips available in the current game: Spark locks its own spot for the rival’s next turn; Chilli locks an adjacent spot. Other historical chip types and seals remain in the engine but are not active in current matches.
- Learn the rules and tactics in nine progressively more demanding puzzles. Each puzzle gives you a move budget rather than a real-world countdown.
- Describe the board, review columns, look for threatening lines and use Take back in ordinary matches. Achievements recognise puzzle completion and match accomplishments.
- When Lines to watch finds a possible scoring line, threat or giveaway, open Menu and choose **Examine move**. Read or hear the four exact cells (including tower floor coordinates where appropriate), choose Next line if more than one is available or Read again, and return without placing a counter.

## Switch controls and accessibility

- **One switch:** wait for the highlight, then press your switch to choose.
- **Two switches:** press your Next switch to move the highlight; press your Select switch to choose. Hold Next to go back if you prefer; holding is optional.
- Matches do not require real-time reactions. The game's HTML controls offer scanning, speech, board review and selectable settings. The Hub's scan, voice and display preferences are supported through the shared bridge.
- A match can be continued from its saved position. Puzzle completions, achievements and each unfinished puzzle’s last stable player turn are stored separately from normal matches. A saved puzzle’s list entry shows moves left and opens Resume or Start again (with a keep-save confirmation). Leaving while the rival replies returns to the preceding stable turn; completed or failed attempts remove only their own unfinished save. Hub player profiles have separate saves, and standalone play has its own save keys.
- Use Exit game to leave the current session; embedded play can return to the Hub.

The project maintainer reported testing the then-current version of Ink & Ember with one and two physical switches (Pretorian SimplyWorks, Chrome on Windows 11) on 23 December 2026. [Recorded hardware evidence](https://github.com/southernadd-cmyk/switch/blob/main/accessibility.md#evidence-available) applies to that date, not to later releases.

Speech depends on the browser. Testing of the rules, HTML interface and 2D fallback is not certification of full physical-switch, screen-reader or WCAG conformance. The original [scope](docs/GAME-DESIGN-SCOPE.md) and [accessibility status](docs/ACCESSIBILITY.md) describe early development milestones, not the current complete feature list.

## Project layout

- `Assets/Scripts/InkGame.cs` and `Assets/Scripts/Rules/`: Unity game controller, rules, rivals and puzzles.
- `Assets/Editor/BuildWeb.cs`: generates the scene and builds the Web player, exposed in the Unity Editor under **Ink & Ember**.
- `Assets/Plugins/WebGL/InkBridge.jslib`: passes game state to the browser.
- `Assets/WebGLTemplates/InkAccessible/`: HTML controls, shared scanner, speech, settings, profile storage and board review.
- `Browser2D/`: the browser WebAssembly engine for the 2D fallback; `RulesTests/` and `tests/`: rules and browser tests.
- `.github/workflows/unity-web.yml`: builds, tests and publishes the complete browser game to GitHub Pages.

## Build locally in Unity

1. Install **Unity Hub**, the **6000.0.62f1** editor and its **Web Build Support** module.
2. Open the repository root through Unity Hub. Initial import can take several minutes.
3. Use **Ink & Ember → Generate prototype scene** before running the Unity scene. The scene is created by the Editor script and is not included as a pre-built scene; switch accessibility is provided by the browser's HTML controls.
4. Use **Ink & Ember → Generate scene and build Web slice** for a local Web build. The output is written to `build/WebGL/`. Serve that folder over HTTP rather than opening it directly as `file://`.
5. To also include the 2D fallback, follow the steps below.

## Build and publish with GitHub Actions

The existing **Unity Web vertical slice** workflow runs on pushes to `main` and can also be started manually from the Actions tab. It runs rules and browser tests, builds and packages the fallback, builds the Unity Web player with GameCI, and publishes the combined files to GitHub Pages.

For a fork or new CI configuration, set up a valid Unity licence following the [GameCI activation guide](https://game.ci/docs/github/activation/). The workflow currently uses the Personal licence configuration with `UNITY_LICENSE`, `UNITY_EMAIL` and `UNITY_PASSWORD` read from repository Actions secrets. Other licence arrangements may need different configuration. Never commit credentials, licence files or passwords to source or share them in logs.

After a successful build, download the **ink-ember-unity-web** artifact. Serve its extracted contents over HTTP (for example, `python3 -m http.server 8000`); open `http://localhost:8000/` on the same computer. The Web player uses uncompressed build files to avoid compression-header requirements. CI activation, Actions minutes, and editor/build image availability are external prerequisites.

## Tests without Unity

Run the C# rules tests with .NET 8 and HTML wrapper tests with Node.js 22:

```sh
dotnet run --project RulesTests -c Release
npm ci
npm test
```

The wrapper tests use mocked Unity; they do not compile Unity or by themselves test the real renderer. CI also compiles the rules for WebAssembly and drives the actual fallback in Chromium.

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

## Offline play in the Switch Game Hub

Once enabled for offline play in the Hub, Ink & Ember can be downloaded explicitly from its information screen. Check the size, confirm and wait for verification before disconnecting. The verified package includes both the content-hashed Unity Web renderer and the genuine .NET browser-WASM rules engine, so the same board selection, puzzles and saves work on compatible WebAssembly browsers with or without WebGL. Debug source maps and promotional-only images remain online, outside the download. Removing the downloaded game does not erase any match or unfinished puzzle.

A pinned offline launch uses only its verified release for Unity assets; the existing performance cache remains unchanged for ordinary online launches. Device-local browser speech is used for the temporary offline session, without changing the saved voice preference. If no local voice is available, visible text and the screen-reader announcements remain available and Wait for Speech releases immediately.

The final combined Pages stage is verified by `node scripts/prepare-offline.cjs build/WebGL`; `.NET` runtime notices must match the built browser runtime (currently 10.0.16, copied from its official release), and font and CC0 artwork credits are included. The Unity runtime retains its existing licensed distribution terms; the game's MIT licence does not relicense Unity. The main publish workflow verifies the exact staged release and runs real disconnected browser tests before deployment.
