# Ink & Ember — improvement plan: ink art, chips and levels

Status: proposal for discussion, 20 December 2026. Builds on the handover, the design document and
the v0.2 Unity slice. Nothing here is built yet.

**Goal:** a game where the best players win by reading the board — threats, forks, tempo and the
odd/even rows — and where the chips, opponents and boards make that reading richer instead of
replacing it with luck or spectacle. Everything stays playable with one or two switches.

---

## 1. Strategy first: what "advanced" means here

Four-in-a-row already has deep strategy. The plan is to put a spotlight on it, not bury it.

| Skill | What it is | How the game will reward it |
|---|---|---|
| **Threats** | Three in a line with the fourth cell open | Rivals that punish ignored threats; Threat review tool |
| **Forks** | Two threats at once, so one block isn't enough | A double line can win outright (§2); "Fork" bonus coin |
| **Odd/even rows** | The first player wants threats on odd rows, the second on even rows; late in the game, forced moves decide who gets which cell | Chef rival plays parity; Gong chip (§3) forces cells; post-match "key moment" explains it |
| **Tempo** | Making moves the opponent must answer | Forcing chips have a cost; rivals take free moves when you waste tempo |
| **Terrain** | Stones are permanent walls that change every line through them | Stone chips (§3), stone-heavy boards (§4) |

### The stone rule is the hook

A scoring four turns to stone: it stays, blocks lines through it, and never scores again. That
makes every line a *choice of terrain*. To lean into that:

- **Which four?** If a move makes five in a row, the player chooses which four become stone (one
  extra scan choice, offered only then). The leftover counter stays live. Advanced players will
  use this to keep a live counter in a useful place.
- **Double lines:** decide the open question from the handover. **Recommendation: a move that
  completes two separate fours scores both, and every cell in both becomes stone.** At first-to-two
  that is an instant win: the "fork into double line" becomes the game's signature moment.
  Rejected alternative: score one line only, which quietly punishes the best tactical play.

---

## 2. Rules decisions needed before building

1. Double lines score both (recommended above) — yes/no.
2. Five in a row: the player picks which four (recommended), or the game picks the four that keeps
   the most useful counter live (simpler, no extra choice).
3. Board: keep 7 × 8 as standard. Its two extra rows give room after stones fill space, and seven
   columns keep the scan the same. 7 × 6 stays as an option.
4. Draws: higher lines wins, equal draws (unchanged).

---

## 3. Chips: the strategic kit

Rules for every chip:

- **Deterministic and visible.** No dice, no hidden effects. Both sides' kits and charges are on
  show; rivals use the same rules.
- **Gravity always applies.** No removing counters from under others, no rotating the board.
- **At most one extra choice**, and only when there's more than one legal target; one target is
  chosen automatically and announced. The hand holds at most Plain + 2 specials, so the scan grows
  by at most two stops.
- **Every chip has a counter-play.** If nothing beats it, it's cut.

### Kept from the browser prototype

| Chip | Effect | Strategic role |
|---|---|---|
| Plain | Nothing extra | The default; saves charges |
| Chilli 辣椒 | Lock one adjacent column for the rival's next turn | Deny a block; set up a fork |
| Spark | Lock its own column for the rival's next turn | Stop the rival taking the cell above yours |
| Sesame 芝麻 | +1 coin if it ends up in a scoring line | Economy vs. safety |
| Seal 印 | Spend a turn to seal one of your stones: its column is locked for the rival's next turn | Stones become tools |
| Brush 笔 | In a scoring line, restores a used Seal | Rewards planning lines around seals |

### New chips, built for deeper play

| Chip | Effect | Why it deepens strategy | Counter-play |
|---|---|---|---|
| **Gong 锣** ("Order up!") | The rival's next counter must go in this same column, if it's legal | The purest odd/even tool: you choose which cell the rival is forced to fill. Sets up the cell above for you | Rival can pre-empt by filling the column; Gong can't force a move that gives *you* an immediate line (stops cheap wins) |
| **Steamer 蒸笼** | Lands face-down as *steaming*: neutral for one full turn, then becomes yours | A visible delayed threat: the rival sees it coming and must plan around a cell that isn't theirs yet | Rival can build lines that need that cell blocked before it turns |
| **Mason 石匠** | After placing, turn one adjacent rival *live* counter into neutral stone | Kills a threat without spending a turn blocking, but creates a wall that also blocks *your* lines | Costly: 1 charge per run, not per match; neutral stone can wreck your own diagonals |
| **Ember 余烬** (the title chip) | Place on top of one of your stones: that stone counts as live for one line, then burns out | Makes old stones matter: plan new lines through your own walls | Rival can see the ember cell and block the line through it |
| **Tea 茶** | Show the rival's likely reply and why ("blocks your three in column 5") | Teaches reading; no board effect | Free information only; the rival may deviate at lower levels |
| **Jade 玉** | This counter can't be turned to stone by a Mason, and can't be the forced cell of a Gong | Insurance for a key anchor | Only useful once those chips exist: unlocks later |

Synergies to test: Gong + Steamer (force a cell, then your steamer turns underneath), Ember + Brush
(revive a stone, score, recover a seal), Mason + Chilli (wall and lock for a two-turn shutout).

### Recipes (passive, between matches)

- **Second Steaming:** Steamer turns after the rival's turn *or* immediately if the rival is
  Gonged.
- **Hot Wok:** the first Chilli each match locks for two rival turns.
- **Banquet Seal:** a double line also restores all seals.
- **Regular's Discount, Family Meal** (from the design doc).

Maximum three recipes, so a run has a distinct style without endless arithmetic.

---

## 4. Levels: opponents, boards and the run

### Run shape

Three evenings, three customers each, a route choice between them, then the Night Market final.
About 10 matches; save and leave between any two decisions. Three hearts; relaxed mode keeps the
rival but never ends the run.

### Opponents that teach one idea each

| Rival | Plays like | Teaches | Kit |
|---|---|---|---|
| The Regular | Friendly; says what it's thinking when commentary is on | Threats and blocks | Plain only |
| Delivery Rider | Aggressive: builds many open threes fast | Spotting forks; defending | Chilli |
| Neighbouring Chef | Patient; plays for odd/even control and waits for zugzwang | Parity, tempo | Spark, Seal |
| Tea House Auntie | Forces you around with Gong | Forcing sequences | Gong, Tea |
| Stonemason | Turns your threats to rubble | Building lines that survive | Mason |
| Night Market Champion | Deep search, full disclosed kit | Everything | Varies by run |

The AI work behind this: one rules engine shared by player and rival (C#, data-driven chips);
negamax with alpha-beta at a depth set per rival; an evaluation that counts live threats by row
parity; deliberate, disclosed weaknesses at lower tiers. No hidden information, ever.

### Boards (previewed and described before play)

- **Courtyard:** a few neutral stones already placed. Pure terrain puzzle.
- **Opening Table:** a preset mid-game position; "your move".
- **Lantern Night:** marked cells give a coin if you hold them at the end: greed vs. safety.
- **Narrow Lane:** five columns, more rows: fewer scan stops, sharper parity.
- **Banquet:** first to **three** lines; stones pile up and the board becomes a maze.
- **Hutong Wall:** a full row of neutral stone halfway up: two boards stacked, parity resets.

### Rewarding good play

- **Challenges** on some customers: "Win with a diagonal line", "Win without specials", "Win by a
  double line". Bonus coins, never required.
- **Key moment replay:** after each match, one short explanation of the turning point, e.g. "Move
  14: the rival had to fill row 5 in column 3, which gave you the cell above for your line." Text
  and speech, reachable by switch.
- **Tasting menu:** a puzzle mode of daily positions ("Win in three moves"), good for practising
  parity and forks without a run.

---

## 5. Art: Chinese ink on xuan paper

### Direction from the references

- **Wu Guanzhong-style rooftops** (reference 5): heavy black ink masses, white space, small bright
  dabs of colour. The best fit for a *contemporary* Beijing neighbourhood: hutong roofs, washing
  lines, a shop front.
- **Xieyi flower painting** (reference 2): loose wet ink, a single bright accent (the dragonfly),
  red seal impressions. Use for the decorative edges.
- **Ink-shaded 3D world** (reference 3): proof that ink shading can work in real-time rendering.
  Use the technique, not the fantasy setting.
- **Watercolour board under blossom** (reference 4): the board as an object on a table in a scene,
  not a UI panel. Use the composition; avoid cherry blossom as a default motif.

### What each part looks like

| Part | Look | Notes |
|---|---|---|
| Paper | Warm xuan paper: fibres, slight mottling, deckled edges | One tiling texture + fibre normal map |
| Board | Drawn in brush strokes on a carved wooden table; holes as loose brush circles | Strokes from a brush library, not perfect vector circles |
| Your counters | Pine-soot ink discs, wet centre, dry-brush edge (飞白, flying white) | Circle |
| Rival's counters | Cinnabar (朱砂) seal-paste red, the same red as seal stamps | Circle with a different texture |
| **Stones** | **Seal impressions (印章):** a square chop stamped where the line was, in the owner's ink or cinnabar | Square shape, so stone reads without colour. Carved pattern abstract, or real characters after language review; no pseudo-Chinese |
| Steaming counter | Ink circle with rising steam strokes | Shape + animation, static in reduced motion |
| Background | Hutong shop at evening: grey-black roof masses, red lantern, bamboo steamers, a few colour dabs (indigo 花青, ochre 赭石) | Changes slightly each evening |
| Portraits | Xieyi figure studies, a few strokes each | Commissioned; current ones are placeholders |
| Motion | Ink blooms when a counter lands; a line "stamps" into stone | Short; off in reduced motion |

### Readability rules (non-negotiable)

- Texture lives on the edges and the background, never inside the cells where it could hide a
  counter.
- Every state has a distinct shape: empty ring, circle, square stone, steaming circle, locked
  column bar.
- Counters keep at least 3:1 contrast against the paper. High contrast mode switches to a flat
  render path: white paper, black and white shapes, thick outlines.
- All information is also in the HTML layer and speech.

### How to build it in Unity

1. Move from OnGUI to sprites in URP 2D, so the board, counters and effects can have shaders.
2. **Ink shader:** paper colour × (texture + edge darkening from a distance field + noise for
   flying white) + a bloom-out mask when a counter lands.
3. **Brush library:** scanned or commissioned real brush strokes (circles, bars, dots, seal
   borders) as a texture atlas. The board and UI frame are assembled from these strokes.
4. **Seal stamp effect:** when a line scores, a square stamp sprite presses down over each cell.
5. **Sourcing:** commission a Chinese ink artist for the brush library, background and portraits,
   with cultural review of the shop, food, signage and any characters. Generated placeholders are
   fine to prototype the shader, not to ship.

---

## 6. Order of work

| Step | Work | Done when |
|---|---|---|
| 1 | Rules decisions (§2); data-driven rules engine in C# shared by player and AI; EditMode tests | Every rule has a test, including double lines and five-in-a-row |
| 2 | Stronger AI with parity-aware evaluation; three tiers | Tier 3 beats tier 1 reliably; no illegal moves in 10,000 games |
| 3 | First strategy slice: Gong, Steamer and Ember, plus Chilli and Seal from the prototype; Regular, Rider, Chef; Courtyard board; a three-match run | Playtesters can say *why* they won or lost; scan effort measured |
| 4 | Ink art pass 1: URP 2D, paper, ink shader, seal stamps, placeholder strokes | Board readable in every display mode |
| 5 | Mason, Jade, Tea; recipes; route choice; Key moment replay | Players find combinations we didn't plan |
| 6 | Commissioned art and cultural review; remaining opponents and boards | Ready to set `hubs.switch` to true |

Each step keeps the hub page working with switches, and new choices are counted for scan effort.

---

## 7. Questions for you

1. Double lines: score both (recommended)?
2. Which three new chips should go in the first slice? Recommendation: **Gong, Steamer, Ember**.
3. Art: commission an artist, or prototype the shader with placeholder strokes first?
4. Tone: warm and cosy neighbourhood, or competitive night-market drama?
