// Tests for the Ink & Ember rules engine and rival AI. Run: dotnet run --project RulesTests
using System;
using System.Collections.Generic;
using System.Diagnostics;
using InkEmber.Rules;

static class Program
{
    static int passed, failed;

    static void Test(string name, Action body)
    {
        try { body(); passed++; Console.WriteLine("  ok  " + name); }
        catch (Exception e) { failed++; Console.WriteLine("FAIL  " + name + "\n      " + e.Message); }
    }
    static void Is(bool ok, string message) { if (!ok) throw new Exception(message); }
    static void Eq<T>(T actual, T expected, string what) { if (!Equals(actual, expected)) throw new Exception(what + ": expected " + expected + ", got " + actual); }

    // A board from rows written top to bottom, resting on the floor (up to 8 rows of 7). '.' empty, 'y'/'r' live counters,
    // 'Y'/'R' stones, 's'/'t' steaming (yours/rival's), '#' wall.
    static MatchState Board(Side turn, params string[] rowsTopDown)
    {
        var s = MatchState.New(null, null, Side.You);
        s.Turn = turn;
        for (int i = 0; i < rowsTopDown.Length; i++)
        {
            int r = rowsTopDown.Length - 1 - i;   // the picture sits on the floor of the board
            for (int c = 0; c < s.Columns; c++)
            {
                char ch = rowsTopDown[i][c];
                var cell = new Cell();
                switch (ch)
                {
                    case 'y': cell = new Cell { Owner = Side.You, State = CellState.Live }; break;
                    case 'r': cell = new Cell { Owner = Side.Rival, State = CellState.Live }; break;
                    case 'Y': cell = new Cell { Owner = Side.You, State = CellState.Stone }; break;
                    case 'R': cell = new Cell { Owner = Side.Rival, State = CellState.Stone }; break;
                    case 's': cell = new Cell { Owner = Side.You, State = CellState.Steaming, Chip = Chip.Steamer }; break;
                    case 't': cell = new Cell { Owner = Side.Rival, State = CellState.Steaming, Chip = Chip.Steamer }; break;
                    case '#': cell = new Cell { State = CellState.Wall }; break;
                }
                s.Cells[s.Index(c, r)] = cell;
            }
        }
        return s;
    }
    static void Play(MatchState s, Move m) { Is(s.Apply(m), "move should be legal: " + m); }
    static void Give(MatchState s, Side side, Chip chip, int n = 1) { s.Charges[(int)side][(int)chip] = n; }
    static int CountMoves(MatchState s, Func<Move, bool> f) { int n = 0; foreach (var m in s.LegalMoves()) if (f(m)) n++; return n; }

    // 120 games, alternating who starts: `a` must win at least twice as often as `b`. Measured ratios sit
    // around 2.6 to 3.5 to 1 and a 40-game sample swings widely, so the bar is "clearly stronger".
    static void Duel(string name, RivalStyle a, RivalStyle b, int size = 0, int games = 120)
    {
        Test(name, () =>
        {
            var rng = new Random(11);
            int wa = 0, wb = 0; long slowest = 0;
            for (int g = 0; g < games; g++)
            {
                var s = size == 0 ? MatchState.New(null, null, g % 2 == 0 ? Side.You : Side.Rival)
                    : MatchState.New(null, null, g % 2 == 0 ? Side.You : Side.Rival, size, size, size == 4 ? 2 : 3, 1, size);
                while (!s.Ended)
                {
                    var sw = Stopwatch.StartNew();
                    var m = InkAI.Choose(s, s.Turn == Side.You ? a : b, rng);
                    slowest = Math.Max(slowest, sw.ElapsedMilliseconds);
                    s.Apply(m);
                }
                if (s.Winner == Side.You) wa++; else if (s.Winner == Side.Rival) wb++;
            }
            Console.WriteLine("      (" + wa + " wins, " + wb + " losses, " + (games - wa - wb) + " draws; slowest move " + slowest + " ms)");
            Is(wa >= 2 * wb, wa + " wins to " + wb);
            Is(slowest < 400, "slowest move " + slowest + " ms");
        });
    }

    static void Put(MatchState s, int x, int y, int z, Side side, CellState state = CellState.Live)
    {
        s.Cells[s.CellAt(x, y, z)] = new Cell { Owner = side, State = state };
    }
    // Fill everything below (x, y, z) in that stack so the tower obeys gravity, alternating owners.
    static void Under(MatchState s, int x, int y, int z, Side first = Side.Rival)
    {
        for (int k = 0; k < z; k++) if (s.Cells[s.CellAt(x, y, k)].State == CellState.Empty) Put(s, x, y, k, k % 2 == 0 ? first : MatchState.Other(first));
    }

    // `dotnet run -- puzzles`: play quick games and print positions that are a forced line in exactly
    // 1, 2 or 3 moves with one answer, as InkPuzzles cell strings to choose from.
    static void FindPuzzles()
    {
        var rng = new Random(2026);
        var found = new Dictionary<int, int>();
        for (int game = 0; game < 4000 && (found.GetValueOrDefault(1) < 6 || found.GetValueOrDefault(2) < 6 || found.GetValueOrDefault(3) < 4); game++)
        {
            var s = MatchState.New(null, null, Side.You, 4, 4, 1, 0, 4);
            s.Quiet = true;
            while (!s.Ended)
            {
                var legal = s.LegalMoves();
                if (legal.Count == 0) break;
                if (s.Turn == Side.You && s.Pending == null)
                {
                    int count = 0; foreach (var c in s.Cells) if (c.State != CellState.Empty) count++;
                    for (int n = 3; n >= 1; n--)
                    {
                        if (found.GetValueOrDefault(n) >= (n == 3 ? 4 : 6) || count < 6 + 2 * n) continue;
                        if (n > 1 && InkPuzzles.ForcedWin(s, n - 1)) continue;
                        var sols = InkPuzzles.ForcedWin(s, n) ? InkPuzzles.Solutions(s, n) : null;
                        if (sols == null || sols.Count != 1) continue;
                        var t = s.Clone(); t.Quiet = false; t.Apply(sols[0]);
                        var sb = new System.Text.StringBuilder();
                        foreach (var c in s.Cells) sb.Append(c.State == CellState.Empty ? '.' : c.Owner == Side.You ? (c.State == CellState.Stone ? 'Y' : 'y') : (c.State == CellState.Stone ? 'R' : 'r'));
                        Console.WriteLine(n + " " + sb + " " + s.SpotName(sols[0].Column) + " | " + t.EventWords());
                        found[n] = found.GetValueOrDefault(n) + 1;
                        break;
                    }
                }
                Move m = rng.NextDouble() < 0.35 ? legal[rng.Next(legal.Count)] : InkAI.Choose(s, RivalStyle.Regular, rng);
                if (!s.Apply(m)) break;
            }
        }
    }

    // Two-move puzzles that need a chip: a forced win in 2 with one charge of `chip`, none without it,
    // one answer, and the answer uses the chip. Sparse positions first, so the lesson is easy to see.
    static void FindChipPuzzles(Chip chip)
    {
        var rng = new Random(chip == Chip.Spark ? 77 : 78);
        int shown = 0;
        for (int game = 0; game < 6000 && shown < 6; game++)
        {
            var s = MatchState.New(null, null, Side.You, 4, 4, 1, 0, 4);
            s.Quiet = true;
            int stop = 8 + rng.Next(14);
            for (int k = 0; k < stop && !s.Ended; k++)
            {
                var legal = s.LegalMoves(); if (legal.Count == 0) break;
                Move m = rng.NextDouble() < 0.5 ? legal[rng.Next(legal.Count)] : InkAI.Choose(s, RivalStyle.Regular, rng);
                if (!s.Apply(m)) break;
            }
            if (s.Ended || s.Turn != Side.You || s.Pending != null || s.Score[1] + s.Score[2] > 0) continue;
            for (int c = 0; c < 8; c++) { s.Charges[1][c] = 0; s.Charges[2][c] = 0; }
            if (InkPuzzles.ForcedWin(s, 2)) continue;                    // plain counters must not be enough
            var t = s.Clone(); t.Charges[1][(int)chip] = 1;
            if (InkPuzzles.ForcedWin(t, 1) || !InkPuzzles.ForcedWin(t, 2)) continue;
            var sols = InkPuzzles.Solutions(t, 2);
            if (sols.Count != 1 || sols[0].Chip != chip) continue;
            var sb = new System.Text.StringBuilder();
            int count = 0;
            foreach (var c in s.Cells) { if (c.State != CellState.Empty) count++; sb.Append(c.State == CellState.Empty ? '.' : c.Owner == Side.You ? (c.State == CellState.Stone ? 'Y' : 'y') : (c.State == CellState.Stone ? 'R' : 'r')); }
            var u = t.Clone(); u.Quiet = false; u.Apply(sols[0]);
            Console.WriteLine(chip + " " + count + " " + sb + " " + t.SpotName(sols[0].Column) + (sols[0].Target >= 0 ? " locks " + t.SpotName(sols[0].Target) : "") + " | " + u.EventWords());
            shown++;
        }
    }

    static int Main(string[] args)
    {
        if (args.Length > 0 && args[0] == "chippuzzles") { FindChipPuzzles(Chip.Spark); FindChipPuzzles(Chip.Chilli); return 0; }
        if (args.Length > 0 && args[0] == "puzzles") { FindPuzzles(); return 0; }
        Console.WriteLine("Core rules");
        Test("counters fall and turns alternate", () =>
        {
            var s = MatchState.New(null, null);
            Play(s, Move.Drop(Chip.Plain, 3));
            Eq(s.At(3, 0).Owner, Side.You, "bottom cell");
            Eq(s.Turn, Side.Rival, "turn");
            Play(s, Move.Drop(Chip.Plain, 3));
            Eq(s.At(3, 1).Owner, Side.Rival, "second cell");
            Is(!s.Apply(Move.Drop(Chip.Gong, 2)), "a chip with no charges is refused");
        });
        Test("a four scores, turns to stone and never scores again", () =>
        {
            var s = Board(Side.You, "yyy....");
            Play(s, Move.Drop(Chip.Plain, 3));
            Eq(s.Score[1], 1, "score");
            for (int c = 0; c < 4; c++) Eq(s.At(c, 0).State, CellState.Stone, "stone at " + c);
            Eq(s.Turn, Side.Rival, "turn passes");
            Is(s.EventWords().Contains("across row 1, columns 1 to 4"), "line described: " + s.EventWords());
            Is(s.FindRuns(Side.You, new[] { 0, 1, 2, 3 }).Count == 0, "stones are not a run");
        });
        Test("stones block lines through them", () =>
        {
            var s = Board(Side.You, "yyYy...");
            Play(s, Move.Drop(Chip.Plain, 4));
            Eq(s.Score[1], 0, "no line through a stone");
        });
        Test("a double line scores both, wins at two, and both fours turn to stone", () =>
        {
            var s = Board(Side.You,
                "y......",
                "y......",
                "y......",
                ".yyy...");
            Play(s, Move.Drop(Chip.Plain, 0));
            Eq(s.Score[1], 2, "two lines");
            Is(s.Ended && s.Winner == Side.You, "instant win");
            Is(s.EventWords().Contains("Double line"), "announced: " + s.EventWords());
            Eq(s.At(0, 3).State, CellState.Stone, "vertical stoned");
            Eq(s.At(3, 0).State, CellState.Stone, "horizontal stoned");
        });
        Test("five in a row: the owner chooses which four turn to stone", () =>
        {
            var s = Board(Side.You, "yy.yy..");
            Play(s, Move.Drop(Chip.Plain, 2));
            Is(s.Pending != null && s.Pending.Options.Count == 2, "two options");
            Eq(s.Turn, Side.You, "still your turn to choose");
            Eq(s.LegalMoves().Count, 2, "only the choice is legal");
            Play(s, Move.Choose(1));                       // columns 2–5
            Eq(s.At(0, 0).State, CellState.Live, "column 1 stays live");
            Eq(s.At(4, 0).State, CellState.Stone, "column 5 stone");
            Eq(s.Score[1], 1, "one line");
            Eq(s.Turn, Side.Rival, "then the turn passes");
        });
        Test("a full board: more lines wins, equal draws", () =>
        {
            var s = Board(Side.You,
                ".rryyrr", "yyrryyr", "rryyrry", "yyrryyr", "rryyrry", "yyrryyr", "rryyrry", "YYYYRRR");
            s.Score[1] = 1;
            s.Cells[s.Index(0, 7)] = new Cell();
            Play(s, Move.Drop(Chip.Plain, 0));
            Is(s.Ended, "ended");
            Eq(s.Winner, Side.You, "you have more lines");
        });

        Console.WriteLine("Chips");
        Test("Chilli locks a neighbouring column for exactly one turn", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Chilli, 1 } }, null);
            Eq(CountMoves(s, m => m.Chip == Chip.Chilli && m.Column == 3), 2, "two targets from the middle");
            Eq(CountMoves(s, m => m.Chip == Chip.Chilli && m.Column == 0), 1, "one target from the edge");
            Play(s, Move.Drop(Chip.Chilli, 3, 4));
            Is(!s.ColumnOpen(4), "column 5 locked for the rival");
            Is(!s.Apply(Move.Drop(Chip.Plain, 4)), "rival can't play there");
            Play(s, Move.Drop(Chip.Plain, 0));
            Play(s, Move.Drop(Chip.Plain, 0));
            Is(s.ColumnOpen(4), "the lock has gone");
            Eq(s.Charges[1][(int)Chip.Chilli], 0, "charge spent");
        });
        Test("a lock can't take the opponent's last column", () =>
        {
            // Only the top cells of columns 1 and 2 are empty. A Chilli in one would lock the other,
            // leaving the rival nowhere to play, so it isn't offered.
            var s = Board(Side.You,
                "..yyrry", "yyrryyr", "rryyrry", "yyrryyr", "rryyrry", "yyrryyr", "rryyrry", "yyrryyr");
            Give(s, Side.You, Chip.Chilli);
            Eq(CountMoves(s, m => m.Chip == Chip.Chilli), 0, "no Chilli");
            Eq(CountMoves(s, m => m.Chip == Chip.Plain), 2, "two plain moves");
        });
        Test("Spark locks its own column", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Spark, 1 } }, null);
            Play(s, Move.Drop(Chip.Spark, 2));
            Is(!s.ColumnOpen(2), "own column locked for the rival");
        });
        Test("Gong forces the opponent's next counter into the same column", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Gong, 1 } }, null);
            Play(s, Move.Drop(Chip.Gong, 5));
            var moves = s.LegalMoves();
            Is(moves.Count > 0 && moves.TrueForAll(m => m.Column == 5), "only column 6");
            Play(s, Move.Drop(Chip.Plain, 5));
            Is(s.ColumnOpen(0), "free again for you");
        });
        Test("Gong can't force a move that hands you a line in the cell above", () =>
        {
            // Column 4 is empty. A Gong there lands on row 1, forces the rival onto row 2, and would
            // leave you row 3, where you have three in a row: not allowed. Column 5 is fine.
            var s = Board(Side.You,
                "yyy....",
                "ryr....",
                "yry....");
            Give(s, Side.You, Chip.Gong);
            Eq(CountMoves(s, m => m.Chip == Chip.Gong && m.Column == 3), 0, "no Gong in column 4");
            Eq(CountMoves(s, m => m.Chip == Chip.Gong && m.Column == 4), 1, "Gong in column 5");
        });
        Test("Steamer is nobody's for a turn, then turns into yours and can score", () =>
        {
            var s = Board(Side.You, "yyy....");
            s.Turn = Side.You;
            Give(s, Side.You, Chip.Steamer);
            Play(s, Move.Drop(Chip.Steamer, 3));
            Eq(s.At(3, 0).State, CellState.Steaming, "steaming");
            Eq(s.Score[1], 0, "no line yet");
            Play(s, Move.Drop(Chip.Plain, 6));            // the rival plays elsewhere
            Eq(s.Score[1], 1, "the steam turned and scored at the start of your turn");
            Eq(s.Turn, Side.You, "and it's your turn");
            Is(s.LegalMoves().Count > 0, "with moves to make");
        });
        Test("Ember relights one of your stones, which can then score again", () =>
        {
            // Row 1: a stone of yours in column 4 with three live counters beside it.
            var s = Board(Side.You, "...Yyyy");
            Give(s, Side.You, Chip.Ember);
            Eq(CountMoves(s, m => m.Chip == Chip.Ember), 1, "only on top of your stone");
            Play(s, Move.Drop(Chip.Ember, 3));
            Eq(s.At(3, 1).Chip, Chip.Ember, "the ember counter sits on top");
            Eq(s.Score[1], 1, "the relit stone completes row 1");
            Eq(s.At(3, 0).State, CellState.Stone, "and turns back to stone");
        });
        Test("Ember isn't offered unless it lands on your own stone", () =>
        {
            var s = Board(Side.You, "RRRR...");
            Give(s, Side.You, Chip.Ember);
            Eq(CountMoves(s, m => m.Chip == Chip.Ember), 0, "rival stones don't count");
        });
        Test("Seal locks a column with your stone; Brush restores it on a line", () =>
        {
            var s = Board(Side.You, "YYYY...");
            Eq(s.Seals[1], 1, "a seal to start");
            Eq(CountMoves(s, m => m.Kind == MoveKind.Seal), 4, "any column holding your stone");
            Play(s, Move.Seal(1));
            Is(!s.ColumnOpen(1), "locked for the rival");
            Eq(s.Seals[1], 0, "seal used");
            var t = Board(Side.You, "yyy....");
            t.Seals[1] = 0;
            Give(t, Side.You, Chip.Brush);
            Play(t, Move.Drop(Chip.Brush, 3));
            Eq(t.Seals[1], 1, "Brush restored the seal");
        });
        Test("Sesame earns a coin in a scoring line", () =>
        {
            var s = Board(Side.You, "yyy....");
            Give(s, Side.You, Chip.Sesame);
            Play(s, Move.Drop(Chip.Sesame, 3));
            Eq(s.Coins[1], 1, "coin");
        });

        Console.WriteLine("Towers");
        Test("every four is counted: 107 flat, 76 in 4x4x4, 302 in 5x5x5", () =>
        {
            Eq(MatchState.New(null, null).Windows().Length, 107, "flat 7x8");
            Eq(MatchState.Tower(4, 4, 4, 2).Windows().Length, 76, "4x4x4");
            Eq(MatchState.Tower(5, 5, 5, 3).Windows().Length, 302, "5x5x5");
        });
        Test("counters fall to the lowest free floor of their spot", () =>
        {
            var s = MatchState.Tower(4, 4, 4, 2);
            int b2 = 1 * 4 + 1;                     // spot B2
            Play(s, Move.Drop(Chip.Plain, b2));
            Play(s, Move.Drop(Chip.Plain, b2));
            Eq(s.Cells[s.CellAt(1, 1, 1)].Owner, Side.Rival, "second counter on floor 2");
            Is(s.EventWords().Contains("spot B2, floor 2"), s.EventWords());
        });
        Test("a line up a stack", () =>
        {
            var s = MatchState.Tower(4, 4, 4, 2);
            for (int z = 0; z < 3; z++) Put(s, 0, 0, z, Side.You);
            Play(s, Move.Drop(Chip.Plain, 0));
            Eq(s.Score[1], 1, "scored");
            Is(s.EventWords().Contains("up the A1 stack, floors 1 to 4"), s.EventWords());
        });
        Test("a line across a floor, front to back", () =>
        {
            var s = MatchState.Tower(4, 4, 4, 2);
            for (int y = 0; y < 3; y++) Put(s, 2, y, 0, Side.You);
            Play(s, Move.Drop(Chip.Plain, 3 * 4 + 2));    // spot D3
            Eq(s.Score[1], 1, "scored");
            Is(s.EventWords().Contains("across floor 1, A3 to D3"), s.EventWords());
        });
        Test("a line through the tower, corner to corner", () =>
        {
            var s = MatchState.Tower(4, 4, 4, 2);
            for (int k = 0; k < 3; k++) { Under(s, k, k, k); Put(s, k, k, k, Side.You); }
            Under(s, 3, 3, 3);
            Play(s, Move.Drop(Chip.Plain, 3 * 4 + 3));    // spot D4, lands on tray 4
            Eq(s.Score[1], 1, "scored");
            Is(s.EventWords().Contains("through the tower, from A1 on floor 1 to D4 on floor 4"), s.EventWords());
        });
        // Every one of the 13 directions a line can run in the tower, finished from each of its four
        // cells that a counter can be dropped into. Walls hold the counters up, so no other line forms.
        foreach (var dir in MatchState.Directions)
        {
            int dx = dir[0], dy = dir[1], dz = dir[2];
            string kind = dz == 0 ? (dx != 0 && dy != 0 ? "flat diagonal" : "straight across a floor")
                : dx == 0 && dy == 0 ? "straight up a stack" : dx != 0 && dy != 0 ? "corner to corner" : "diagonal up a side";
            Test("a line " + kind + " (" + dx + "," + dy + "," + dz + "), finished from any end", () =>
            {
                int x0 = dx < 0 ? 3 : 0, y0 = dy < 0 ? 3 : 0;
                var line = new int[4][];
                for (int k = 0; k < 4; k++) line[k] = new[] { x0 + k * dx, y0 + k * dy, k * dz };
                int tried = 0;
                for (int last = 0; last < 4; last++)
                {
                    bool covered = false;          // another cell of the line sits above it in the same stack
                    for (int k = 0; k < 4; k++)
                        if (k != last && line[k][0] == line[last][0] && line[k][1] == line[last][1] && line[k][2] > line[last][2]) covered = true;
                    if (covered) continue;
                    var s = MatchState.Tower(4, 4, 4, 2);
                    for (int k = 0; k < 4; k++) if (k != last) Put(s, line[k][0], line[k][1], line[k][2], Side.You);
                    for (int k = 0; k < 4; k++)
                        for (int z = 0; z < line[k][2]; z++)
                            if (s.Cells[s.CellAt(line[k][0], line[k][1], z)].State == CellState.Empty) Put(s, line[k][0], line[k][1], z, Side.None, CellState.Wall);
                    Play(s, Move.Drop(Chip.Plain, line[last][1] * 4 + line[last][0]));
                    Eq(s.Cells[s.CellAt(line[last][0], line[last][1], line[last][2])].Owner, Side.You, "landed on floor " + (line[last][2] + 1));
                    Eq(s.Score[(int)Side.You], 1, "lines scored when cell " + (last + 1) + " is dropped last");
                    Eq(s.Score[(int)Side.Rival], 0, "rival lines");
                    tried++;
                }
                Is(tried > 0, "no cell of the line could be dropped last");
            });
        }
        Eq(MatchState.Directions.Length, 13, "directions in the tower");
        foreach (var pz in InkPuzzles.All)
            Test("puzzle " + pz.Id + " (" + pz.Title + "): a line in exactly " + pz.Moves + ", one answer", () =>
            {
                var s = pz.Start();
                Is(MatchState.Load(s.Save()) != null, "a legal position");
                Is(InkPuzzles.ForcedWin(s, pz.Moves), "forced in " + pz.Moves);
                Is(pz.Moves == 1 || !InkPuzzles.ForcedWin(s, pz.Moves - 1), "not quicker");
                var sols = InkPuzzles.Solutions(s, pz.Moves);
                Eq(sols.Count, 1, "first moves that win");
                if (pz.Kit != Chip.Plain)
                {
                    Eq(sols[0].Chip, pz.Kit, "the answer uses the chip");
                    var plain = pz.Start(); plain.Charges[1][(int)pz.Kit] = 0;
                    Is(!InkPuzzles.ForcedWin(plain, pz.Moves), "no win without the chip");
                    Is(MatchState.Load(s.Save()).Charges[1][(int)pz.Kit] == 1, "the chip survives a save");
                }
            });
        Test("all puzzles restore only their own stable turns, with the remaining move budget", () =>
        {
            foreach (var pz in InkPuzzles.All)
            {
                var initial = pz.Start();
                Eq(InkPuzzles.Restore(pz, pz.Moves, initial.Save()).Save(), initial.Save(), "initial " + pz.Id);
                Is(InkPuzzles.Restore(pz, 0, initial.Save()) == null, "no moves left");
                Is(InkPuzzles.Restore(pz, pz.Moves + 1, initial.Save()) == null, "extra moves");
                Is(InkPuzzles.Restore(null, pz.Moves, initial.Save()) == null, "unknown puzzle");
                Is(InkPuzzles.Restore(pz, pz.Moves, "corrupt") == null, "bad position");
                if (pz.Moves == 1) continue;
                var first = InkPuzzles.Solutions(initial, pz.Moves)[0];
                Is(initial.Apply(first), "player move");
                Is(InkPuzzles.Restore(pz, pz.Moves - 1, initial.Save()) == null, "rival turn");
                Console.WriteLine("  first move " + pz.Id + ": " + first.Column + " (" + first.Chip + ")");
                foreach (var reply in initial.LegalMoves())
                {
                    var state = initial.Clone();
                    Is(state.Apply(reply), "rival reply");
                    if (state.Ended || state.Pending != null) continue;
                    var restored = InkPuzzles.Restore(pz, pz.Moves - 1, state.Save());
                    Is(restored != null, "save survived " + pz.Id);
                    Eq(restored.Save(), state.Save(), "exact puzzle position");
                    Is(InkPuzzles.ForcedWin(restored, pz.Moves - 1), "the same forced win remains");
                    Is(InkPuzzles.Restore(pz, pz.Moves, state.Save()) == null, "wrong move budget");
                }
            }
        });
        Test("a Chilli locks a neighbouring spot on the floor: 2 from a corner, 4 from the middle", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Chilli, 1 } }, null, Side.You, 5, 5, 3, 1, 5);
            Eq(CountMoves(s, m => m.Chip == Chip.Chilli && m.Column == 0), 2, "corner A1");
            Eq(CountMoves(s, m => m.Chip == Chip.Chilli && m.Column == 12), 4, "middle C3");
            Play(s, Move.Drop(Chip.Chilli, 12, 7));        // lock B3
            Is(!s.ColumnOpen(7), "B3 locked for the rival");
            Is(s.EventWords().Contains("Spot B3 is locked"), s.EventWords());
        });
        Test("tower saves round-trip, and flat v1 saves still load", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Gong, 1 } }, null, Side.You, 4, 4, 2, 1, 4);
            Play(s, Move.Drop(Chip.Gong, 5));
            var l = MatchState.Load(s.Save());
            Is(l != null && l.IsTower && l.Width == 4 && l.Depth == 4, "loads as a tower");
            Eq(l.Save(), s.Save(), "round trip");
            Eq(l.ForcedColumn, 5, "the Gong survives");
            string v1 = "regular~v1|7|8|2|1|1|0,0|1,0|0,0|0,0,0,0,0,0,0,0;0,0,0,0,0,0,0,0|-1|-1|110" + new string('0', 3 * 55);
            var flat = MatchState.Load(v1.Split('~')[1]);
            Is(flat != null && !flat.IsTower && flat.Cells[0].Owner == Side.You, "v1 flat save");
        });
        Test("random tower games with every chip: always legal, always finish", () =>
        {
            var rng = new Random(3);
            var kit = new Dictionary<Chip, int> { { Chip.Chilli, 1 }, { Chip.Spark, 1 }, { Chip.Gong, 1 }, { Chip.Steamer, 1 }, { Chip.Ember, 1 }, { Chip.Sesame, 2 }, { Chip.Brush, 1 } };
            var quick = new RivalStyle { Depth = 1, Mistake = 0.3 };
            for (int g = 0; g < 120; g++)
            {
                bool big = g % 2 == 1;
                var s = MatchState.New(kit, kit, g % 4 < 2 ? Side.You : Side.Rival, big ? 5 : 4, big ? 5 : 4, big ? 3 : 2, 1, big ? 5 : 4);
                s.Seals[2] = 1;
                int guard = 0;
                while (!s.Ended && guard++ < 400)
                {
                    var moves = s.LegalMoves();
                    Is(moves.Count > 0, "no move in a live game, game " + g);
                    var m = rng.NextDouble() < 0.5 ? moves[rng.Next(moves.Count)] : InkAI.Choose(s, quick, rng);
                    Is(s.Apply(m), "illegal " + m + " in game " + g);
                    if (!s.Ended && s.Pending == null) Is(MatchState.Load(s.Save()) != null, "save refused, game " + g);
                }
                Is(s.Ended, "game " + g + " finished");
            }
        });

        Test("the AI's fast move list matches the plain moves in the full list", () =>
        {
            var rng = new Random(9);
            var kit = new Dictionary<Chip, int> { { Chip.Chilli, 1 }, { Chip.Gong, 1 }, { Chip.Steamer, 1 }, { Chip.Ember, 1 } };
            for (int g = 0; g < 60; g++)
            {
                var s = g % 2 == 0 ? MatchState.New(kit, kit) : MatchState.New(kit, kit, Side.You, 4, 4, 2, 1, 4);
                while (!s.Ended)
                {
                    var full = s.LegalMoves().FindAll(m => m.Kind == MoveKind.ChooseLine || (m.Kind == MoveKind.Drop && m.Chip == Chip.Plain));
                    var fast = s.PlainMoves();
                    if (full.Count > 0)
                        Eq(string.Join(" ", fast.ConvertAll(m => m.ToString())), string.Join(" ", full.ConvertAll(m => m.ToString())), "game " + g);
                    var all = s.LegalMoves();
                    s.Apply(all[rng.Next(all.Count)]);
                }
            }
        });

        Test("hints: where each side can make a line, and where a counter would give one away", () =>
        {
            var s = MatchState.Tower(4, 4, 4, 2);
            for (int x = 0; x < 3; x++) Put(s, x, 0, 0, Side.You);            // A1-A3 on tray 1: A4 makes a line
            for (int x = 0; x < 3; x++) Put(s, x, 1, 1, Side.Rival);          // B1-B3 on tray 2, over the top of tray 1
            for (int x = 0; x < 3; x++) Put(s, x, 1, 0, Side.You, CellState.Stone);   // stones hold them up
            Eq(string.Join(",", s.LineSpots(Side.You)), "3", "you: A4");
            Eq(s.LineSpots(Side.Rival).Count, 0, "rival: B4 floor 2 has nothing under it yet");
            Eq(string.Join(",", s.GiftSpots(Side.You)), "7", "B4 for you would let the rival score above it");
        });
        Test("thinking in steps chooses exactly what Choose does", () =>
        {
            for (int g = 0; g < 30; g++)
            {
                var s = g % 2 == 0 ? MatchState.New(null, null) : MatchState.New(null, null, Side.You, 4, 4, 2, 1, 4);
                var rng = new Random(g);
                for (int k = 0; k < 6 + g % 7; k++) { var all = s.LegalMoves(); s.Apply(all[rng.Next(all.Count)]); if (s.Ended) break; }
                if (s.Ended) continue;
                var a = InkAI.Choose(s, RivalStyle.Chef, new Random(5));
                var t = new InkAI.Thinker(s, RivalStyle.Chef, new Random(5));
                int steps = 0;
                while (!t.Step()) steps++;
                Eq(t.Result.ToString(), a.ToString(), "game " + g);
            }
        });

        Console.WriteLine("Changes for the renderer");
        Test("a double line: placed, then two lines turned to stone, then the end", () =>
        {
            var s = Board(Side.You, "y......", "y......", "y......", ".yyy...");
            Play(s, Move.Drop(Chip.Plain, 0));
            var kinds = s.Changes.ConvertAll(c => c.Kind.ToString());
            Eq(string.Join(",", kinds), "Placed,Stoned,Stoned,Ended", "changes");
            Eq(s.Changes[0].Cell, s.Index(0, 0), "placed cell");
            Eq(s.Changes[1].Line.Length, 4, "a four");
        });
        Test("a Gong and a Chilli announce the restriction they set", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Gong, 1 } }, new Dictionary<Chip, int> { { Chip.Chilli, 1 } });
            Play(s, Move.Drop(Chip.Gong, 2));
            Eq(string.Join(",", s.Changes.ConvertAll(c => c.Kind.ToString())), "Placed,Forced", "gong");
            Eq(s.Changes[1].Side, Side.Rival, "the rival is forced");
            Play(s, Move.Drop(Chip.Chilli, 2, 3));
            Eq(string.Join(",", s.Changes.ConvertAll(c => c.Kind + ":" + c.Column)), "Placed:-1,Locked:3", "chilli");
        });
        Test("a steamer turning and scoring, and an Ember relighting", () =>
        {
            var s = Board(Side.You, "yyy....");
            Give(s, Side.You, Chip.Steamer);
            Play(s, Move.Drop(Chip.Steamer, 3));
            Is(s.Changes[0].Steaming, "lands steaming");
            Play(s, Move.Drop(Chip.Plain, 6));
            Eq(string.Join(",", s.Changes.ConvertAll(c => c.Kind.ToString())), "Placed,Steamed,Stoned", "rival drop, steam turns, line");
            var t = Board(Side.You, "...Yyyy");
            Give(t, Side.You, Chip.Ember);
            Play(t, Move.Drop(Chip.Ember, 3));
            Eq(string.Join(",", t.Changes.ConvertAll(c => c.Kind.ToString())), "Placed,Relit,Stoned", "ember");
        });

        Console.WriteLine("Saves");
        Test("a save loads back to the same position", () =>
        {
            var s = MatchState.New(new Dictionary<Chip, int> { { Chip.Gong, 1 }, { Chip.Steamer, 1 } }, new Dictionary<Chip, int> { { Chip.Chilli, 1 } });
            Play(s, Move.Drop(Chip.Steamer, 2));
            Play(s, Move.Drop(Chip.Chilli, 3, 4));
            var l = MatchState.Load(s.Save());
            Is(l != null, "loads");
            Eq(l.Save(), s.Save(), "round trip");
            Eq(l.LockedColumn, 4, "the lock survives");
        });
        Test("a save that isn't a legal position is refused", () =>
        {
            var good = MatchState.New(null, null).Save();
            Is(MatchState.Load("nonsense") == null, "garbage");
            Is(MatchState.Load(good.Replace("|0,0|1,0|", "|2,0|1,0|")) == null, "a finished score");
            // A live counter at row 2 of column 1 (cell 7) with nothing under it.
            var floating = good.Substring(0, good.Length - 3 * 56) + new string('0', 3 * 7) + "110" + new string('0', 3 * 48);
            Is(MatchState.Load(floating) == null, "a counter floating over an empty cell");
        });

        Console.WriteLine("Rival AI");
        Test("takes a line it can see, and blocks yours", () =>
        {
            var win = Board(Side.Rival, "rrr....");
            Eq(InkAI.Choose(win, RivalStyle.Chef, new Random(1)).Column, 3, "takes the line");
            var block = Board(Side.Rival, "ryyy...");
            foreach (var style in new[] { RivalStyle.Regular, RivalStyle.Rider, RivalStyle.Chef })
                for (int seed = 0; seed < 20; seed++)
                    Eq(InkAI.Choose(block.Clone(), style, new Random(seed)).Column, 4, style.Name + " blocks, seed " + seed);
        });
        Test("only ever plays legal moves, in 300 games with every chip", () =>
        {
            var rng = new Random(7);
            var kit = new Dictionary<Chip, int> { { Chip.Chilli, 1 }, { Chip.Spark, 1 }, { Chip.Gong, 1 }, { Chip.Steamer, 1 }, { Chip.Ember, 1 }, { Chip.Sesame, 2 }, { Chip.Brush, 1 } };
            var quick = new RivalStyle { Depth = 1, Mistake = 0.3 };
            for (int g = 0; g < 300; g++)
            {
                var s = MatchState.New(kit, kit, g % 2 == 0 ? Side.You : Side.Rival);
                s.Seals[2] = 1;
                int guard = 0;
                while (!s.Ended && guard++ < 200)
                {
                    var moves = s.LegalMoves();
                    Is(moves.Count > 0, "a side with no move in a live game, game " + g);
                    var m = rng.NextDouble() < 0.5 ? moves[rng.Next(moves.Count)] : InkAI.Choose(s, quick, rng);
                    Is(s.Apply(m), "illegal move " + m + " in game " + g);
                    if (!s.Ended && s.Pending == null) Is(MatchState.Load(s.Save()) != null, "a mid-game save refused, game " + g);
                }
                Is(s.Ended, "game " + g + " finished");
            }
        });
        // Rivals get harder in order, and each move takes well under a second.
        Duel("the Rider beats the Regular", RivalStyle.Rider, RivalStyle.Regular);
        Duel("the Chef beats the Rider", RivalStyle.Chef, RivalStyle.Rider);
        Duel("in a 4x4x4 tower, the Chef beats the Rider", RivalStyle.Chef, RivalStyle.Rider, 4, 40);
        Duel("odd and even rows make the Chef stronger", RivalStyle.Chef, new RivalStyle { Depth = 4, Defend = 1.3, Parity = 0 });

        Console.WriteLine(failed == 0 ? "\nAll " + passed + " passed." : "\n" + failed + " failed, " + passed + " passed.");
        return failed == 0 ? 0 : 1;
    }
}
