# Accessibility status — prototype, not a conformance claim

The Unity canvas draws the board; everything a player needs is in the HTML page around it
(`Assets/WebGLTemplates/InkAccessible/`). Unity reports every change to the page, and the page sends
column choices, pause, save restore and the scan highlight back.

## What the page does now (v0.2)

- **Switch scanning** from the Switch Game Hub's shared scanner (`scan-core.js`, also used by
  scp and Four in a Row): neutral stops, auto and manual scanning, Space Brake, parking (off,
  chosen, auto), Wait for Speech, per-key input filtering, act-on-release, hold-Space to step back.
- **Hub bridge** (`hub.js`): requests and accepts the Narbe scan and voice settings and the hub's
  display settings from the parent window at the expected origin only; sends changes made in
  Settings back; Exit sends `focusBackButton`.
- **Per-player saves** (`store.js`): the switch hub's profile save contract v1, so the manifest
  declares `profileSaves: 1`. Standalone uses `ink-ember-*` keys. Saved after every move; Continue
  restores the position into Unity.
- **One screen, no scrolling** above 760 × 420: the board on the left, choices on the right.
- The scan highlight is drawn on the Unity board too, round the highlighted column.
- The rival waits while the menu is open.
- Describe board (whole board) and Review a column (one column, bottom up), with stones named.
- High contrast, large text, clear-print headings and the hub's highlight colour.

## Still to do

- Physical switch, screen-reader and both live hubs: none tested yet.
- Benny's hub: not looked at.
- `keyboardNavigation` is not advertised; Tab and Enter work, but the hub's keyboard mode is not
  implemented.
- High contrast only greys the canvas; Unity has no high-contrast board yet.
- When one move makes two fours, Unity scores only the first it finds (open product question).
- The game must be on a public GitHub Pages site under the owner's account before the hub can list it.

References:
- https://github.com/southernadd-cmyk/switch/blob/main/accessibility.md
- https://github.com/southernadd-cmyk/switch/blob/main/docs/PROTOCOL.md
