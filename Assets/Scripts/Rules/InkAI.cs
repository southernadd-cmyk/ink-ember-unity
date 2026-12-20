// The rival's play: a minimax search with alpha-beta over the same rules the player uses. No hidden
// information and no illegal moves: it only ever chooses from MatchState.LegalMoves().
//
// Each rival has a style (docs/IMPROVEMENT-PLAN.md §4): how far it looks ahead, how much it values
// its own threats, blocking yours and odd/even rows, and how often it makes a deliberate,
// disclosed mistake.
using System;
using System.Collections.Generic;

namespace InkEmber.Rules
{
    public sealed class RivalStyle
    {
        public string Id, Name, Teaches;
        public int Depth = 3;
        public double Attack = 1, Defend = 1, Parity = 1;
        public double Mistake;                   // chance of choosing its second-best move
        public int Budget;                       // positions per move; 0 for InkAI.DefaultBudget
        public Dictionary<Chip, int> Kit = new Dictionary<Chip, int>();
        public int Seals;

        public static readonly RivalStyle Regular = new RivalStyle { Id = "regular", Name = "The Regular", Teaches = "Threats and blocks", Depth = 2, Mistake = 0.25 };
        public static readonly RivalStyle Rider = new RivalStyle
        {
            Id = "rider", Name = "The Delivery Rider", Teaches = "Spotting forks", Depth = 3, Attack = 1.5, Defend = 0.8, Mistake = 0.1,
            Kit = new Dictionary<Chip, int> { { Chip.Chilli, 1 } },
        };
        public static readonly RivalStyle Chef = new RivalStyle
        {
            Id = "chef", Name = "The Neighbouring Chef", Teaches = "Odd and even rows", Depth = 4, Defend = 1.3, Parity = 2.2,
            Kit = new Dictionary<Chip, int> { { Chip.Spark, 1 } }, Seals = 1,
        };
        public static RivalStyle ById(string id)
        {
            switch (id) { case "rider": return Rider; case "chef": return Chef; default: return Regular; }
        }
    }

    public static class InkAI
    {
        const double Win = 1e7, LineValue = 5000;
        // Spots nearer the centre of the board or tower come first: they are usually better, and trying
        // them first makes the search prune more.
        static int CentreRank(MatchState s, int spot)
        {
            if (spot < 0) return 0;
            int x = spot % s.Width, y = spot / s.Width;
            return Math.Abs(2 * x - (s.Width - 1)) + Math.Abs(2 * y - (s.Depth - 1));
        }

        // Thinking budget: positions a rival may look at for one move (on the flat 7×8 board; scaled for others). It searches one move deeper at a
        // time and plays from the deepest search it finished, so a big tower never makes it slow. Counted
        // in positions rather than time, so it behaves the same on every machine and in tests.
        public const int DefaultBudget = 60000;
        static int nodes, budget;
        static bool outOfTime;

        public static Move Choose(MatchState state, RivalStyle style, Random rng)
        {
            var t = new Thinker(state, style, rng);
            while (!t.Step()) { }
            return t.Result;
        }

        // The same choice made in small steps, so a game can think across several frames (a browser gives
        // Unity no background threads). Each Step weighs one candidate move; Step returns true when done.
        // Choose and a Thinker run to the end make exactly the same choice.
        public sealed class Thinker
        {
            readonly MatchState state;
            readonly RivalStyle style;
            readonly Random rng;
            readonly Side me;
            List<Move> moves;
            List<KeyValuePair<Move, double>> scored, best;
            int depth = 1, next, reached, used, limit;
            double alpha = double.NegativeInfinity;
            public Move Result;
            public bool Done;

            public Thinker(MatchState state, RivalStyle style, Random rng)
            {
                this.state = state; this.style = style; this.rng = rng; me = state.Turn;
                moves = Order(state, state.LegalMoves());
                if (moves.Count <= 1) { Result = moves.Count == 1 ? moves[0] : null; Done = true; return; }
                // Judging a position costs more on a bigger tower (more possible fours), so the budget
                // shrinks with the board: about the same work, and time, on any board.
                int baseBudget = style.Budget > 0 ? style.Budget : DefaultBudget;
                limit = (int)((long)baseBudget * 107 / Math.Max(1, state.Windows().Length));
                scored = new List<KeyValuePair<Move, double>>();
            }

            public bool Step()
            {
                if (Done) return true;
                nodes = used; budget = limit; outOfTime = false;
                // The window opens just below the best so far: a move cut short returns a bound
                // below the best, so only moves truly equal to the best can tie with it.
                double v = Value(state, moves[next], style, me, depth, alpha - 1e-6);
                used = nodes;
                if (outOfTime) return Finish();
                scored.Add(new KeyValuePair<Move, double>(moves[next], v));
                if (v > alpha) alpha = v;
                if (++next < moves.Count) return false;
                // A whole depth is done.
                scored.Sort((a, b) => b.Value.CompareTo(a.Value));
                best = scored; reached = depth;
                if (scored[0].Value >= Win / 2 || depth >= style.Depth) return Finish();   // a forced win needs no more looking
                moves = scored.ConvertAll(kv => kv.Key);                                   // best first next time: faster pruning
                scored = new List<KeyValuePair<Move, double>>();
                alpha = double.NegativeInfinity; next = 0; depth++;
                return false;
            }

            bool Finish()
            {
                Done = true;
                if (best == null) { Result = moves[0]; return true; }
                // A disclosed weakness: sometimes the second-best move, but never one that gives away or
                // misses a line it can see (a line is worth LineValue). Its true value is searched again,
                // since it may be a bound.
                if (style.Mistake > 0 && best.Count > 1 && rng.NextDouble() < style.Mistake)
                {
                    outOfTime = false; budget = int.MaxValue;
                    double second = Value(state, best[1].Key, style, me, reached, double.NegativeInfinity);
                    if (second > best[0].Value - LineValue / 3) { Result = best[1].Key; return true; }
                }
                // Among equal best moves, choose at random (seeded), so rivals aren't predictable.
                int ties = 1;
                while (ties < best.Count && Math.Abs(best[ties].Value - best[0].Value) < 1e-9) ties++;
                Result = best[rng.Next(ties)].Key;
                return true;
            }
        }

        static double Value(MatchState state, Move m, RivalStyle style, Side me, int depth, double alpha)
        {
            var next = state.Clone();
            next.Quiet = true;
            next.Apply(m, false);
            return Search(next, style, me, depth - 1, alpha, double.PositiveInfinity, false);
        }

        // Inner nodes consider plain drops and line choices only (chips at the root), which keeps
        // the search small enough for a browser.
        static double Search(MatchState s, RivalStyle style, Side me, int depth, double alpha, double beta, bool root)
        {
            if (++nodes > budget) { outOfTime = true; return 0; }
            if (outOfTime) return 0;
            if (s.Ended) return s.Winner == me ? Win + depth : s.Winner == Side.None ? 0 : -Win - depth;
            if (depth <= 0) return Evaluate(s, me, style);
            var inner = s.PlainMoves();
            if (inner.Count == 0) inner = s.LegalMoves();
            inner = Order(s, inner);
            bool max = s.Turn == me;
            double best = max ? double.NegativeInfinity : double.PositiveInfinity;
            foreach (var m in inner)
            {
                var next = s.Clone();
                next.Apply(m, false);
                double v = Search(next, style, me, depth - 1, alpha, beta, false);
                if (max) { if (v > best) best = v; if (v > alpha) alpha = v; }
                else { if (v < best) best = v; if (v < beta) beta = v; }
                if (alpha >= beta) break;
            }
            return best;
        }

        static List<Move> Order(MatchState s, List<Move> moves)
        {
            var list = new List<Move>(moves);
            list.Sort((a, b) =>
            {
                int pa = a.Chip == Chip.Plain ? 0 : 1, pb = b.Chip == Chip.Plain ? 0 : 1;
                if (pa != pb) return pa - pb;
                return CentreRank(s, a.Column).CompareTo(CentreRank(s, b.Column));
            });
            return list;
        }

        // Positive is good for `me`. Lines scored dominate; then open windows of four, with a bonus
        // for threats on the rows that suit each side (the first player wants odd rows).
        public static double Evaluate(MatchState s, Side me, RivalStyle style)
        {
            Side them = MatchState.Other(me);
            double v = (s.Score[(int)me] - s.Score[(int)them]) * LineValue;
            foreach (int[] window in s.Windows())
            {
                int mine = 0, theirs = 0, emptyRow = -1; bool dead = false;
                foreach (int i in window)
                {
                    var cell = s.Cells[i];
                    switch (cell.State)
                    {
                        case CellState.Stone: case CellState.Wall: dead = true; break;
                        case CellState.Live: case CellState.Steaming:
                            if (cell.Owner == me) mine++; else theirs++; break;
                        default: emptyRow = i / s.Columns; break;
                    }
                    if (dead) break;
                }
                if (dead || (mine > 0 && theirs > 0)) continue;
                if (mine == 3) v += style.Attack * (60 + Parity(s, me, emptyRow) * 40 * style.Parity);
                else if (mine == 2) v += style.Attack * 6;
                if (theirs == 3) v -= style.Defend * (70 + Parity(s, them, emptyRow) * 45 * style.Parity);
                else if (theirs == 2) v -= style.Defend * 6;
            }
            for (int k = 1; k < 8; k++) v += 4 * (s.Charges[(int)me][k] - s.Charges[(int)them][k]);
            v += 6 * (s.Seals[(int)me] - s.Seals[(int)them]);
            return v;
        }

        // 1 when an empty threat cell is on a row that suits `side` (odd rows, counted from 1, for
        // whoever moved first; even rows for the other), else 0.
        static int Parity(MatchState s, Side side, int row)
        {
            if (row < 0) return 0;
            bool odd = (row + 1) % 2 == 1;
            return (side == s.First) == odd ? 1 : 0;
        }
    }
}
