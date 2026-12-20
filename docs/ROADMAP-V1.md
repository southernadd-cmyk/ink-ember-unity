# Ink & Ember: from v0.1 to v1

v0.1 is what's live now (December 2026). It has:
- the rules engine;
- three rivals;
- seven chips, the seal and the line choice;
- switch and screen-reader play through the HTML layer;
- placeholder art drawn with Unity's debug GUI.

This document sets the bar for v1 and the order of work to get there. It builds on
[IMPROVEMENT-PLAN.md](IMPROVEMENT-PLAN.md) (design) and [MARKET-SCAN.md](MARKET-SCAN.md) (where the gap is).

## Direction: the 3D steamer tower (decided December 2026)

Ink & Ember is played in 3D: a tower of bamboo steamer baskets. Counters drop into the lowest free
basket at a spot. Scored fours set to stone and stay, blocking lines in three directions. The tower grows
through a run: 4×4×4 (first to 2 lines) on early evenings, 5×5×5 (first to 3) for the Night Market final.
Nobody has made a 3D Connect Four roguelite, and the stone rule plays well in 3D. The evidence is in
[3D-STUDY.md](3D-STUDY.md). The flat 7×8 board stays in the engine as a one-tray tutorial.

## What "AAA quality" means here

AAA normally means the budget and team of a large studio. We can't match a large studio's content volume, and we
shouldn't try. We *can* match AAA **finish**:
- **No placeholders.** Every art, sound, animation and line of text is final.
- **Everything responds.** Every action gets an immediate, readable, satisfying response.
- **Depth.** The strategy keeps rewarding players for months.
- **Accessibility on par with the best in the industry.**

The scope stays small and the finish is total.

Benchmarks: the polish and readability of the best small-team strategy roguelites, and the accessibility depth of
current first-party console titles. The Xbox Accessibility Guidelines and the Game Accessibility Guidelines
(advanced tier) are the yardsticks.

## The v1 bar, pillar by pillar

Each line is a test v1 must pass, not an aspiration.

| Pillar | v1 must… | v0.1 today |
|---|---|---|
| **Art** | Use final commissioned ink art for the board, counters (yours, the rival's, every chip, stone), backgrounds per board, rival portraits with expressions, and UI frames. Have one consistent brush language, reviewed by a cultural consultant. | Procedural circles, letter marks on chips, one background, one portrait |
| **Motion** | Animate every state change in 150–400 ms: the drop, ink bleed on landing, a four turning to stone (the signature moment), steam, Gong ring, locks, Ember relighting. Hold each line for a beat. Give every animation a reduced-motion version. | Nothing moves |
| **Audio** | Have an original score (per evening, intensifying in the final), ~40 sound effects (counter on wood, stone set, wok, steam, gong, crowd), a mix that **ducks for speech**, and separate volume controls. | Silent |
| **Readability** | Make the board the hero at every window size. Draw no text inside the canvas that the page already shows. Tell counters apart by shape as well as colour. Show locks and forced columns on the board. | Canvas text clipped in narrow windows; title and score drawn twice; small board |
| **Depth** | Have each rival teach one named idea (threats, forks, parity, zugzwang, tempo, stone use). Keep about 20 chips, each with a clear counter-play. Add recipes (chip pairs). Make runs 30–45 minutes with real route choices. Use self-play balance reports to set targets. | 3 rivals, 7 chips, single matches, no run |
| **Feel** | Respond to input within 100 ms. Never make the player wait without showing why. Allow undo before the rival moves (with an assist toggle). Offer a hint ("Tea") that explains *why*. | Fixed 2 s rival pause; no undo or hints |
| **Accessibility** | Be fully playable with 1 switch, 2 switches, keyboard, touch, mouse, screen reader, and speech alone. Make the audio cues spatial or per-column (a rising pitch per row). Offer colour-blind-safe palettes, adjustable timing everywhere, and a story or relaxed mode. Test with ≥5 switch users and ≥3 screen-reader users before release. | Switch and screen-reader layer works; untested with real users; no audio cues |
| **Writing & world** | Give every customer a voice and a reason to sit down. Write evening intros and endings, a consistent tone, and a cultural review of the Beijing setting. Ship English and Simplified Chinese. | Rules text only |
| **Tech** | Load in < 10 s on a 20 Mbps link (compressed build < 25 MB). Run at 60 fps on a mid-range Chromebook or iPad. Show zero console errors. Make saves versioned and migrated. Run engine and page tests, plus a nightly self-play soak, in CI. | No compression, no performance budget, saves not versioned |
| **Release** | Pass a physical switch test in the hub before `hubs.switch: true`. Ship a cover, a trailer and a description that lead with "the board remembers" and switch access. | Hidden from the hub |

## Three things that block AAA, and must be settled first

1. **Fast iteration with GitHub builds only.** There is no local Unity editor: every build runs on GitHub,
   about 9 minutes each. That's fine for rules, but too slow for the hundreds of small animation and feel
   tweaks AAA finish needs. So v0.2 makes most tweaks **not need a Unity build at all**:
   - **Tuning is data, not code.** Animation timings, easing, colours, sizes, layout and audio levels live in
     `tuning.json`, which Unity reads at start-up from the page. Changing it needs only the page files.
   - **Art and audio are loaded at run time** from `StreamingAssets/` (PNG and Ogg files), not baked into the
     build. Swapping in a new brush stroke or sound needs only those files.
   - **A fast deploy path in CI.** If a push touches only the page, `tuning.json` or `StreamingAssets/`, the
     workflow skips Unity, patches the last good build and deploys in about a minute. A push that changes C#
     gets the full build.
   - **A live tuning panel** (`?tune=1`, never shown to players). Sliders send values straight to the running
     game with `SendMessage`, so a timing can be felt and adjusted in the browser, then saved as the new
     `tuning.json` and committed. This covers the feel work a local editor would normally do.
   - **Previews before merging.** Work happens on a branch; the workflow publishes each branch's build as a
     downloadable artifact, playable locally with the patched page files, so main stays playable.
   - Logic stays in the plain C# engine, tested with dotnet in seconds on this PC, so the slow build is only
     ever needed for rendering code.
2. **People and budget for art and audio.**
   - Final ink art, music and sound can't be faked to an AAA standard. Generated or placeholder art would undercut the very thing the game sells.
   - Needed: an ink artist (or a style the user paints), a composer and sound designer, a cultural consultant, and paid switch and screen-reader playtesters.
   - Fix: decide the budget and who is available.
3. **Replace the debug GUI with a real renderer.**
   - The board is drawn with Unity's IMGUI, which can't animate, layer or scale properly.
   - v0.2 rebuilds it: URP 2D, sprites, a board scene, an animation layer driven by engine events, and the ink shader from the improvement plan.
   - The HTML layer stays as the accessible interface, and the canvas stops drawing text.

## Milestones

Each one ends with a playable build at the Pages address and a check against the bar above.

**v0.2: Foundations (technical).**
- The fast loop: `tuning.json`, art and audio loaded at run time, the one-minute deploy path, the tuning panel.
- The rules engine plays towers: spots, 13 line directions, tray-aware words, v2 saves. **(Done.)**
- Replace IMGUI with a 3D tower scene: an ink-wash look, a camera that turns in fixed quarter steps,
  and a "trays side by side" view. The scene scales to any window. (The 2D sprite renderer started for
  the flat board is kept only for its parts: tuning, art loaded at run time, the event-driven animation.)
- The rival thinks over several frames (browsers give Unity no background threads). On 5×5×5 the Chef
  averages 82 ms a move in .NET, with the slowest at about 0.5 s: run in one frame in the browser, that
  would freeze the animation.
- Switch play for towers: choose a tray row, then a spot (A–E, then 1–5). Speech tools: read a stack,
  read a tray, "where can I make a line?", "what must I block?".
- The engine emits events (dropped, landed, line, stoned, steamed, locked) and animations play them.
- Compression on, and a performance budget measured in CI.
- Versioned saves.
- A self-play balance report (win rates per rival and chip, match length) in CI.
- Placeholder art still allowed, but in the final shapes and sizes.

**v0.3: One evening at final quality (the quality gate).**
- The 4×4×4 tower, three rivals, six chips, final art and audio for exactly that slice, every animation, full accessibility, and the tone settled.
- External playtests: switch users, screen-reader users, and strategy players.
- **This milestone proves AAA finish on a small scope before any content is scaled up.** If it doesn't feel AAA here, more content won't fix it.

**v0.4: The run.**
- Three evenings plus the Night Market final; the tower grows from 4×4×4 to 5×5×5. The tray-turn chip (a lazy Susan).
- Between matches: choose the next customer, cook a recipe (chip upgrades), take on a challenge.
- Six rivals, six boards, about 20 chips, recipes.
- Meta-progression: the shop grows, new recipes and customers unlock.
- Key-moment replay.

**v0.5: Content complete and balanced.**
- All writing.
- Balance tuned against self-play targets.
- Difficulty and assist options.
- Daily "Tasting menu" puzzle.

**v0.6: Beta.**
- Simplified Chinese.
- Browser and device matrix.
- Performance pass.
- Full accessibility audit.
- Closed playtest with the hub's players.

**v1.0: Release.**
- Physical switch test in the hub, then listing (`hubs.switch: true`).
- Cover, trailer, description.

## Decisions needed from the user
- **Budget and people:** artist, composer and sound designer, consultant, testers. The bar depends on it.
- **Tone:** still open from the improvement plan. Needed by v0.3.
- **Platforms:** browser and hub only, or also a store release (Steam or itch) at v1? This affects scope and the performance targets.
