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
        static readonly int[] Centre = { 3, 2, 4, 1, 5, 0, 6, 7, 8 };

        public static Move Choose(MatchState state, RivalStyle style, Random rng)
        {
            Side me = state.Turn;
            var moves = Order(state, state.LegalMoves());
            if (moves.Count == 0) return null;
            if (moves.Count == 1) return moves[0];
            var scored = new List<KeyValuePair<Move, double>>();
            double alpha = double.NegativeInfinity;
            foreach (var m in moves)
            {
                // The window opens just below the best so far: a move cut short returns a bound
                // below the best, so only moves truly equal to the best can tie with it.
                double v = Value(state, m, style, me, alpha - 1e-6);
                scored.Add(new KeyValuePair<Move, double>(m, v));
                if (v > alpha) alpha = v;
            }
            scored.Sort((a, b) => b.Value.CompareTo(a.Value));
            // A disclosed weakness: sometimes the second-best move, but never one that gives away or
            // misses a line it can see (a line is worth LineValue). Its true value is searched again,
            // since it may be a bound.
            if (style.Mistake > 0 && scored.Count > 1 && rng.NextDouble() < style.Mistake)
            {
                double second = Value(state, scored[1].Key, style, me, double.NegativeInfinity);
                if (second > scored[0].Value - LineValue / 3) return scored[1].Key;
            }
            // Among equal best moves, choose at random (seeded), so rivals aren't predictable.
            int ties = 1;
            while (ties < scored.Count && Math.Abs(scored[ties].Value - scored[0].Value) < 1e-9) ties++;
            return scored[rng.Next(ties)].Key;
        }

        static double Value(MatchState state, Move m, RivalStyle style, Side me, double alpha)
        {
            var next = state.Clone();
            next.Apply(m, false);
            return Search(next, style, me, style.Depth - 1, alpha, double.PositiveInfinity, false);
        }

        // Inner nodes consider plain drops and line choices only (chips at the root), which keeps
        // the search small enough for a browser.
        static double Search(MatchState s, RivalStyle style, Side me, int depth, double alpha, double beta, bool root)
        {
            if (s.Ended) return s.Winner == me ? Win + depth : s.Winner == Side.None ? 0 : -Win - depth;
            if (depth <= 0) return Evaluate(s, me, style);
            var moves = s.LegalMoves();
            var inner = new List<Move>();
            foreach (var m in moves) if (m.Kind == MoveKind.ChooseLine || (m.Kind == MoveKind.Drop && m.Chip == Chip.Plain)) inner.Add(m);
            if (inner.Count == 0) inner = moves;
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
                return Array.IndexOf(Centre, Math.Max(0, a.Column)).CompareTo(Array.IndexOf(Centre, Math.Max(0, b.Column)));
            });
            return list;
        }

        // Positive is good for `me`. Lines scored dominate; then open windows of four, with a bonus
        // for threats on the rows that suit each side (the first player wants odd rows).
        public static double Evaluate(MatchState s, Side me, RivalStyle style)
        {
            Side them = MatchState.Other(me);
            double v = (s.Score[(int)me] - s.Score[(int)them]) * LineValue;
            int[,] dirs = { { 1, 0 }, { 0, 1 }, { 1, 1 }, { 1, -1 } };
            for (int r = 0; r < s.Rows; r++)
                for (int c = 0; c < s.Columns; c++)
                    for (int d = 0; d < 4; d++)
                    {
                        int ec = c + 3 * dirs[d, 0], er = r + 3 * dirs[d, 1];
                        if (ec < 0 || ec >= s.Columns || er < 0 || er >= s.Rows) continue;
                        int mine = 0, theirs = 0, emptyRow = -1; bool dead = false;
                        for (int k = 0; k < 4 && !dead; k++)
                        {
                            var cell = s.At(c + k * dirs[d, 0], r + k * dirs[d, 1]);
                            switch (cell.State)
                            {
                                case CellState.Stone: case CellState.Wall: dead = true; break;
                                case CellState.Live: case CellState.Steaming:
                                    if (cell.Owner == me) mine++; else theirs++; break;
                                default: emptyRow = r + k * dirs[d, 1]; break;
                            }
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
