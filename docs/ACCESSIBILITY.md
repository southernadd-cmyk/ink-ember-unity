# Accessibility status — prototype, not a conformance claim

The Web template has ordinary HTML controls and a text state description separate from Unity's canvas. It offers initial automatic scanning (Enter selects, Space pauses), manual scanning (Space advances, Enter selects), keyboard mode, one-to-five-second scan intervals, optional browser speech, a board review dialog, high contrast, help and an explicit return action. This is a starting point, not a verified implementation of the two hubs' requirements.

Before hub integration or release, implement and test at least:

- The exact current shared settings, display, speech, keyboard-navigation and exit contracts of each host; origin and sender validation; standalone fallback.
- Profile-aware save contract and a clear storage policy. This slice has **no save**; do not advertise profile saves or offline support.
- Input-filter timing across key releases and transitions; proper chosen/auto parking, speech-wait with bounded recovery, narration dismissal without activation, settings inheritance, focus restoration and nested review context.
- All current switch-hub specification requirements on real hardware; screen-reader and keyboard tests; contrast, reflow, zoom and reduced-motion evaluation.
- Accessible equivalent of every feature added to Unity; no hidden mouse-only choices; confirmation of destructive actions.
- Test Unity Web load time, assets, iframe sandbox and browser memory on both actual hubs and representative devices.

The Unity canvas is treated as an image; HTML buttons and review text are the planned equivalent for the board. Speech synthesis is optional and not a screen-reader substitute. The browser wrapper and Unity message bridge have not been tested together in an actual Unity build.

References:
- https://github.com/southernadd-cmyk/switch/blob/main/accessibility.md
- https://github.com/southernadd-cmyk/switch/blob/main/docs/PROTOCOL.md
- https://github.com/NARBEHOUSE/Benny-s-Accessibility-Hub-2.0
