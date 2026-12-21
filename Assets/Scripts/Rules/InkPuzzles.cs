// Puzzles: a set position on the 4×4×4 tower, and a number of moves to make a line in. The rival
// replies as in a match, and a line of the rival's ends the puzzle too. Every puzzle here is checked
// by RulesTests to be a forced win in exactly its number of moves, whatever the rival plays.
using System.Collections.Generic;

namespace InkEmber.Rules
{
    public sealed class Puzzle
    {
        public string Id, Title, Hint;
        public int Moves;
        public Chip Kit = Chip.Plain;   // one charge of this chip for You: a chip lesson
        public string Intro;            // said at the start, for a chip lesson
        public string Cells;    // 64 characters, tray 1 first, each tray row A first, left to right: . y r Y R

        public MatchState Start()
        {
            var s = MatchState.Tower(4, 4, 4, 1);
            for (int i = 0; i < Cells.Length && i < s.Cells.Length; i++)
            {
                char c = Cells[i];
                s.Cells[i] = c == 'y' ? new Cell { Owner = Side.You, State = CellState.Live }
                    : c == 'r' ? new Cell { Owner = Side.Rival, State = CellState.Live }
                    : c == 'Y' ? new Cell { Owner = Side.You, State = CellState.Stone }
                    : c == 'R' ? new Cell { Owner = Side.Rival, State = CellState.Stone }
                    : new Cell();
            }
            if (Kit != Chip.Plain) s.Charges[(int)Side.You][(int)Kit] = 1;
            s.Turn = s.First = Side.You;
            return s;
        }
    }

    public static class InkPuzzles
    {
        // Found by `dotnet run --project RulesTests -- puzzles`; RulesTests checks each one.
        public static readonly Puzzle[] All =
        {
            new Puzzle { Id = "p1", Title = "Corner to corner", Moves = 1, Hint = "Lines run diagonally across a floor too. Look at floor 1.",
                Cells = "ryry.....y.ryry...............r................................." },
            new Puzzle { Id = "p2", Title = "Up a stack", Moves = 1, Hint = "Count the counters in each stack, from floor 1 up.",
                Cells = "yyyr.r..ryyr..ry...r....ryyr.............ryr...............y...." },
            new Puzzle { Id = "p3", Title = "Through the tower", Moves = 1, Hint = "A line can run from a corner of floor 1 to the opposite corner of floor 4.",
                Cells = "yr.y.yr.rryry.rrry.y.yr.yy.ry.y.ry.r.y...r.r....yr.y.r...r.y...." },
            new Puzzle { Id = "p4", Title = "Two at once", Moves = 2, Hint = "Make two lines that each need one more counter. The rival can only block one.",
                Cells = "yyr.....yyyrr....rr............................................." },
            new Puzzle { Id = "spark1", Title = "Spark: guard the stack", Moves = 2, Kit = Chip.Spark,
                Intro = "You have one Spark. A Spark locks its own spot, so the Monk can't play on top of it next turn.",
                Hint = "Two of yours are stacked in one spot. Put a Spark on them: the Monk can't cap the stack, and the fourth is yours.",
                Cells = ".r.......y.rry...r.......y.y...................................." },
            new Puzzle { Id = "chilli1", Title = "Chilli: lock the gap", Moves = 2, Kit = Chip.Chilli,
                Intro = "You have one Chilli. A Chilli locks a spot beside it, so the Monk can't play there next turn.",
                Hint = "Row A on floor 1 is nearly yours. Fill it but leave one gap, and use the Chilli to lock the gap.",
                Cells = "y..y.yr.r.yry.yr......r.y.r...rr..........y....................." },
            new Puzzle { Id = "p5", Title = "Two at once, higher up", Moves = 2, Hint = "The answer is on floor 3. What does your counter there threaten?",
                Cells = "y..ryr..ryryry.yy...ry..ryyy.r.r....rr..y..r...................." },
            new Puzzle { Id = "p6", Title = "Three moves", Moves = 3, Hint = "Make a threat the rival must block, and let the block set up your next one.",
                Cells = "yryy..r.ryr.yyr.r.....r..rr.yyy.............yy..............rr.." },
            new Puzzle { Id = "p7", Title = "Three moves, a crowded tower", Moves = 3, Hint = "Start low, on floor 1. Watch what each block hands you.",
                Cells = "ryyy.y..yry.yrrry..r.y...yr.yryr...r.r...yr.ry.y.....r...yr.yr.r" },
        };

        public static Puzzle ById(string id)
        {
            foreach (var p in All) if (p.Id == id) return p;
            return null;
        }

        // Can You force a line within `moves` of your own moves, whatever the rival plays?
        public static bool ForcedWin(MatchState s, int moves)
        {
            if (s.Ended) return s.Winner == Side.You;
            var legal = s.LegalMoves();
            if (s.Turn == Side.You)
            {
                if (s.Pending == null && moves == 0) return false;
                foreach (var m in legal)
                {
                    var t = s.Clone(); t.Quiet = true;
                    if (!t.Apply(m, false)) continue;
                    if (ForcedWin(t, s.Pending == null ? moves - 1 : moves)) return true;
                }
                return false;
            }
            if (moves == 0) return false;
            if (legal.Count == 0) return false;
            foreach (var m in legal)
            {
                var t = s.Clone(); t.Quiet = true;
                if (!t.Apply(m, false)) continue;
                if (!ForcedWin(t, moves)) return false;
            }
            return true;
        }

        // The first moves that force the win (for hints and for checking a puzzle has one answer).
        public static List<Move> Solutions(MatchState s, int moves)
        {
            var found = new List<Move>();
            foreach (var m in s.LegalMoves())
            {
                var t = s.Clone(); t.Quiet = true;
                if (t.Apply(m, false) && ForcedWin(t, moves - 1)) found.Add(m);
            }
            return found;
        }
    }
}
