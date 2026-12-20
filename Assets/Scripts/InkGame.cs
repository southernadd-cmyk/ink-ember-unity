using System;
using System.Collections;
using System.Collections.Generic;
using System.Runtime.InteropServices;
using InkEmber.Rules;
using UnityEngine;

namespace InkEmber
{
    // The Unity side of a match: draws the board and runs the rival. The rules are in
    // Rules/InkRules.cs and the rival's play in Rules/InkAI.cs; the web page drives the player's
    // moves with SendMessage and reads every change through inkGameState.
    public sealed class InkGame : MonoBehaviour
    {
        public const int Columns = 7;
        public const int Rows = 8;
        private MatchState match;
        private RivalStyle rival = RivalStyle.Regular;
        private System.Random rng = new System.Random();
        private bool paused, rivalThinking;
        private int highlightColumn = -1;
        private Color highlightColour = new Color(0.64f, 0.24f, 0.19f);
        private bool justScored;
        private Texture2D solid;
        private string message = "Your turn. Choose a column.";
        private Texture2D paper, portrait, emptyInk, playerInk, rivalInk, stonePlayer, stoneRival, steamInk;
        private Font inkFont;
        private GUIStyle title, label, small, counter;

        // The player's kit for the first slice (docs/IMPROVEMENT-PLAN.md §6 step 3).
        private static Dictionary<Chip, int> PlayerKit()
        {
            return new Dictionary<Chip, int> { { Chip.Chilli, 1 }, { Chip.Gong, 1 }, { Chip.Steamer, 1 }, { Chip.Ember, 1 } };
        }

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] private static extern void InkStateChanged(string json);
#endif
        [Serializable] private sealed class PublicState
        {
            public int columns, rows, target, playerScore, rivalScore;
            public bool playerTurn, ended;
            public int winner;                 // 0 draw, 1 you, 2 rival (when ended)
            public string message, rival, rivalName;
            public int[] owners, states, chips; // per cell, index = row * columns + col
            public bool[] stones;
            public bool[] legal;               // plain drops open to you, per column
            public string[] moves;             // every legal move for you: "drop|chip|col|target", "seal|col", "choose|i"
            public string[] choices;           // when you must choose a line: each option in words
            public int lockedColumn = -1, forcedColumn = -1, seals;
            public string[] kitIds;            // your chips and charges left
            public int[] kitCharges;
            public string save = "";           // the position, for the page to keep (only at the start of your turn)
            public int lastColumn = -1, lastRow = -1, lastOwner;
        }

        // The match exists before any message from the page can arrive: SendMessage works before
        // the first frame, and Start only runs on the first frame.
        private void Awake()
        {
            if (match == null) NewMatch(RivalStyle.Regular);
        }

        private void Start()
        {
#if UNITY_WEBGL && !UNITY_EDITOR
            // Keep the surrounding HTML controls usable while the canvas exists.
            WebGLInput.captureAllKeyboardInput = false;
#endif
            paper = Resources.Load<Texture2D>("Paper");
            portrait = Resources.Load<Texture2D>("Regular");
            inkFont = Resources.Load<Font>("Kalam-Regular");
            emptyInk = MakeInk(new Color32(85, 80, 68, 255), false, false);
            playerInk = MakeInk(new Color32(40, 43, 37, 255), true, false);
            rivalInk = MakeInk(new Color32(159, 58, 46, 255), true, false);
            stonePlayer = MakeInk(new Color32(40, 43, 37, 255), true, true);
            stoneRival = MakeInk(new Color32(159, 58, 46, 255), true, true);
            steamInk = MakeInk(new Color32(150, 146, 134, 255), false, false);
            solid = new Texture2D(1, 1); solid.SetPixel(0, 0, Color.white); solid.Apply();
            Publish();
        }

        private void NewMatch(RivalStyle style)
        {
            rival = style;
            match = MatchState.New(PlayerKit(), style.Kit, Side.You, Columns, Rows, 2, 1);
            match.Seals[2] = style.Seals;
        }

        // Values accepted from the web wrapper are zero-based column indices: a plain counter.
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

        // "" or a rival id ("regular", "rider", "chef").
        public void ResetGame(string rivalId)
        {
            StopAllCoroutines();
            rivalThinking = false;
            NewMatch(string.IsNullOrEmpty(rivalId) ? rival : RivalStyle.ById(rivalId));
            paused = false;
            message = "New game against " + rival.Name + ". Your turn. Choose a column.";
            Publish();
        }

        // The page's pause menu: "1" holds the rival's move until "0".
        public void SetPaused(string value) { paused = value == "1"; }

        // The page's scan highlight, drawn on the board: "column|#rrggbb", column -1 for none.
        public void HighlightColumn(string value)
        {
            string[] parts = (value ?? "").Split('|');
            int col;
            highlightColumn = int.TryParse(parts[0], out col) && col >= 0 && col < Columns ? col : -1;
            Color colour;
            if (parts.Length > 1 && ColorUtility.TryParseHtmlString(parts[1], out colour)) highlightColour = colour;
        }

        // Restore a match the page saved: "rivalId~position". Anything that isn't a legal,
        // unfinished position is ignored.
        public void LoadState(string value)
        {
            string[] parts = (value ?? "").Split('~');
            if (parts.Length != 2) return;
            MatchState loaded = MatchState.Load(parts[1]);
            if (loaded == null || loaded.Columns != Columns || loaded.Rows != Rows) return;
            StopAllCoroutines();
            rivalThinking = false;
            rival = RivalStyle.ById(parts[0]);
            match = loaded;
            paused = false;
            message = match.Turn == Side.You ? "Game restored. Your turn. Choose a column." : "Game restored. " + rival.Name + " is thinking.";
            Publish();
            if (match.Turn == Side.Rival) StartCoroutine(RivalMove());
        }

        private IEnumerator RivalMove()
        {
            rivalThinking = true;
            // Long enough to see the rival's turn coming; longer after a line, so it can be read.
            yield return new WaitForSecondsRealtime(justScored ? 3.5f : 2f);
            justScored = false;
            while (!match.Ended && match.Turn == Side.Rival)
            {
                while (paused) yield return null;
                Move m = InkAI.Choose(match, rival, rng);
                if (m == null || !match.Apply(m)) break;
                message = Named(match.EventWords());
                if (!match.Ended && match.Turn == Side.Rival) { Publish(); yield return new WaitForSecondsRealtime(1.5f); }
            }
            rivalThinking = false;
            if (!match.Ended && match.Turn == Side.You)
                message += match.Pending != null ? "" : match.ForcedColumn >= 0 ? " Your turn: you must play in column " + (match.ForcedColumn + 1) + "." : " Your turn.";
            Publish();
        }

        private void Publish()
        {
            int n = Rows * Columns;
            bool yours = !match.Ended && match.Turn == Side.You && !rivalThinking;
            PublicState state = new PublicState
            {
                columns = Columns, rows = Rows, target = match.Target, playerScore = match.Score[1], rivalScore = match.Score[2],
                playerTurn = yours, ended = match.Ended, winner = (int)match.Winner, message = message,
                rival = rival.Id, rivalName = rival.Name,
                owners = new int[n], states = new int[n], chips = new int[n], stones = new bool[n], legal = new bool[Columns],
                lockedColumn = yours ? match.LockedColumn : -1, forcedColumn = yours ? match.ForcedColumn : -1, seals = match.Seals[1],
                lastColumn = match.LastColumn, lastRow = match.LastRow, lastOwner = (int)match.LastSide,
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
                if (match.Pending == null) state.save = rival.Id + "~" + match.Save();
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

        private void Update()
        {
#if UNITY_EDITOR || UNITY_STANDALONE
            if (Input.GetKeyDown(KeyCode.Alpha1)) PlayColumn("0");
            if (Input.GetKeyDown(KeyCode.Alpha2)) PlayColumn("1");
            if (Input.GetKeyDown(KeyCode.Alpha3)) PlayColumn("2");
            if (Input.GetKeyDown(KeyCode.Alpha4)) PlayColumn("3");
            if (Input.GetKeyDown(KeyCode.Alpha5)) PlayColumn("4");
            if (Input.GetKeyDown(KeyCode.Alpha6)) PlayColumn("5");
            if (Input.GetKeyDown(KeyCode.Alpha7)) PlayColumn("6");
            if (Input.GetKeyDown(KeyCode.R)) ResetGame("");
#endif
        }

        private void EnsureStyles()
        {
            if (title != null) return;
            title = new GUIStyle(GUI.skin.label) { font = inkFont, fontSize = 32, alignment = TextAnchor.MiddleCenter };
            label = new GUIStyle(GUI.skin.label) { font = inkFont, fontSize = 20, alignment = TextAnchor.MiddleCenter, wordWrap = true };
            small = new GUIStyle(GUI.skin.label) { font = inkFont, fontSize = 15, alignment = TextAnchor.MiddleCenter, wordWrap = true };
            counter = new GUIStyle(GUI.skin.label) { font = inkFont, fontSize = 23, alignment = TextAnchor.MiddleCenter };
            title.normal.textColor = label.normal.textColor = small.normal.textColor = new Color(0.17f, 0.16f, 0.13f);
            counter.normal.textColor = new Color(1f, 0.98f, 0.91f);
        }

        private void OnGUI()
        {
            EnsureStyles();
            if (paper != null) GUI.DrawTexture(new Rect(0, 0, Screen.width, Screen.height), paper, ScaleMode.ScaleAndCrop);
            float cell = Mathf.Min((Screen.height - 115f) / Rows, (Screen.width * 0.54f) / Columns);
            cell = Mathf.Max(20f, cell);
            float w = cell * Columns, h = cell * Rows, x = (Screen.width - w) / 2f, y = 80f;
            GUI.Label(new Rect(10, 8, Screen.width - 20, 40), "Ink & Ember", title);
            GUI.Label(new Rect(x, 49, w, 26), "You  " + match.Score[1] + "     ·     first to " + match.Target + "     ·     " + match.Score[2] + "  " + rival.Name, label);
            if (portrait != null && x > 150) GUI.DrawTexture(new Rect(Mathf.Max(10, x - 155), 125, 130, 160), portrait, ScaleMode.ScaleToFit, true);
            for (int row = 0; row < Rows; row++) for (int col = 0; col < Columns; col++)
            {
                Rect dest = new Rect(x + col * cell + 3, y + (Rows - 1 - row) * cell + 3, cell - 6, cell - 6);
                Cell c = match.At(col, row);
                bool mine = c.Owner == Side.You, stone = c.State == CellState.Stone;
                Texture2D ink = c.State == CellState.Empty ? emptyInk : c.State == CellState.Steaming ? steamInk : mine ? (stone ? stonePlayer : playerInk) : (stone ? stoneRival : rivalInk);
                GUI.DrawTexture(dest, ink, ScaleMode.ScaleToFit, true);
                if (c.State == CellState.Steaming) GUI.Label(dest, "~", counter);
                else if (c.State != CellState.Empty) GUI.Label(dest, (mine ? "●" : "◆") + ChipMark(c.Chip), counter);
                bool locked = match.Turn == Side.You && !match.Ended && (col == match.LockedColumn || (match.ForcedColumn >= 0 && col != match.ForcedColumn));
                if (locked && row == Rows - 1 && solid != null)
                {
                    Color before = GUI.color; GUI.color = new Color(0.64f, 0.24f, 0.19f, 0.18f);
                    GUI.DrawTexture(new Rect(x + col * cell, y, cell, h), solid); GUI.color = before;
                }
            }
            // The page's scan highlight: a thick frame round the column, in the hub's highlight colour.
            if (highlightColumn >= 0 && solid != null)
            {
                Rect col = new Rect(x + highlightColumn * cell - 2, y - 4, cell + 4, h + 8);
                float t = Mathf.Max(4f, cell * 0.08f);
                Color before = GUI.color;
                GUI.color = new Color(0.14f, 0.13f, 0.11f);
                DrawFrame(new Rect(col.x - t, col.y - t, col.width + 2 * t, col.height + 2 * t), t);
                GUI.color = highlightColour;
                DrawFrame(col, t);
                GUI.color = before;
            }
            if (match.LastRow >= 0 && solid != null)
            {
                Rect dot = new Rect(x + match.LastColumn * cell + cell * 0.42f, y + (Rows - 1 - match.LastRow) * cell + cell * 0.04f, cell * 0.16f, cell * 0.08f);
                Color before = GUI.color; GUI.color = new Color(0.14f, 0.13f, 0.11f); GUI.DrawTexture(dot, solid); GUI.color = before;
            }
            GUI.Label(new Rect(x, y + h + 5, w, 50), message, small);
#if UNITY_EDITOR || UNITY_STANDALONE
            GUI.Label(new Rect(10, Screen.height - 30, Screen.width - 20, 24), "Editor: press 1–7 to play; R restarts.", small);
#endif
        }

        // A letter on chip counters, so they can be told apart without colour.
        private static string ChipMark(Chip chip)
        {
            switch (chip)
            {
                case Chip.Chilli: return "c"; case Chip.Gong: return "g"; case Chip.Ember: return "e";
                case Chip.Steamer: return "s"; case Chip.Spark: return "k"; case Chip.Sesame: return "m"; case Chip.Brush: return "b";
                default: return "";
            }
        }

        private void DrawFrame(Rect r, float t)
        {
            GUI.DrawTexture(new Rect(r.x, r.y, r.width, t), solid);
            GUI.DrawTexture(new Rect(r.x, r.yMax - t, r.width, t), solid);
            GUI.DrawTexture(new Rect(r.x, r.y, t, r.height), solid);
            GUI.DrawTexture(new Rect(r.xMax - t, r.y, t, r.height), solid);
        }

        // Small deterministic procedural ink texture. This is placeholder art,
        // not physically hand-painted; owner glyphs distinguish counters too.
        private static Texture2D MakeInk(Color32 colour, bool filled, bool square)
        {
            const int size = 96;
            var texture = new Texture2D(size, size, TextureFormat.RGBA32, false);
            texture.wrapMode = TextureWrapMode.Clamp;
            var pixels = new Color32[size * size];
            for (int y = 0; y < size; y++) for (int x = 0; x < size; x++)
            {
                float dx = (x - 48f) / 42f, dy = (y - 48f) / 42f;
                float distance = square ? Mathf.Max(Mathf.Abs(dx), Mathf.Abs(dy)) : Mathf.Sqrt(dx * dx + dy * dy);
                float wobble = 0.025f * Mathf.Sin(x * 0.19f + y * 0.11f) + 0.012f * Mathf.Sin(x * 0.37f - y * 0.23f);
                bool visible = filled ? distance < 0.91f + wobble : distance > 0.84f + wobble && distance < 0.91f + wobble;
                pixels[y * size + x] = visible ? colour : new Color32(0, 0, 0, 0);
            }
            texture.SetPixels32(pixels); texture.Apply(false, true); return texture;
        }
    }
}
