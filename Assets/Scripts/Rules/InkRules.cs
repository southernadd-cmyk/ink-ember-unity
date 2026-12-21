// Ink & Ember rules engine. Plain C#, no UnityEngine, so the game, the rival AI, the page's words
// and the tests (RulesTests/) all use exactly the same rules.
//
// The board is Columns × Rows cells, index = row * Columns + col, row 0 at the bottom.
//
// Core rules (docs/IMPROVEMENT-PLAN.md §1–2):
// - Players alternate. A counter falls to the lowest empty cell of its column.
// - Four or more adjacent LIVE counters of one owner in a line score one line per direction. A move
//   that completes two separate lines scores both ("double line"). Every cell of a scored four turns
//   to stone: it stays, blocks, and can't score again.
// - If a line is longer than four, its owner chooses which four turn to stone (a pending choice);
//   the others stay live.
// - First to Target lines wins. A full board: more lines wins, equal is a draw.
//
// Chips (one per move, limited charges per match) and the Seal action change the opponent's next
// turn or the board; see ChipInfo below. All restrictions last exactly one opponent turn.
using System;
using System.Collections.Generic;
using System.Text;

namespace InkEmber.Rules
{
    public enum Side { None = 0, You = 1, Rival = 2 }
    public enum CellState { Empty = 0, Live = 1, Stone = 2, Steaming = 3, Wall = 4 }
    public enum Chip { Plain = 0, Sesame, Chilli, Spark, Brush, Gong, Steamer, Ember }
    public enum MoveKind { Drop, Seal, ChooseLine }

    public sealed class ChipInfo
    {
        public Chip Chip;
        public string Id, Name, Summary;
        public int Charges;        // per match; Plain is unlimited
        public ChipInfo(Chip chip, string id, string name, int charges, string summary)
        { Chip = chip; Id = id; Name = name; Charges = charges; Summary = summary; }
    }

    public static class Chips
    {
        public static readonly ChipInfo[] All =
        {
            new ChipInfo(Chip.Plain, "plain", "Plain", -1, "No extra effect."),
            new ChipInfo(Chip.Sesame, "sesame", "Sesame", 2, "Earns a coin if it ends up in a scoring line."),
            new ChipInfo(Chip.Chilli, "chilli", "Chilli", 1, "Locks a spot beside it: the opponent can't play there on their next turn."),
            new ChipInfo(Chip.Spark, "spark", "Spark", 1, "Locks its own spot: the opponent can't play on top of it on their next turn."),
            new ChipInfo(Chip.Brush, "brush", "Brush", 1, "Restores a used seal if it ends up in a scoring line."),
            new ChipInfo(Chip.Gong, "gong", "Gong", 1, "Order up! The opponent's next counter must go in this column."),
            new ChipInfo(Chip.Steamer, "steamer", "Steamer", 1, "Lands steaming: nobody's for a turn, then it turns into yours."),
            new ChipInfo(Chip.Ember, "ember", "Ember", 1, "Drop it onto one of your stones: that stone comes back to life."),
        };
        public static ChipInfo Get(Chip chip) { return All[(int)chip]; }
        public static bool TryParse(string id, out Chip chip)
        {
            foreach (var c in All) if (c.Id == id) { chip = c.Chip; return true; }
            chip = Chip.Plain; return false;
        }
    }

    public struct Cell
    {
        public Side Owner;
        public CellState State;
        public Chip Chip;
    }

    // What the last move changed on the board, in order, so the renderer can animate exactly that.
    public enum ChangeKind { Placed, Relit, Stoned, Steamed, Locked, Forced, Sealed, Ended }
    public sealed class Change
    {
        public ChangeKind Kind;
        public int Cell = -1;          // Placed, Relit, Steamed
        public int Column = -1;        // Locked, Forced, Sealed
        public Side Side;              // who placed, scored, sealed; Locked/Forced: who is restricted; Ended: the winner
        public Chip Chip;              // Placed
        public bool Steaming;          // Placed: landed steaming
        public int[] Line;             // Stoned: the four cells
    }

    public sealed class Move
    {
        public MoveKind Kind;
        public Chip Chip;
        public int Column = -1;   // Drop: the column. Seal: the column of the sealed stone.
        public int Target = -1;   // Drop with Chilli: the locked column. ChooseLine: the option index.

        public static Move Drop(Chip chip, int column, int target = -1) { return new Move { Kind = MoveKind.Drop, Chip = chip, Column = column, Target = target }; }
        public static Move Seal(int column) { return new Move { Kind = MoveKind.Seal, Column = column }; }
        public static Move Choose(int option) { return new Move { Kind = MoveKind.ChooseLine, Target = option }; }
        public bool Same(Move m) { return m != null && m.Kind == Kind && m.Chip == Chip && m.Column == Column && m.Target == Target; }
        public override string ToString() { return Kind + ":" + Chip + ":" + Column + ":" + Target; }
    }

    // A line waiting for its owner to pick which four turn to stone.
    public sealed class LineChoice
    {
        public List<int[]> Options = new List<int[]>();   // each option: 4 cell indices
    }

    public sealed class MatchState
    {
        // The board is a tower: Width × Depth spots, each Rows cells tall. A cell's index is
        // row * Columns + spot, with spot = y * Width + x and row 0 at the bottom. The flat board is a
        // tower one spot deep (7 × 1 × 8), so "column" and "spot" are the same thing there.
        public readonly int Columns, Rows, Target, Width, Depth;
        public bool IsTower { get { return Depth > 1; } }
        public Cell[] Cells;
        public Side Turn, First;
        public int[] Score = new int[3], Seals = new int[3], Coins = new int[3];
        public int[][] Charges = { new int[8], new int[8], new int[8] };   // [side][chip]
        public bool Ended;
        public Side Winner;                 // None with Ended = a draw
        public int LockedColumn = -1;       // locked for the side to move
        public int ForcedColumn = -1;       // forced for the side to move (Gong)
        public LineChoice Pending;          // the side to move must choose a line first
        public List<int[]> PendingLines = new List<int[]>();   // lines already decided this move, applied with the choice
        public Side PendingSide;
        public int LastColumn = -1, LastRow = -1;
        public Side LastSide;
        public List<string> Events = new List<string>();      // what the last move did, in words
        public List<Change> Changes = new List<Change>();     // ...and as changes to animate
        public bool Quiet;          // the AI's practice copies: skip the words and changes, which it never reads

        public MatchState(int columns = 7, int rows = 8, int target = 2) : this(columns, 1, rows, target, true) { }

        // A tower: width × depth spots, height cells tall.
        public MatchState(int width, int depth, int height, int target, bool _)
        {
            Width = width; Depth = depth; Columns = width * depth; Rows = height; Target = target;
            Cells = new Cell[Columns * Rows];
            Turn = First = Side.You;
        }
        public static MatchState Tower(int width, int depth, int height, int target) { return new MatchState(width, depth, height, target, true); }

        public static MatchState New(IDictionary<Chip, int> yourKit, IDictionary<Chip, int> rivalKit, Side first = Side.You,
            int columns = 7, int rows = 8, int target = 2, int seals = 1, int depth = 1)
        {
            var s = new MatchState(columns, depth, rows, target, true) { Turn = first, First = first };
            if (yourKit != null) foreach (var kv in yourKit) s.Charges[1][(int)kv.Key] = kv.Value;
            if (rivalKit != null) foreach (var kv in rivalKit) s.Charges[2][(int)kv.Key] = kv.Value;
            s.Seals[1] = seals;
            return s;
        }

        public MatchState Clone()
        {
            var c = new MatchState(Width, Depth, Rows, Target, true)
            {
                Cells = (Cell[])Cells.Clone(), Turn = Turn, First = First, Ended = Ended, Winner = Winner, Quiet = Quiet,
                LockedColumn = LockedColumn, ForcedColumn = ForcedColumn, PendingSide = PendingSide,
                LastColumn = LastColumn, LastRow = LastRow, LastSide = LastSide,
                Score = (int[])Score.Clone(), Seals = (int[])Seals.Clone(), Coins = (int[])Coins.Clone(),
                Charges = new[] { (int[])Charges[0].Clone(), (int[])Charges[1].Clone(), (int[])Charges[2].Clone() },
            };
            if (Pending != null) { c.Pending = new LineChoice(); foreach (var o in Pending.Options) c.Pending.Options.Add((int[])o.Clone()); }
            foreach (var l in PendingLines) c.PendingLines.Add((int[])l.Clone());
            c.runQueue = new List<int[]>(); foreach (var r in runQueue) c.runQueue.Add((int[])r.Clone());
            c.runNew = new List<int>(runNew);
            c.resolving = resolving; c.stage = stage; c.pendingLock = pendingLock; c.pendingForce = pendingForce;
            return c;
        }

        public static Side Other(Side s) { return s == Side.You ? Side.Rival : Side.You; }
        public int Index(int col, int row) { return row * Columns + col; }
        public Cell At(int col, int row) { return Cells[row * Columns + col]; }
        public int Landing(int col)
        {
            for (int r = 0; r < Rows; r++) if (Cells[Index(col, r)].State == CellState.Empty) return r;
            return -1;
        }
        public bool Full() { for (int c = 0; c < Columns; c++) if (Landing(c) >= 0) return false; return true; }

        // ── Legal moves ──────────────────────────────────────────
        // Columns the side to move may drop into at all (room, lock, Gong).
        public bool ColumnOpen(int col)
        {
            if (col < 0 || col >= Columns || Landing(col) < 0) return false;
            if (ForcedColumn >= 0 && Landing(ForcedColumn) >= 0) return col == ForcedColumn;
            return col != LockedColumn;
        }

        // ── Hints, for reading a tower without seeing it ─────────
        // Spots where `side`, dropping a plain counter now, completes a four. Locks are ignored: the page
        // says separately whether a spot is open.
        public List<int> LineSpots(Side side)
        {
            var spots = new List<int>();
            if (Ended) return spots;
            for (int spot = 0; spot < Columns; spot++)
            {
                int row = Landing(spot);
                if (row >= 0 && CompletesLine(side, Index(spot, row))) spots.Add(spot);
            }
            return spots;
        }

        // Spots where a counter from `side` would hand the other side a line in the space just above it.
        public List<int> GiftSpots(Side side)
        {
            var spots = new List<int>();
            if (Ended) return spots;
            for (int spot = 0; spot < Columns; spot++)
            {
                int row = Landing(spot);
                if (row < 0 || row + 1 >= Rows) continue;
                int i = Index(spot, row);
                Cell saved = Cells[i];
                Cells[i] = new Cell { Owner = side, State = CellState.Live };
                bool gift = CompletesLine(Other(side), Index(spot, row + 1));
                Cells[i] = saved;
                if (gift) spots.Add(spot);
            }
            return spots;
        }

        bool CompletesLine(Side side, int cell)
        {
            Cell saved = Cells[cell];
            Cells[cell] = new Cell { Owner = side, State = CellState.Live };
            bool yes = FindRuns(side, new[] { cell }).Count > 0;
            Cells[cell] = saved;
            return yes;
        }

        // Spots next to a spot on the same tray (left, right, front, back), in a fixed order.
        public List<int> Neighbours(int spot)
        {
            int x = spot % Width, y = spot / Width;
            var n = new List<int>();
            if (x > 0) n.Add(spot - 1);
            if (x + 1 < Width) n.Add(spot + 1);
            if (y > 0) n.Add(spot - Width);
            if (y + 1 < Depth) n.Add(spot + Width);
            return n;
        }

        public bool HasCharge(Side side, Chip chip) { return chip == Chip.Plain || Charges[(int)side][(int)chip] > 0; }

        // Would the opponent still have somewhere to play if `col` were locked for them, after our
        // counter lands in `dropped` (-1 for none)?
        bool LeavesOpponentAMove(int col, int dropped)
        {
            for (int c = 0; c < Columns; c++)
            {
                if (c == col) continue;
                int room = 0;
                for (int r = 0; r < Rows; r++) if (Cells[Index(c, r)].State == CellState.Empty) room++;
                if (c == dropped) room--;
                if (room > 0) return true;
            }
            return false;
        }

        public List<Move> LegalMoves()
        {
            var moves = new List<Move>();
            if (Ended) return moves;
            if (Pending != null) { for (int i = 0; i < Pending.Options.Count; i++) moves.Add(Move.Choose(i)); return moves; }
            int s = (int)Turn;
            foreach (var info in Chips.All)
            {
                if (!HasCharge(Turn, info.Chip)) continue;
                for (int col = 0; col < Columns; col++)
                {
                    if (!ColumnOpen(col)) continue;
                    int row = Landing(col);
                    switch (info.Chip)
                    {
                        case Chip.Chilli:
                            foreach (int t in Neighbours(col))
                                if (Landing(t) >= 0 && LeavesOpponentAMove(t, col)) moves.Add(Move.Drop(Chip.Chilli, col, t));
                            break;
                        case Chip.Spark:
                            if (row + 1 < Rows && LeavesOpponentAMove(col, col)) moves.Add(Move.Drop(Chip.Spark, col));
                            break;
                        case Chip.Gong:
                            if (row + 1 < Rows && !GongGivesFreeLine(col)) moves.Add(Move.Drop(Chip.Gong, col));
                            break;
                        case Chip.Ember:
                            if (row > 0) { var below = At(col, row - 1); if (below.State == CellState.Stone && below.Owner == Turn) moves.Add(Move.Drop(Chip.Ember, col)); }
                            break;
                        default:
                            moves.Add(Move.Drop(info.Chip, col));
                            break;
                    }
                }
            }
            if (Seals[s] > 0)
                for (int col = 0; col < Columns; col++)
                {
                    bool mine = false;
                    for (int r = 0; r < Rows; r++) { var c = At(col, r); if (c.State == CellState.Stone && c.Owner == Turn) mine = true; }
                    if (mine && Landing(col) >= 0 && LeavesOpponentAMove(col, -1)) moves.Add(Move.Seal(col));
                }
            // A forced or locked turn can still be left with nothing (a steaming counter filled the
            // column): then the restriction is lifted.
            if (moves.Count == 0 && !Full() && (ForcedColumn >= 0 || LockedColumn >= 0))
            {
                var free = Clone(); free.ForcedColumn = -1; free.LockedColumn = -1;
                return free.LegalMoves();
            }
            return moves;
        }

        // Plain drops and line choices only: what the AI considers below the first move. The same as
        // filtering LegalMoves(), without working out every chip (the Gong check copies the board).
        public List<Move> PlainMoves()
        {
            var moves = new List<Move>();
            if (Ended) return moves;
            if (Pending != null) { for (int i = 0; i < Pending.Options.Count; i++) moves.Add(Move.Choose(i)); return moves; }
            for (int spot = 0; spot < Columns; spot++) if (ColumnOpen(spot)) moves.Add(Move.Drop(Chip.Plain, spot));
            if (moves.Count == 0 && !Full())
                for (int spot = 0; spot < Columns; spot++) if (Landing(spot) >= 0) moves.Add(Move.Drop(Chip.Plain, spot));
            return moves;
        }

        // Gong can't be used to force the opponent into handing you a line in the cell above.
        bool GongGivesFreeLine(int col)
        {
            var t = Clone();
            int r = t.Landing(col);
            t.Cells[t.Index(col, r)] = new Cell { Owner = Turn, State = CellState.Live };
            int r2 = r + 1;
            if (r2 + 1 >= Rows) return false;
            t.Cells[t.Index(col, r2)] = new Cell { Owner = Other(Turn), State = CellState.Live };
            t.Cells[t.Index(col, r2 + 1)] = new Cell { Owner = Turn, State = CellState.Live };
            return t.FindRuns(Turn, new[] { t.Index(col, r2 + 1) }).Count > 0;
        }

        public bool IsLegal(Move m)
        {
            foreach (var x in LegalMoves()) if (x.Same(m)) return true;
            return false;
        }

        // ── Playing a move ───────────────────────────────────────
        // check: false only for moves just taken from LegalMoves() (the AI's search).
        public bool Apply(Move m, bool check = true)
        {
            if (check && !IsLegal(m)) return false;
            Events.Clear();
            Changes.Clear();
            Side me = Turn, them = Other(Turn);
            if (m.Kind == MoveKind.ChooseLine)
            {
                PendingLines.Add(Pending.Options[m.Target]);
                Pending = null;
                ContinueResolution();
                return true;
            }
            // Restrictions on this side end with this move.
            LockedColumn = -1; ForcedColumn = -1;
            int nextLock = -1, nextForce = -1;
            if (m.Kind == MoveKind.Seal)
            {
                Seals[(int)me]--;
                nextLock = m.Column;
                if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Sealed, Column = m.Column, Side = me });
                if (!Quiet) Events.Add(Name(me) + " sealed a stone in " + SpotName(m.Column) + ": it is locked for " + NextTurn(them) + ".");
                EndTurn(me, nextLock, -1);
                return true;
            }
            if (m.Chip != Chip.Plain) Charges[(int)me][(int)m.Chip]--;
            int row = Landing(m.Column);
            var newCells = new List<int>();
            if (m.Chip == Chip.Steamer)
            {
                Cells[Index(m.Column, row)] = new Cell { Owner = me, State = CellState.Steaming, Chip = Chip.Steamer };
                if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Placed, Cell = Index(m.Column, row), Side = me, Chip = Chip.Steamer, Steaming = true });
                if (!Quiet) Events.Add(Name(me) + " dropped a steaming counter in " + CellName(Index(m.Column, row)) + ". It turns into " + Possessive(me) + " after " + NextTurn(them) + ".");
            }
            else
            {
                Cells[Index(m.Column, row)] = new Cell { Owner = me, State = CellState.Live, Chip = m.Chip };
                newCells.Add(Index(m.Column, row));
                if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Placed, Cell = Index(m.Column, row), Side = me, Chip = m.Chip });
                if (!Quiet) Events.Add(Name(me) + " placed " + (m.Chip == Chip.Plain ? "a counter" : "a " + Chips.Get(m.Chip).Name + " counter") + " in " + CellName(Index(m.Column, row)) + ".");
            }
            LastColumn = m.Column; LastRow = row; LastSide = me;
            switch (m.Chip)
            {
                case Chip.Ember:
                    int below = Index(m.Column, row - 1);
                    Cells[below].State = CellState.Live;
                    newCells.Add(below);
                    if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Relit, Cell = below, Side = me });
                    if (!Quiet) Events.Add("The stone under it comes back to life.");
                    break;
                case Chip.Chilli:
                    nextLock = m.Target;
                    if (!Quiet) Events.Add(Cap(SpotName(m.Target)) + " is locked for " + NextTurn(them) + ".");
                    break;
                case Chip.Spark:
                    nextLock = m.Column;
                    if (!Quiet) Events.Add(Cap(SpotName(m.Column)) + " is locked for " + NextTurn(them) + ".");
                    break;
                case Chip.Gong:
                    nextForce = m.Column;
                    if (!Quiet) Events.Add("Order up! " + Name(them) + " must play in " + SpotName(m.Column) + " next turn.");
                    break;
            }
            pendingLock = nextLock; pendingForce = nextForce;
            StartLines(me, newCells);
            return true;
        }

        // ── Resolving lines, then handing over the turn ─────────────
        // A move (or the start of a turn, when steaming counters turn) can make lines. Fours are
        // decided at once; a longer line waits for its owner's ChooseLine. Then the lines score and
        // turn to stone, and the turn moves on.
        enum Stage { Move, Steam }
        Stage stage;
        Side resolving;
        int pendingLock = -1, pendingForce = -1;
        List<int[]> runQueue = new List<int[]>();
        List<int> runNew = new List<int>();

        void StartLines(Side side, List<int> newCells) { BeginResolution(side, newCells, Stage.Move); }

        void BeginResolution(Side side, List<int> newCells, Stage st)
        {
            resolving = side; stage = st;
            runNew = newCells;
            runQueue = FindRuns(side, newCells);
            PendingLines.Clear();
            PendingSide = side;
            ContinueResolution();
        }

        void ContinueResolution()
        {
            while (runQueue.Count > 0)
            {
                int[] run = runQueue[0];
                runQueue.RemoveAt(0);
                var options = new List<int[]>();
                for (int i = 0; i + 4 <= run.Length; i++)
                {
                    var w = new int[4];
                    Array.Copy(run, i, w, 0, 4);
                    foreach (int x in w) if (runNew.Contains(x)) { options.Add(w); break; }
                }
                if (options.Count == 1) PendingLines.Add(options[0]);
                else if (options.Count > 1)
                {
                    Pending = new LineChoice { Options = options };
                    Turn = resolving;
                    if (!Quiet) Events.Add(Name(resolving) + (resolving == Side.You ? " have" : " has") + " a line of " + run.Length + ". " +
                        (resolving == Side.You ? "Choose" : "The rival chooses") + " which four turn to stone.");
                    return;
                }
            }
            ScoreLines(resolving);
            if (stage == Stage.Move) EndTurn(resolving);
            else AfterTurnStart();
        }

        void ScoreLines(Side side)
        {
            var scored = new List<int[]>(PendingLines);
            PendingLines.Clear();
            foreach (var line in scored)
            {
                foreach (int i in line)
                {
                    if (Cells[i].Chip == Chip.Sesame && Cells[i].State == CellState.Live) { Coins[(int)side]++; if (!Quiet) Events.Add("Sesame: a coin."); }
                    if (Cells[i].Chip == Chip.Brush && Cells[i].State == CellState.Live && Seals[(int)side] < 1) { Seals[(int)side] = 1; if (!Quiet) Events.Add("Brush: a seal is restored."); }
                }
                foreach (int i in line) Cells[i].State = CellState.Stone;
                if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Stoned, Line = (int[])line.Clone(), Side = side });
                Score[(int)side]++;
            }
            if (scored.Count == 1) if (!Quiet) Events.Add(Name(side) + " scored a line, " + LineWords(scored[0]) + ". It turns to stone.");
            if (scored.Count > 1) if (!Quiet) Events.Add("Double line! " + Name(side) + " scored " + scored.Count + " lines at once. They turn to stone.");
        }

        // The mover's restrictions on the opponent take effect, and the opponent's steaming counters
        // turn into theirs (which may score).
        void EndTurn(Side side) { EndTurn(side, pendingLock, pendingForce); }
        void EndTurn(Side side, int lockForThem, int forceForThem)
        {
            pendingLock = pendingForce = -1;
            if (CheckEnd()) return;
            Turn = Other(side);
            LockedColumn = lockForThem; ForcedColumn = forceForThem;
            if (lockForThem >= 0) if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Locked, Column = lockForThem, Side = Turn });
            if (forceForThem >= 0) if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Forced, Column = forceForThem, Side = Turn });
            var steam = new List<int>();
            for (int i = 0; i < Cells.Length; i++)
                if (Cells[i].State == CellState.Steaming && Cells[i].Owner == Turn)
                {
                    Cells[i].State = CellState.Live; steam.Add(i);
                    if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Steamed, Cell = i, Side = Turn });
                }
            if (steam.Count > 0)
            {
                if (!Quiet) Events.Add(steam.Count == 1 ? "A steaming counter turned into " + Possessive(Turn) + "." : steam.Count + " steaming counters turned into " + Possessive(Turn) + ".");
                BeginResolution(Turn, steam, Stage.Steam);
                return;
            }
            AfterTurnStart();
        }

        void AfterTurnStart()
        {
            if (CheckEnd()) return;
            if (LegalMoves().Count == 0) CheckEnd(true);
        }

        bool CheckEnd(bool force = false)
        {
            if (Score[1] >= Target || Score[2] >= Target || Full() || force)
            {
                Ended = true;
                Winner = Score[1] > Score[2] ? Side.You : Score[2] > Score[1] ? Side.Rival : Side.None;
                Pending = null;
                if (!Quiet) Changes.Add(new Change { Kind = ChangeKind.Ended, Side = Winner });
                if (!Quiet) Events.Add(Winner == Side.You ? "You win the match." : Winner == Side.Rival ? "The rival wins the match." : "The match is a draw.");
                return true;
            }
            return false;
        }

        // Maximal runs (length ≥ 4) of `side`'s live cells through any of `through`, one per direction.
        public List<int[]> FindRuns(Side side, IEnumerable<int> through)
        {
            var runs = new List<int[]>();
            var seen = new HashSet<string>();
            foreach (int start in through)
            {
                int x0 = start % Columns % Width, y0 = start % Columns / Width, z0 = start / Columns;
                for (int d = 0; d < Directions.Length; d++)
                {
                    int dx = Directions[d][0], dy = Directions[d][1], dz = Directions[d][2];
                    if (Depth == 1 && dy != 0) continue;
                    int x = x0, y = y0, z = z0;
                    while (Mine(side, x - dx, y - dy, z - dz)) { x -= dx; y -= dy; z -= dz; }
                    var run = new List<int>();
                    while (Mine(side, x, y, z)) { run.Add(CellAt(x, y, z)); x += dx; y += dy; z += dz; }
                    if (run.Count >= 4 && seen.Add(d + ":" + run[0])) runs.Add(run.ToArray());
                }
            }
            return runs;
        }

        // The 13 directions a line can run in a tower (one of each opposite pair): 3 straight, 6 flat
        // diagonals, 4 through the tower's corners. On the flat board only 4 of them exist.
        public static readonly int[][] Directions = BuildDirections();
        static int[][] BuildDirections()
        {
            var list = new List<int[]>();
            for (int dz = 0; dz <= 1; dz++)
                for (int dy = -1; dy <= 1; dy++)
                    for (int dx = -1; dx <= 1; dx++)
                    {
                        if (dx == 0 && dy == 0 && dz == 0) continue;
                        // keep one of each opposite pair
                        if (dz == 0 && (dy < 0 || (dy == 0 && dx < 0))) continue;
                        list.Add(new[] { dx, dy, dz });
                    }
            return list.ToArray();
        }

        public int CellAt(int x, int y, int z) { return z * Columns + y * Width + x; }
        bool Mine(Side side, int x, int y, int z)
        {
            if (x < 0 || x >= Width || y < 0 || y >= Depth || z < 0 || z >= Rows) return false;
            var cell = Cells[CellAt(x, y, z)];
            return cell.State == CellState.Live && cell.Owner == side;
        }

        // Every possible four on this board (cell indices), for the AI's evaluation. Cached per shape.
        static readonly Dictionary<string, int[][]> windowCache = new Dictionary<string, int[][]>();
        public int[][] Windows()
        {
            string key = Width + "x" + Depth + "x" + Rows;
            int[][] w;
            lock (windowCache)
            {
                if (windowCache.TryGetValue(key, out w)) return w;
                var list = new List<int[]>();
                foreach (var d in Directions)
                {
                    if (Depth == 1 && d[1] != 0) continue;
                    for (int z = 0; z < Rows; z++)
                        for (int y = 0; y < Depth; y++)
                            for (int x = 0; x < Width; x++)
                            {
                                int ex = x + 3 * d[0], ey = y + 3 * d[1], ez = z + 3 * d[2];
                                if (ex < 0 || ex >= Width || ey < 0 || ey >= Depth || ez < 0 || ez >= Rows) continue;
                                var cells = new int[4];
                                for (int k = 0; k < 4; k++) cells[k] = CellAt(x + k * d[0], y + k * d[1], z + k * d[2]);
                                list.Add(cells);
                            }
                }
                w = list.ToArray();
                windowCache[key] = w;
            }
            return w;
        }

        // ── Words ────────────────────────────────────────────────
        public static string Name(Side s, bool lower = false) { return s == Side.You ? (lower ? "you" : "You") : (lower ? "the rival" : "The rival"); }
        public static string NextTurn(Side s) { return s == Side.You ? "your next turn" : "the rival's next turn"; }
        public static string Possessive(Side s) { return s == Side.You ? "yours" : "the rival's"; }

        // Spots in a tower are named like a map: a letter for the row from the front (A, B, …) and a number
        // from the left, so "B3". On the flat board a spot is a column. Layers are trays in a tower.
        public string SpotName(int spot)
        {
            if (!IsTower) return "column " + (spot + 1);
            return "spot " + (char)('A' + spot / Width) + (spot % Width + 1);
        }
        public string LayerName(int row) { return (IsTower ? "floor " : "row ") + (row + 1); }
        public string CellName(int cell) { return SpotName(cell % Columns) + ", " + LayerName(cell / Columns); }
        static string Cap(string s) { return s.Length == 0 ? s : char.ToUpperInvariant(s[0]) + s.Substring(1); }

        public string LineWords(int[] cells)
        {
            int a = cells[0], b = cells[cells.Length - 1];
            int s0 = a % Columns, r0 = a / Columns, s1 = b % Columns, r1 = b / Columns;
            if (!IsTower)
            {
                if (r0 == r1) return "across row " + (r0 + 1) + ", columns " + (Math.Min(s0, s1) + 1) + " to " + (Math.Max(s0, s1) + 1);
                if (s0 == s1) return "up column " + (s0 + 1) + ", rows " + (r0 + 1) + " to " + (r1 + 1);
                return "diagonally from column " + (s0 + 1) + " row " + (r0 + 1) + " to column " + (s1 + 1) + " row " + (r1 + 1);
            }
            string from = SpotName(s0).Substring(5), to = SpotName(s1).Substring(5);
            if (r0 == r1) return "across " + LayerName(r0) + ", " + from + " to " + to;
            if (s0 == s1) return "up the " + from + " stack, floors " + (r0 + 1) + " to " + (r1 + 1);
            return "through the tower, from " + from + " on floor " + (r0 + 1) + " to " + to + " on floor " + (r1 + 1);
        }

        public string EventWords() { var sb = new StringBuilder(); foreach (var e in Events) { if (sb.Length > 0) sb.Append(' '); sb.Append(e); } return sb.ToString(); }

        // ── Saving ───────────────────────────────────────────────
        // A compact text form for the page to keep:
        // "v2|width|depth|rows|target|turn|first|score1,score2|seals|coins|charges|lock|force|cells".
        // v1 (the flat board, before towers) had no depth and still loads.
        // Pending choices are never saved: the page saves only at the start of a side's turn.
        public string Save()
        {
            var sb = new StringBuilder("v2|");
            sb.Append(Width).Append('|').Append(Depth).Append('|').Append(Rows).Append('|').Append(Target).Append('|').Append((int)Turn).Append('|').Append((int)First).Append('|');
            sb.Append(Score[1]).Append(',').Append(Score[2]).Append('|').Append(Seals[1]).Append(',').Append(Seals[2]).Append('|');
            sb.Append(Coins[1]).Append(',').Append(Coins[2]).Append('|');
            for (int s = 1; s <= 2; s++) { if (s == 2) sb.Append(';'); for (int k = 0; k < 8; k++) { if (k > 0) sb.Append(','); sb.Append(Charges[s][k]); } }
            sb.Append('|').Append(LockedColumn).Append('|').Append(ForcedColumn).Append('|');
            foreach (var c in Cells) sb.Append((int)c.Owner).Append((int)c.State).Append((int)c.Chip);
            return sb.ToString();
        }

        // Returns null for anything that isn't a legal, in-progress position.
        public static MatchState Load(string text)
        {
            try
            {
                var parts = new List<string>(text.Split('|'));
                if (parts.Count == 13 && parts[0] == "v1") parts.Insert(2, "1");    // flat: one spot deep
                else if (parts.Count != 14 || parts[0] != "v2") return null;
                parts.RemoveAt(0);
                parts.Insert(0, "v");
                int width = int.Parse(parts[1]), depth = int.Parse(parts[2]);
                parts.RemoveAt(2);
                var p = parts.ToArray();   // from here the fields line up with v1's
                int rows = int.Parse(p[2]), target = int.Parse(p[3]);
                if (width < 4 || width > 9 || depth < 1 || depth > 6 || rows < 4 || rows > 10 || target < 1 || target > 5) return null;
                int cols = width * depth;
                var s = new MatchState(width, depth, rows, target, true)
                {
                    Turn = (Side)int.Parse(p[4]), First = (Side)int.Parse(p[5]),
                    LockedColumn = int.Parse(p[10]), ForcedColumn = int.Parse(p[11]),
                };
                if (s.Turn != Side.You && s.Turn != Side.Rival || s.First != Side.You && s.First != Side.Rival) return null;
                if (s.LockedColumn < -1 || s.LockedColumn >= cols || s.ForcedColumn < -1 || s.ForcedColumn >= cols) return null;
                int[] Pair(string x) { var a = x.Split(','); return new[] { 0, int.Parse(a[0]), int.Parse(a[1]) }; }
                s.Score = Pair(p[6]); s.Seals = Pair(p[7]); s.Coins = Pair(p[8]);
                var ch = p[9].Split(';');
                for (int side = 1; side <= 2; side++)
                {
                    var a = ch[side - 1].Split(',');
                    if (a.Length != 8) return null;
                    for (int k = 0; k < 8; k++) { s.Charges[side][k] = int.Parse(a[k]); if (s.Charges[side][k] < 0 || s.Charges[side][k] > 9) return null; }
                }
                for (int i = 1; i <= 2; i++) if (s.Score[i] < 0 || s.Score[i] >= target || s.Seals[i] < 0 || s.Seals[i] > 3 || s.Coins[i] < 0) return null;
                if (p[12].Length != cols * rows * 3) return null;
                for (int i = 0; i < cols * rows; i++)
                {
                    var o = (Side)(p[12][i * 3] - '0'); var st = (CellState)(p[12][i * 3 + 1] - '0'); var cp = (Chip)(p[12][i * 3 + 2] - '0');
                    if ((int)o < 0 || (int)o > 2 || (int)st < 0 || (int)st > 4 || (int)cp < 0 || (int)cp > 7) return null;
                    bool ownerless = st == CellState.Empty || st == CellState.Wall;
                    if (ownerless != (o == Side.None)) return null;
                    s.Cells[i] = new Cell { Owner = o, State = st, Chip = cp };
                }
                // Gravity: nothing floats above an empty cell.
                for (int c = 0; c < cols; c++)
                {
                    bool gap = false;
                    for (int r = 0; r < rows; r++)
                    {
                        bool empty = s.Cells[s.Index(c, r)].State == CellState.Empty;
                        if (empty) gap = true; else if (gap) return null;
                    }
                }
                if (s.Full()) return null;
                return s;
            }
            catch (Exception) { return null; }
        }
    }
}
