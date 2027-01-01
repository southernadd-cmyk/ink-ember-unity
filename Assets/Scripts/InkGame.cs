using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using InkEmber.Rules;
#if !INK_BROWSER_2D
using UnityEngine;
#endif

namespace InkEmber
{
    // The Unity side of a match: shows the board (TowerView) and runs the rival. The rules are in
    // Rules/InkRules.cs and the rival's play in Rules/InkAI.cs; the web page drives the player's
    // moves with SendMessage and reads every change through inkGameState.
    public sealed partial class InkGame
#if !INK_BROWSER_2D
        : MonoBehaviour
#endif
    {
        // Set in the generated scene (Assets/Editor/BuildWeb.cs), so the build includes the Ink shaders.
#if !INK_BROWSER_2D
        public Material washMaterial, glowMaterial, paperMaterial, blotMaterial, grainMaterial;
#endif

        private MatchState match;
#if INK_BROWSER_2D
        private BrowserView view;
        private float Now => (float)browserClock.Elapsed.TotalSeconds;
#else
        private TowerView view;
        private float Now => Time.realtimeSinceStartup;
#endif
        private RivalStyle rival = RivalStyle.Regular;
        private string board = "tower4";
        private System.Random rng = new System.Random();
        private bool paused, rivalThinking, justScored;
        private string message = "";
        // Two players on one device: Ink (the "You" side) and Ember (the "Rival" side) take turns; no AI.
        private bool friend;
        // A puzzle: its id, and how many of your moves are left to make a line in.
        private Puzzle puzzle;
        private int puzzleLeft;
        private string RivalId { get { return friend ? "friend" : rival.Id; } }
        private string RivalName { get { return friend ? "Ember" : rival.Name; } }

        // Two chips each, both about locking spots: Chilli locks a spot next to it, Spark its own spot,
        // for the other side's next turn. No seals. The other chips stay in the rules, out of play.
        private const bool ChipsInPlay = true;
        private static readonly Chip[] ChipsUsed = { Chip.Chilli, Chip.Spark };
        private static Dictionary<Chip, int> Only(Dictionary<Chip, int> kit)
        {
            var d = new Dictionary<Chip, int>();
            foreach (var kv in kit) if (Array.IndexOf(ChipsUsed, kv.Key) >= 0) d[kv.Key] = kv.Value;
            return d;
        }
        private static readonly Dictionary<Chip, int> NoChips = new Dictionary<Chip, int>();

        // The player's kit for the first slice (docs/IMPROVEMENT-PLAN.md §6 step 3).
        private static Dictionary<Chip, int> PlayerKit()
        {
            if (!ChipsInPlay) return NoChips;
            return new Dictionary<Chip, int> { { Chip.Chilli, 1 }, { Chip.Spark, 1 } };
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] private static extern void InkStateChanged(string json);
#endif
        [Serializable] internal sealed class PublicState
        {
            public int columns, rows, width, depth, target, playerScore, rivalScore;   // columns: spots (width × depth); rows: trays
            public string board, view;         // "tower4", "tower5" or "flat"; "tower", "trays" or "flat"
            public bool playerTurn, ended;
            public int winner;                 // 0 draw, 1 you, 2 rival (when ended)
            public string message, rival, rivalName;
            public int turnSide, first;        // whose move it is and who started: 1 you (Ink), 2 the rival (Ember)
            public string puzzle, puzzleHint;  // a puzzle's id ("" in a match) and its hint
            public int puzzleLeft;             // your moves left in a puzzle
            public int[] owners, states, chips; // per cell, index = row * columns + spot
            public bool[] stones;
            public bool[] legal;               // plain drops open to you, per spot
            public string[] moves;             // every legal move for you: "drop|chip|spot|target", "seal|spot", "choose|i"
            public string[] choices;           // when you must choose a line: each option in words
            public int lockedColumn = -1, forcedColumn = -1, seals;
            public string[] kitIds;            // your chips and charges left
            public int[] kitCharges;
            public string save = "";           // stable turn position; puzzles have their own envelope
            public bool puzzleRestoreFailed;   // return control without replacing a saved puzzle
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
#if INK_BROWSER_2D
                view = new BrowserView();
#else
                view = gameObject.AddComponent<TowerView>();
                view.wash = washMaterial; view.glow = glowMaterial; view.paper = paperMaterial;
                view.blot = blotMaterial; view.grain = grainMaterial;
#endif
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
        private void NewMatch(RivalStyle style, string boardId, Side first = Side.You)
        {
            rival = style;
            puzzle = null;
            board = boardId == "tower5" || boardId == "flat" ? boardId : "tower4";
            // In a two-player game both sides get the player's kit; a rival brings its own chips.
            var rivalKit = !ChipsInPlay ? NoChips : friend ? PlayerKit() : Only(style.Kit);
            if (board == "tower5") match = MatchState.New(PlayerKit(), rivalKit, first, 5, 5, 3, 0, 5);
            else if (board == "flat") match = MatchState.New(PlayerKit(), rivalKit, first, 7, 8, 2, 0, 1);
            else match = MatchState.New(PlayerKit(), rivalKit, first, 4, 4, 2, 0, 4);
            match.Seals[2] = 0;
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
            if (match.Ended || (match.Turn != Side.You && !friend) || rivalThinking) return;
            Side mover = match.Turn;
            int before = match.Score[1];
            bool choosing = match.Pending != null;
            if (!match.Apply(m)) return;
            view.Show(match, false);
            justScored = match.Score[1] > before;
            message = Named(match.EventWords());
            // A puzzle runs out after its moves: a line on the last one still counts.
            if (puzzle != null && mover == Side.You && !choosing && m.Kind != MoveKind.ChooseLine && !match.Ended && match.Pending == null && --puzzleLeft <= 0)
            {
                match.Ended = true; match.Winner = Side.Rival;
                message += " Out of moves: no line this time.";
            }
            AfterMove();
        }

        // The engine says "the rival"; the page says who.
        private string Named(string words)
        {
            if (friend)
            {
                // Two players: the engine's "you" is Ink and its "rival" is Ember.
                words = words.Replace("The rival's", "Ember's").Replace("the rival's", "Ember's").Replace("The rival", "Ember").Replace("the rival", "Ember");
                words = words.Replace("You win", "Ink wins").Replace("You have", "Ink has").Replace("you have", "Ink has");
                return System.Text.RegularExpressions.Regex.Replace(words, @"\b([Yy]our|[Yy]ou)\b", w => w.Value.ToLower() == "your" ? "Ink's" : "Ink");
            }
            string lower = rival.Name.StartsWith("The ") ? "the " + rival.Name.Substring(4) : rival.Name;
            return words.Replace("The rival's", rival.Name + "'s").Replace("the rival's", lower + "'s")
                        .Replace("The rival", rival.Name).Replace("the rival", lower);
        }

        private void AfterMove()
        {
            if (!match.Ended && match.Pending == null) message += TurnWords();
            Publish();
            if (!match.Ended && match.Turn == Side.Rival && !friend) StartCoroutine(RivalMove());
        }

        private string TurnWords()
        {
            if (friend) return match.Turn == Side.You ? " Ink's turn." : " Ember's turn.";
            if (match.Turn != Side.You) return "";
            if (puzzle != null) return puzzleLeft == 1 ? " Your turn: last move." : " Your turn: " + puzzleLeft + " moves left.";
            return " Your turn.";
        }

        public void RequestState(string ignored) { Publish(); }

        // "rivalId|board": a rival ("regular", "rider", "chef") and a board ("tower4", "tower5", "flat").
        // Either part may be left out to keep the last one.
        // A third part, "rival", lets the other side start; the rival "friend" is two players on one device.
        public void ResetGame(string value)
        {
            string[] parts = (value ?? "").Split('|');
            if (parts[0].Length > 0) friend = parts[0] == "friend";
            RivalStyle style = parts[0].Length > 0 && !friend ? RivalStyle.ById(parts[0]) : rival;
            string boardId = parts.Length > 1 && parts[1].Length > 0 ? parts[1] : board;
            Side first = parts.Length > 2 && parts[2] == "rival" ? Side.Rival : Side.You;
            StopAllCoroutines();
            rivalThinking = false;
            NewMatch(style, boardId, first);
            view.Show(match, true);
            paused = false;
            if (friend) message = "New game for two players. Ink plays black, Ember plays red." + TurnWords() + " " + ChooseWords();
            else message = "New game against " + rival.Name + "." + (first == Side.You ? " Your turn. " + ChooseWords() : " " + rival.Name + " starts.");
            Publish();
            if (first == Side.Rival && !friend) StartCoroutine(RivalMove());
        }

        // A puzzle by id ("p1"…): its position, plain counters only, the Monk replying.
        public void StartPuzzle(string id)
        {
            Puzzle p = InkPuzzles.ById(id);
            if (p == null) return;
            StopAllCoroutines();
            rivalThinking = false;
            friend = false;
            rival = RivalStyle.Chef;
            board = "tower4";
            match = p.Start();
            puzzle = p; puzzleLeft = p.Moves;
            view.Show(match, true);
            paused = false;
            message = p.Title + ". " + (p.Intro != null ? p.Intro + " " : "") + "Make a line in " + (p.Moves == 1 ? "one move." : p.Moves + " moves, whatever the Monk plays.") + TurnWords() + " " + ChooseWords();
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
#if !INK_BROWSER_2D
            Color colour = new Color(1f, 0.82f, 0.25f), parsed;
            if (parts.Length > 1 && ColorUtility.TryParseHtmlString(parts[1], out parsed)) colour = parsed;
            view.Highlight(spots, colour, parts.Length > 2 ? parts[2] : "");
#endif
            // The HTML fallback marks scan choices in its own board renderer.
        }

        // "left" or "right": turn the tower a quarter.
        public void TurnView(string value)
        {
#if !INK_BROWSER_2D
            view.Turn(value == "left" ? -1 : 1);
            Publish();
#endif
        }

        // "tower" or "trays" (side by side).
        public void SetView(string value)
        {
#if !INK_BROWSER_2D
            view.SetMode(value == "trays" ? TowerView.Mode.Trays : TowerView.Mode.Tower);
            Publish();
#endif
        }

        // "1": fades instead of falling, bouncing and stamping.
        public void SetReducedMotion(string value) { view.tuning.reducedMotion = value == "1"; }

        // Restore a match the page saved: "rivalId~position". Anything that isn't a legal,
        // unfinished position is ignored.
        public void LoadState(string value)
        {
            // "rivalId~position", or with "~takeback" when the page is taking a move back.
            string[] parts = (value ?? "").Split('~');
            if (parts[0] == "puzzle")
            {
                // No takeback or mid-rival-turn puzzle state. On malformed data, let the page
                // offer a safe fresh start instead of silently replacing progress.
                Puzzle p = parts.Length == 4 ? InkPuzzles.ById(parts[1]) : null;
                int left = 0;
                MatchState resumed = p != null && int.TryParse(parts[2], out left)
                    ? InkPuzzles.Restore(p, left, parts[3]) : null;
                if (resumed == null) { Publish(true); return; }
                StopAllCoroutines();
                rivalThinking = false; justScored = false; friend = false;
                rival = RivalStyle.Chef; board = "tower4";
                puzzle = p; puzzleLeft = left; match = resumed;
                view.Show(match, true); paused = false;
                message = p.Title + ". Puzzle restored." + TurnWords() + " " + ChooseWords();
                Publish();
                return;
            }
            if (parts.Length != 2 && parts.Length != 3) return;
            bool takeback = parts.Length == 3 && parts[2] == "takeback";
            MatchState loaded = MatchState.Load(parts[1]);
            if (loaded == null) return;
            for (int side = 1; side <= 2; side++)   // only the chips in play now: older saves lose the rest
            {
                for (int k = 0; k < loaded.Charges[side].Length; k++) if (!ChipsInPlay || Array.IndexOf(ChipsUsed, (Chip)k) < 0) loaded.Charges[side][k] = 0;
                loaded.Seals[side] = 0;
            }
            StopAllCoroutines();
            rivalThinking = false;
            friend = parts[0] == "friend";
            if (!friend) rival = RivalStyle.ById(parts[0]);
            puzzle = null;
            match = loaded;
            board = BoardOf(match);
            view.Show(match, true);
            paused = false;
            string opening = takeback ? "Move taken back." : "Game restored.";
            message = friend || match.Turn == Side.You ? opening + TurnWords() + " " + ChooseWords() : opening + " " + rival.Name + " is thinking.";
            Publish();
            if (match.Turn == Side.Rival && !friend) StartCoroutine(RivalMove());
        }

        private IEnumerator RivalMove()
        {
            rivalThinking = true;
            // Long enough to see the rival's turn coming; longer after a line, so it can be read.
            float delay = justScored ? view.tuning.rivalDelayAfterLine : view.tuning.rivalDelay;
            justScored = false;
            float start = Now;
            while (view.Busy || Now - start < delay) yield return null;
            while (!match.Ended && match.Turn == Side.Rival)
            {
                while (paused) yield return null;
                // Think a little each frame, so the board keeps moving while the rival thinks.
                var thinker = new InkAI.Thinker(match, rival, rng);
                float frame = Now;
                while (!thinker.Step())
                {
                    if (Now - frame > 0.012f) { yield return null; frame = Now; }
                }
                Move m = thinker.Result;
                if (m == null || !match.Apply(m)) break;
                view.Show(match, false);
                message = Named(match.EventWords());
                if (!match.Ended && match.Turn == Side.Rival)
                {
                    Publish();
                    float wait = Now;
                    while (view.Busy || Now - wait < view.tuning.rivalStepDelay) yield return null;
                }
            }
            rivalThinking = false;
            if (!match.Ended && match.Turn == Side.You)
                message += match.Pending != null ? "" : match.ForcedColumn >= 0 ? " Your turn: you must play in " + match.SpotName(match.ForcedColumn) + "." : TurnWords();
            Publish();
        }

        private void Publish(bool puzzleRestoreFailed = false)
        {
            int n = match.Rows * match.Columns;
            bool yours = !match.Ended && (match.Turn == Side.You || friend) && !rivalThinking;
            Side me = friend ? match.Turn : Side.You, them = MatchState.Other(me);
            PublicState state = new PublicState
            {
                columns = match.Columns, rows = match.Rows, width = match.Width, depth = match.Depth, target = match.Target,
                board = board, view = view.ModeName,
                playerScore = match.Score[1], rivalScore = match.Score[2],
                playerTurn = yours, ended = match.Ended, winner = (int)match.Winner, message = message,
                rival = RivalId, rivalName = RivalName, turnSide = (int)match.Turn, first = (int)match.First,
                puzzle = puzzle != null ? puzzle.Id : "", puzzleLeft = puzzle != null ? puzzleLeft : 0, puzzleHint = puzzle != null ? puzzle.Hint : "",
                puzzleRestoreFailed = puzzleRestoreFailed,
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
                    state.save = puzzle != null
                        ? "puzzle~" + puzzle.Id + "~" + puzzleLeft + "~" + match.Save()
                        : RivalId + "~" + match.Save();
                    state.wins = match.LineSpots(me).ToArray();
                    state.threats = match.LineSpots(them).ToArray();
                    state.gifts = match.GiftSpots(me).ToArray();
                }
            }
            state.moves = moves.ToArray();
            state.choices = choices.ToArray();
            var ids = new List<string>(); var charges = new List<int>();
            foreach (ChipInfo info in Chips.All)
                if (info.Chip != Chip.Plain && match.Charges[(int)me][(int)info.Chip] > 0) { ids.Add(info.Id); charges.Add(match.Charges[(int)me][(int)info.Chip]); }
            state.kitIds = ids.ToArray(); state.kitCharges = charges.ToArray();
#if INK_BROWSER_2D
            BrowserPublish(state);
#elif UNITY_WEBGL && !UNITY_EDITOR
            InkStateChanged(JsonUtility.ToJson(state));
#endif
        }
    }
}
