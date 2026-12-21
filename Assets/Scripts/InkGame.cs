using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using InkEmber.Rules;
using UnityEngine;

namespace InkEmber
{
    // The Unity side of a match: shows the board (TowerView) and runs the rival. The rules are in
    // Rules/InkRules.cs and the rival's play in Rules/InkAI.cs; the web page drives the player's
    // moves with SendMessage and reads every change through inkGameState.
    public sealed class InkGame : MonoBehaviour
    {
        // Set in the generated scene (Assets/Editor/BuildWeb.cs), so the build includes the Ink shaders.
        public Material washMaterial, glowMaterial, paperMaterial, blotMaterial, grainMaterial;

        private MatchState match;
        private TowerView view;
        private RivalStyle rival = RivalStyle.Regular;
        private string board = "tower4";
        private System.Random rng = new System.Random();
        private bool paused, rivalThinking, justScored;
        private string message = "";

        // Chips and seals are out of play for now: the tower is enough to learn. The rules still know them
        // (and the tests still cover them); set this to bring them back for both sides.
        private const bool ChipsInPlay = false;
        private static readonly Dictionary<Chip, int> NoChips = new Dictionary<Chip, int>();

        // The player's kit for the first slice (docs/IMPROVEMENT-PLAN.md §6 step 3).
        private static Dictionary<Chip, int> PlayerKit()
        {
            if (!ChipsInPlay) return NoChips;
            return new Dictionary<Chip, int> { { Chip.Chilli, 1 }, { Chip.Gong, 1 }, { Chip.Steamer, 1 }, { Chip.Ember, 1 } };
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] private static extern void InkStateChanged(string json);
#endif
        [Serializable] private sealed class PublicState
        {
            public int columns, rows, width, depth, target, playerScore, rivalScore;   // columns: spots (width × depth); rows: trays
            public string board, view;         // "tower4", "tower5" or "flat"; "tower", "trays" or "flat"
            public bool playerTurn, ended;
            public int winner;                 // 0 draw, 1 you, 2 rival (when ended)
            public string message, rival, rivalName;
            public int[] owners, states, chips; // per cell, index = row * columns + spot
            public bool[] stones;
            public bool[] legal;               // plain drops open to you, per spot
            public string[] moves;             // every legal move for you: "drop|chip|spot|target", "seal|spot", "choose|i"
            public string[] choices;           // when you must choose a line: each option in words
            public int lockedColumn = -1, forcedColumn = -1, seals;
            public string[] kitIds;            // your chips and charges left
            public int[] kitCharges;
            public string save = "";           // the position, for the page to keep (only at the start of your turn)
            public int lastColumn = -1, lastRow = -1, lastOwner;
            public int[] wins, threats, gifts;  // on your turn: spots where you can make a line, where the rival
                                               // could, and where your counter would give the rival one above it
        }

        // The match and the view exist before any message from the page can arrive: SendMessage works
        // before the first frame, and Start only runs on the first frame.
        private void Awake()
        {
            if (view == null)
            {
                view = gameObject.AddComponent<TowerView>();
                view.wash = washMaterial; view.glow = glowMaterial; view.paper = paperMaterial;
                view.blot = blotMaterial; view.grain = grainMaterial;
            }
            if (match == null) { NewMatch(RivalStyle.Regular, board); view.Show(match, true); }
        }

        private void Start()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            // Keep the surrounding HTML controls usable while the canvas exists.
            WebGLInput.captureAllKeyboardInput = false;
#endif
            Publish();
        }

        // Boards: the 4×4×4 tower (first to 2), the 5×5×5 tower (first to 3), the flat 7×8 board.
        private void NewMatch(RivalStyle style, string boardId)
        {
            rival = style;
            board = boardId == "tower5" || boardId == "flat" ? boardId : "tower4";
            var rivalKit = ChipsInPlay ? style.Kit : NoChips;
            int seals = ChipsInPlay ? 1 : 0;
            if (board == "tower5") match = MatchState.New(PlayerKit(), rivalKit, Side.You, 5, 5, 3, seals, 5);
            else if (board == "flat") match = MatchState.New(PlayerKit(), rivalKit, Side.You, 7, 8, 2, seals, 1);
            else match = MatchState.New(PlayerKit(), rivalKit, Side.You, 4, 4, 2, seals, 4);
            match.Seals[2] = ChipsInPlay ? style.Seals : 0;
        }

        private static string BoardOf(MatchState s)
        {
            return s.Depth == 1 ? "flat" : s.Width >= 5 ? "tower5" : "tower4";
        }

        private string ChooseWords() { return match.IsTower ? "Choose a spot." : "Choose a column."; }

        // Values accepted from the web wrapper are zero-based spot indices: a plain counter.
        public void PlayColumn(string value)
        {
            int col;
            if (!int.TryParse(value, out col)) return;
            Play(Move.Drop(Chip.Plain, col));
        }

        // Any move, in the form the page gets in PublicState.moves.
        public void PlayMove(string value)
        {
            Move m = ParseMove(value);
            if (m != null) Play(m);
        }

        private static Move ParseMove(string value)
        {
            string[] p = (value ?? "").Split('|');
            int a, b;
            switch (p[0])
            {
                case "drop":
                    Chip chip;
                    if (p.Length < 3 || !Chips.TryParse(p[1], out chip) || !int.TryParse(p[2], out a)) return null;
                    b = p.Length > 3 && int.TryParse(p[3], out b) ? b : -1;
                    return Move.Drop(chip, a, b);
                case "seal": return p.Length > 1 && int.TryParse(p[1], out a) ? Move.Seal(a) : null;
                case "choose": return p.Length > 1 && int.TryParse(p[1], out a) ? Move.Choose(a) : null;
            }
            return null;
        }

        private static string MoveText(Move m)
        {
            switch (m.Kind)
            {
                case MoveKind.Seal: return "seal|" + m.Column;
                case MoveKind.ChooseLine: return "choose|" + m.Target;
                default: return "drop|" + Chips.Get(m.Chip).Id + "|" + m.Column + "|" + m.Target;
            }
        }

        private void Play(Move m)
        {
            if (match.Ended || match.Turn != Side.You || rivalThinking) return;
            int before = match.Score[1];
            if (!match.Apply(m)) return;
            view.Show(match, false);
            justScored = match.Score[1] > before;
            message = Named(match.EventWords());
            AfterMove();
        }

        // The engine says "the rival"; the page says who.
        private string Named(string words)
        {
            string lower = rival.Name.StartsWith("The ") ? "the " + rival.Name.Substring(4) : rival.Name;
            return words.Replace("The rival's", rival.Name + "'s").Replace("the rival's", lower + "'s")
                        .Replace("The rival", rival.Name).Replace("the rival", lower);
        }

        private void AfterMove()
        {
            if (!match.Ended && match.Turn == Side.You && match.Pending == null) message += " Your turn.";
            Publish();
            if (!match.Ended && match.Turn == Side.Rival) StartCoroutine(RivalMove());
        }

        public void RequestState(string ignored) { Publish(); }

        // "rivalId|board": a rival ("regular", "rider", "chef") and a board ("tower4", "tower5", "flat").
        // Either part may be left out to keep the last one.
        public void ResetGame(string value)
        {
            string[] parts = (value ?? "").Split('|');
            RivalStyle style = parts[0].Length > 0 ? RivalStyle.ById(parts[0]) : rival;
            string boardId = parts.Length > 1 && parts[1].Length > 0 ? parts[1] : board;
            StopAllCoroutines();
            rivalThinking = false;
            NewMatch(style, boardId);
            view.Show(match, true);
            paused = false;
            message = "New game against " + rival.Name + ". Your turn. " + ChooseWords();
            Publish();
        }

        // The page's pause menu: "1" holds the rival's move until "0".
        public void SetPaused(string value) { paused = value == "1"; }

        // The page's scan highlight, drawn on the board: "spot,spot,…|#rrggbb|label", or "-1" for none.
        // The label ("ROW B", "B3") floats over the highlighted spots.
        public void HighlightColumn(string value)
        {
            string[] parts = (value ?? "").Split('|');
            var spots = new List<int>();
            foreach (string part in parts[0].Split(','))
            {
                int spot;
                if (int.TryParse(part, out spot) && spot >= 0 && spot < match.Columns) spots.Add(spot);
            }
            Color colour = new Color(1f, 0.82f, 0.25f), parsed;
            if (parts.Length > 1 && ColorUtility.TryParseHtmlString(parts[1], out parsed)) colour = parsed;
            view.Highlight(spots, colour, parts.Length > 2 ? parts[2] : "");
        }

        // "left" or "right": turn the tower a quarter.
        public void TurnView(string value)
        {
            view.Turn(value == "left" ? -1 : 1);
            Publish();
        }

        // "tower" or "trays" (side by side).
        public void SetView(string value)
        {
            view.SetMode(value == "trays" ? TowerView.Mode.Trays : TowerView.Mode.Tower);
            Publish();
        }

        // "1": fades instead of falling, bouncing and stamping.
        public void SetReducedMotion(string value) { view.tuning.reducedMotion = value == "1"; }

        // Restore a match the page saved: "rivalId~position". Anything that isn't a legal,
        // unfinished position is ignored.
        public void LoadState(string value)
        {
            string[] parts = (value ?? "").Split('~');
            if (parts.Length != 2) return;
            MatchState loaded = MatchState.Load(parts[1]);
            if (loaded == null) return;
            if (!ChipsInPlay)                       // a game saved while chips were in play: carry on without them
            {
                for (int side = 1; side <= 2; side++) { Array.Clear(loaded.Charges[side], 0, loaded.Charges[side].Length); loaded.Seals[side] = 0; }
            }
            StopAllCoroutines();
            rivalThinking = false;
            rival = RivalStyle.ById(parts[0]);
            match = loaded;
            board = BoardOf(match);
            view.Show(match, true);
            paused = false;
            message = match.Turn == Side.You ? "Game restored. Your turn. " + ChooseWords() : "Game restored. " + rival.Name + " is thinking.";
            Publish();
            if (match.Turn == Side.Rival) StartCoroutine(RivalMove());
        }

        private IEnumerator RivalMove()
        {
            rivalThinking = true;
            // Long enough to see the rival's turn coming; longer after a line, so it can be read.
            float delay = justScored ? 3.5f : 2f;
            justScored = false;
            float start = Time.realtimeSinceStartup;
            while (view.Busy || Time.realtimeSinceStartup - start < delay) yield return null;
            while (!match.Ended && match.Turn == Side.Rival)
            {
                while (paused) yield return null;
                // Think a little each frame, so the board keeps moving while the rival thinks.
                var thinker = new InkAI.Thinker(match, rival, rng);
                float frame = Time.realtimeSinceStartup;
                while (!thinker.Step())
                {
                    if (Time.realtimeSinceStartup - frame > 0.012f) { yield return null; frame = Time.realtimeSinceStartup; }
                }
                Move m = thinker.Result;
                if (m == null || !match.Apply(m)) break;
                view.Show(match, false);
                message = Named(match.EventWords());
                if (!match.Ended && match.Turn == Side.Rival)
                {
                    Publish();
                    float wait = Time.realtimeSinceStartup;
                    while (view.Busy || Time.realtimeSinceStartup - wait < 1.5f) yield return null;
                }
            }
            rivalThinking = false;
            if (!match.Ended && match.Turn == Side.You)
                message += match.Pending != null ? "" : match.ForcedColumn >= 0 ? " Your turn: you must play in " + match.SpotName(match.ForcedColumn) + "." : " Your turn.";
            Publish();
        }

        private void Publish()
        {
            int n = match.Rows * match.Columns;
            bool yours = !match.Ended && match.Turn == Side.You && !rivalThinking;
            PublicState state = new PublicState
            {
                columns = match.Columns, rows = match.Rows, width = match.Width, depth = match.Depth, target = match.Target,
                board = board, view = view.ModeName,
                playerScore = match.Score[1], rivalScore = match.Score[2],
                playerTurn = yours, ended = match.Ended, winner = (int)match.Winner, message = message,
                rival = rival.Id, rivalName = rival.Name,
                owners = new int[n], states = new int[n], chips = new int[n], stones = new bool[n], legal = new bool[match.Columns],
                lockedColumn = yours ? match.LockedColumn : -1, forcedColumn = yours ? match.ForcedColumn : -1, seals = match.Seals[1],
                lastColumn = match.LastColumn, lastRow = match.LastRow, lastOwner = (int)match.LastSide,
                wins = new int[0], threats = new int[0], gifts = new int[0],
            };
            for (int i = 0; i < n; i++)
            {
                state.owners[i] = (int)match.Cells[i].Owner;
                state.states[i] = (int)match.Cells[i].State;
                state.chips[i] = (int)match.Cells[i].Chip;
                state.stones[i] = match.Cells[i].State == CellState.Stone;
            }
            var moves = new List<string>();
            var choices = new List<string>();
            if (yours)
            {
                foreach (Move m in match.LegalMoves())
                {
                    moves.Add(MoveText(m));
                    if (m.Kind == MoveKind.Drop && m.Chip == Chip.Plain) state.legal[m.Column] = true;
                }
                if (match.Pending != null) foreach (int[] option in match.Pending.Options) choices.Add(match.LineWords(option));
                if (match.Pending == null)
                {
                    state.save = rival.Id + "~" + match.Save();
                    state.wins = match.LineSpots(Side.You).ToArray();
                    state.threats = match.LineSpots(Side.Rival).ToArray();
                    state.gifts = match.GiftSpots(Side.You).ToArray();
                }
            }
            state.moves = moves.ToArray();
            state.choices = choices.ToArray();
            var ids = new List<string>(); var charges = new List<int>();
            foreach (ChipInfo info in Chips.All)
                if (info.Chip != Chip.Plain && match.Charges[1][(int)info.Chip] > 0) { ids.Add(info.Id); charges.Add(match.Charges[1][(int)info.Chip]); }
            state.kitIds = ids.ToArray(); state.kitCharges = charges.ToArray();
#if UNITY_WEBGL && !UNITY_EDITOR
            InkStateChanged(JsonUtility.ToJson(state));
#endif
        }
    }
}
