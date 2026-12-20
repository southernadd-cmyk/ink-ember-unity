# Should Ink & Ember go 3D? (December 2026)

The question: replace the flat 7×8 board with a 3D cube (Connect Four in three dimensions), so the game
stands out instead of being "another Connect Four game". Evidence below comes from a targeted market
search and from simulations of the stone rule on several cube sizes.

## 1. Has anyone done it?

**No 3D Connect Four roguelite exists, as far as a wide search can tell** (Steam, itch.io, the App Store, web
portals). The two families never meet:

- **3D four-in-a-row games are all plain:**
  - Score Four (1968, 4×4×4 with gravity) and Qubic (4×4×4, no gravity).
  - MaMills (Steam, October 2026; 2 reviews): 4×4×4 with puzzles and an "Endless" most-lines mode.
  - Four In Space 3D and CUBICONN4 (iOS); MultiDimensional 4-in-a-Row (Steam, 3 reviews).
  - A handful of itch.io prototypes.

  None has runs, chips, powers or rivals with a style.
- **Connect Four roguelites are all flat:** Heatspire, Plummet, Connect Quest, CONECT4 and others
  (see [MARKET-SCAN.md](MARKET-SCAN.md)).
- **Nobody keeps scored lines on the board as blockers.** Every game either ends at the first line or clears it.

Theory: Qubic (4×4×4, no gravity) is solved as a first-player win (Patashnik 1980; Allis and Schoo 1992).
No source confirms a solution for Score Four (4×4×4 with gravity). 5×5×5 is described as unsolved even for
plain five-in-a-row (arXiv 2605.20243). Nothing at all was found on 5×5×5 *four*-in-a-row with gravity:
open ground.

## 2. How the stone rule plays in 3D (simulations)

The same kind of rival AI (alpha-beta search, threat-counting evaluation) played itself with Ink & Ember's
rules: gravity, a scored four turns to stone, first to N lines. Script: the scratchpad cube simulation,
to be moved into RulesTests if 3D goes ahead. Each row is 40 games, with sides alternating who starts.

| Board | Lines | Equal AIs, first to 2 | Equal AIs, first to 3 | Deeper AI v shallow AI |
|---|---|---|---|---|
| 4×4×4 | 76 | starter 18–19, 3 draws: balanced, ~52 of 64 cells used | starter 11–15, **14 draws**: the cube clogs with stone | 34–6 |
| 5×5×4 | 193 | starter wins 36–4, no draws, ~38 moves | starter 33–7, ~58 moves | 39–1 |
| **5×5×5** | **302** | **starter wins 40–0**, ~44 moves | **starter 19–21: balanced**, ~68 moves | **40–0** |
| 6×6×4 | 360 | starter 31–9, ~22 moves | starter 28–12 | 31–9 |

What it shows:
- **3D is decisive.** Above 4×4×4 there were no draws at all (the flat board drew about a quarter of the
  time). 4×4×4 is the exception: stone fills it fast, so first to 3 often ends in a draw.
- **Going first is a big advantage at first to 2.** On 5×5×5, first to 3 removes it entirely.
- **Skill counts more than on the flat board.** A deeper-searching rival wins almost every game, so the
  rival ladder can teach real, learnable skill (space diagonals, controlling the centre column of the cube,
  using stones to cut lines).
- Matches are long enough to have a middle game (40–70 moves), and the search is fast (under 0.35 s a
  move in .NET; expect 1–2 s in the browser, hidden inside the rival's thinking time).

## 3. Recommendation: make 3D the identity, as a tower of steamer baskets

The way to stand out isn't "Connect Four in 3D" (MaMills already sells that). It's the combination nobody
has: **a 3D board that remembers, in a food shop, with rivals who teach.**

- **The board is a tower of bamboo steamers.** Each layer is a steamer tray. A counter (a bun or dumpling
  in ink) is set into a spot and drops into the lowest free basket below it. It's 3D for a reason, and
  it's instantly readable as stacked layers, not an abstract cube.
- **The tower grows through the run.** Early evenings use a 4×4×4 tower, first to 2 lines. It's balanced,
  quick to scan (4 + 4 steps) and easy to hold in your head. The Night Market final and later evenings use
  a 5×5×5 tower, first to 3 lines: balanced, 302 lines, unsolved territory. A bigger steamer for the big night
  makes board size a reward, not a setting.
- **Stone in 3D.** A scored four sets hard and stays, blocking lines in three directions. Late games
  become a maze of your own history, which no other game has.
- **Mechanics only a tower can have:**
  - **Turn a tray** (a lazy Susan): rotate one layer a quarter turn and every line through it changes.
  - **Lift the lid**: peek at, or lock, a layer.
  - The existing chips carry over:
    - Chilli and Seal lock a spot.
    - Gong forces the rival's spot.
    - Steamer finally means what it says.
    - Ember relights a stone.
- **Rivals teach cube strategy:**
  - the Regular: rows within a tray;
  - the Rider: forks across trays;
  - the Chef: space diagonals and odd/even layers;
  - later rivals: tray turning and stone mazes.

## 4. What it costs

- **Rendering:** a real 3D scene, which Unity is good at, with an ink-wash look (outline and wash shading
  on simple shapes). The camera turns in fixed quarter steps, never free-spin, so nobody gets lost.
  There's always a "trays side by side" view as well: all five layers shown flat, which is also the
  clearest view for low vision. The v0.2 tuning loop (tuning.json, art loaded at run time, the ?tune=1
  panel) still applies, so GitHub-only builds stay workable.
- **Switch play:**
  - Choosing a spot is row then spot (5 + 5 steps), about the same effort as scanning 7 columns.
  - Speech has to make a 125-cell cube understandable. It does this with tools, not a cell-by-cell dump:
    - "Read this spot's stack";
    - "Read a tray";
    - "Where can I make a line?" and "What must I block?" (the Tea chip's hint, always available as an assist).
  - This is the biggest design risk, and needs testing with switch and screen-reader users early (v0.3).
- **Rules engine:** generalise MatchState from columns to spots and from 4 directions to 13. Rules tests,
  saves and the AI carry over. The words module changes a lot.
- **The flat game:** retire it, or keep it as a "one tray" tutorial evening. One tray *is* a flat board,
  and stacking trays is the reveal.

## 5. Decisions for the user
1. 3D as the main board (recommended), or as one special board within a run?
2. Steamer tower theme (recommended), or an abstract cube?
3. A growing tower (4×4×4 first to 2, then 5×5×5 first to 3: recommended), or one size throughout?
