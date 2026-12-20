# Vertical-slice scope

This is a small Unity rewrite, not a port of the complete browser prototype.

Implemented in source (awaiting a real Unity build):
- Seven columns by eight rows, gravity and alternating play.
- Four adjacent unscored counters solidify and score one line. First to two lines wins; if the board fills, higher score wins or equal scores draw. If a move creates multiple lines, only the first found line scores.
- An opponent that takes an immediate scoring move, otherwise blocks an immediate player line, otherwise prefers central available columns. It is not the browser prototype's deeper search AI.
- An illustrated Unity board and a separate HTML control layer for Web.

Not implemented: special chips, seals, shops, multiple opponents, run progression, other board sizes, profile saves, actual verified hub integration, offline sync, speech/scan settings bridge, full accessibility implementation, final art, animation, sound or cultural review.

The included background and opponent portrait are generated reference-guided placeholder artwork, not physically hand-painted. The board counter textures are procedural. The Kalam font is bundled under its SIL Open Font License in Assets/Resources/OFL-Kalam.txt.
