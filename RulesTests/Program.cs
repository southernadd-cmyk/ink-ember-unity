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

    // 40 games, alternating who starts: `a` must win at least three times as often as `b`.
    static void Duel(string name, RivalStyle a, RivalStyle b)
    {
        Test(name, () =>
        {
            var rng = new Random(11);
            int wa = 0, wb = 0; long slowest = 0;
            for (int g = 0; g < 40; g++)
            {
                var s = MatchState.New(null, null, g % 2 == 0 ? Side.You : Side.Rival);
                while (!s.Ended)
                {
                    var sw = Stopwatch.StartNew();
                    var m = InkAI.Choose(s, s.Turn == Side.You ? a : b, rng);
                    slowest = Math.Max(slowest, sw.ElapsedMilliseconds);
                    s.Apply(m);
                }
                if (s.Winner == Side.You) wa++; else if (s.Winner == Side.Rival) wb++;
            }
            Console.WriteLine("      (" + wa + " wins, " + wb + " losses, " + (40 - wa - wb) + " draws; slowest move " + slowest + " ms)");
            Is(wa >= 3 * wb, wa + " wins to " + wb);
            Is(slowest < 400, "slowest move " + slowest + " ms");
        });
    }

    static int Main()
    {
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
        Duel("odd and even rows make the Chef stronger", RivalStyle.Chef, new RivalStyle { Depth = 4, Defend = 1.3, Parity = 0 });

        Console.WriteLine(failed == 0 ? "\nAll " + passed + " passed." : "\n" + failed + " failed, " + passed + " passed.");
        return failed == 0 ? 0 : 1;
    }
}
