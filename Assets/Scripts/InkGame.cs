using System;
using System.Collections;
using System.Runtime.InteropServices;
using UnityEngine;

namespace InkEmber
{
    // Prototype: first to two lines. Solidified counters remain on the board but
    // no longer count towards future lines. Browser controls live in the template.
    public sealed class InkGame : MonoBehaviour
    {
        public const int Columns = 7;
        public const int Rows = 8;
        private const int Player = 1, Rival = 2, Target = 2;
        private readonly int[,] board = new int[Rows, Columns];
        private readonly bool[,] stone = new bool[Rows, Columns];
        private int playerScore, rivalScore;
        private bool playerTurn = true, ended, paused;
        private int highlightColumn = -1;
        private Color highlightColour = new Color(0.64f, 0.24f, 0.19f);
        private bool justScored;
        private Texture2D solid;
        private string message = "Your turn. Choose a column.";
        private Texture2D paper, portrait, emptyInk, playerInk, rivalInk, stonePlayer, stoneRival;
        private Font inkFont;
        private GUIStyle title, label, small, counter;
        private static readonly int[] Order = { 3, 2, 4, 1, 5, 0, 6 };

#if UNITY_WEBGL && !UNITY_EDITOR
        [DllImport("__Internal")] private static extern void InkStateChanged(string json);
#endif
        [Serializable] private sealed class PublicState
        {
            public int columns, rows, playerScore, rivalScore;
            public bool playerTurn, ended;
            public string message;
            public string[] cells;
            public bool[] legal;
            public int[] owners;
            public bool[] stones;
            public int lastColumn = -1, lastRow = -1, lastOwner;
        }

        // A saved match from the web page, restored with LoadState. Same shape as the owners, stones,
        // scores and turn in PublicState.
        [Serializable] private sealed class SavedMatch
        {
            public int[] owners;
            public bool[] stones;
            public int playerScore, rivalScore;
            public bool playerTurn;
        }
        private int lastColumn = -1, lastRow = -1, lastOwner;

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
            solid = new Texture2D(1, 1); solid.SetPixel(0, 0, Color.white); solid.Apply();
            Publish();
        }

        // Values accepted from the web wrapper are zero-based column indices.
        public void PlayColumn(string value)
        {
            int col;
            if (!int.TryParse(value, out col) || !playerTurn || ended || col < 0 || col >= Columns) return;
            int row = Landing(col);
            if (row < 0) return;
            board[row, col] = Player;
            lastColumn = col; lastRow = row; lastOwner = Player;
            message = "You placed a counter in column " + (col + 1) + ", row " + (row + 1) + ".";
            justScored = ResolveLine(row, col, Player);
            if (CheckEnd()) { Publish(); return; }
            playerTurn = false;
            Publish();
            StartCoroutine(RivalMove());
        }

        public void RequestState(string ignored) { Publish(); }

        public void ResetGame(string ignored)
        {
            StopAllCoroutines();
            Array.Clear(board, 0, board.Length);
            Array.Clear(stone, 0, stone.Length);
            playerScore = rivalScore = 0;
            playerTurn = true;
            ended = false;
            paused = false;
            lastColumn = lastRow = -1; lastOwner = 0;
            message = "New game. Your turn. Choose a column.";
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

        // Restore a match saved by the page. Anything that isn't a legal position is ignored.
        public void LoadState(string json)
        {
            SavedMatch saved;
            try { saved = JsonUtility.FromJson<SavedMatch>(json); } catch (Exception) { return; }
            if (saved == null || saved.owners == null || saved.stones == null ||
                saved.owners.Length != Rows * Columns || saved.stones.Length != Rows * Columns ||
                saved.playerScore < 0 || saved.rivalScore < 0 || saved.playerScore >= Target || saved.rivalScore >= Target) return;
            for (int c = 0; c < Columns; c++)
            {
                bool gap = false;
                for (int r = 0; r < Rows; r++)
                {
                    int o = saved.owners[r * Columns + c];
                    if (o < 0 || o > 2 || (o == 0 && saved.stones[r * Columns + c])) return;
                    if (o == 0) gap = true; else if (gap) return; // counters always rest on something
                }
            }
            StopAllCoroutines();
            for (int r = 0; r < Rows; r++) for (int c = 0; c < Columns; c++)
            {
                board[r, c] = saved.owners[r * Columns + c];
                stone[r, c] = saved.stones[r * Columns + c];
            }
            playerScore = saved.playerScore; rivalScore = saved.rivalScore;
            playerTurn = saved.playerTurn; ended = false; paused = false;
            lastColumn = lastRow = -1; lastOwner = 0;
            message = playerTurn ? "Game restored. Your turn. Choose a column." : "Game restored. The rival is choosing a column.";
            if (CheckEnd()) { Publish(); return; }
            Publish();
            if (!playerTurn) StartCoroutine(RivalMove());
        }

        private IEnumerator RivalMove()
        {
            // Long enough to see the rival's turn coming; longer after a line, so it can be read.
            yield return new WaitForSecondsRealtime(justScored ? 3.5f : 2f);
            justScored = false;
            while (paused) yield return null;
            if (ended || playerTurn) yield break;
            int col = ChooseRivalColumn();
            if (col < 0) { CheckEnd(); Publish(); yield break; }
            int row = Landing(col);
            board[row, col] = Rival;
            lastColumn = col; lastRow = row; lastOwner = Rival;
            message = "Opponent placed a counter in column " + (col + 1) + ", row " + (row + 1) + ".";
            ResolveLine(row, col, Rival);
            if (!CheckEnd()) { playerTurn = true; message += " Your turn."; }
            Publish();
        }

        // Transparent basic AI: score immediately if possible, otherwise block
        // an immediate player line, otherwise favour central legal columns.
        private int ChooseRivalColumn()
        {
            foreach (int owner in new[] { Rival, Player })
                foreach (int col in Order)
                {
                    int row = Landing(col);
                    if (row < 0) continue;
                    board[row, col] = owner;
                    int[] line = FindLine(row, col, owner);
                    board[row, col] = 0;
                    if (line != null) return col;
                }
            foreach (int col in Order) if (Landing(col) >= 0) return col;
            return -1;
        }

        private int Landing(int col)
        {
            for (int row = 0; row < Rows; row++) if (board[row, col] == 0) return row;
            return -1;
        }

        // Return one four-cell line containing the new counter, as r,c pairs.
        private int[] FindLine(int row, int col, int owner)
        {
            int[,] dirs = { { 0, 1 }, { 1, 0 }, { 1, 1 }, { 1, -1 } };
            for (int d = 0; d < 4; d++)
            {
                int dr = dirs[d, 0], dc = dirs[d, 1];
                for (int offset = -3; offset <= 0; offset++)
                {
                    int[] line = new int[8];
                    bool matches = true;
                    for (int k = 0; k < 4; k++)
                    {
                        int rr = row + (offset + k) * dr, cc = col + (offset + k) * dc;
                        if (rr < 0 || rr >= Rows || cc < 0 || cc >= Columns || board[rr, cc] != owner || stone[rr, cc])
                        { matches = false; break; }
                        line[k * 2] = rr; line[k * 2 + 1] = cc;
                    }
                    if (matches) return line;
                }
            }
            return null;
        }

        private bool ResolveLine(int row, int col, int owner)
        {
            int[] line = FindLine(row, col, owner);
            if (line == null) return false;
            for (int k = 0; k < 4; k++) stone[line[k * 2], line[k * 2 + 1]] = true;
            if (owner == Player) playerScore++; else rivalScore++;
            message += owner == Player ? " Your four became stone. You scored a line." : " The rival's four became stone. Rival scored a line.";
            return true;
        }

        private bool CheckEnd()
        {
            bool full = true;
            for (int c = 0; c < Columns; c++) if (Landing(c) >= 0) { full = false; break; }
            if (playerScore < Target && rivalScore < Target && !full) return false;
            ended = true;
            playerTurn = false;
            if (playerScore > rivalScore) message += " You win the match.";
            else if (rivalScore > playerScore) message += " Rival wins the match.";
            else message += " The board is full: a draw.";
            return true;
        }

        private void Publish()
        {
            PublicState state = new PublicState
            {
                columns = Columns, rows = Rows, playerScore = playerScore, rivalScore = rivalScore,
                playerTurn = playerTurn, ended = ended, message = message,
                cells = new string[Rows * Columns], legal = new bool[Columns],
                owners = new int[Rows * Columns], stones = new bool[Rows * Columns],
                lastColumn = lastColumn, lastRow = lastRow, lastOwner = lastOwner
            };
            for (int r = 0; r < Rows; r++) for (int c = 0; c < Columns; c++)
            {
                state.owners[r * Columns + c] = board[r, c];
                state.stones[r * Columns + c] = stone[r, c];
            }
            for (int r = 0; r < Rows; r++) for (int c = 0; c < Columns; c++)
                state.cells[r * Columns + c] = board[r, c] == 0 ? "empty" :
                    (board[r, c] == Player ? "your " : "rival ") + (stone[r, c] ? "stone" : "counter");
            for (int c = 0; c < Columns; c++) state.legal[c] = !ended && playerTurn && Landing(c) >= 0;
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
            GUI.Label(new Rect(x, 49, w, 26), "You  " + playerScore + "     ·     first to 2     ·     " + rivalScore + "  Rival", label);
            if (portrait != null && x > 150) GUI.DrawTexture(new Rect(Mathf.Max(10, x - 155), 125, 130, 160), portrait, ScaleMode.ScaleToFit, true);
            for (int row = 0; row < Rows; row++) for (int col = 0; col < Columns; col++)
            {
                Rect dest = new Rect(x + col * cell + 3, y + (Rows - 1 - row) * cell + 3, cell - 6, cell - 6);
                Texture2D ink = board[row, col] == 0 ? emptyInk : board[row, col] == Player ? (stone[row, col] ? stonePlayer : playerInk) : (stone[row, col] ? stoneRival : rivalInk);
                GUI.DrawTexture(dest, ink, ScaleMode.ScaleToFit, true);
                if (board[row, col] != 0) GUI.Label(dest, board[row, col] == Player ? "●" : "◆", counter);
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
            if (lastRow >= 0 && solid != null)
            {
                Rect dot = new Rect(x + lastColumn * cell + cell * 0.42f, y + (Rows - 1 - lastRow) * cell + cell * 0.04f, cell * 0.16f, cell * 0.08f);
                Color before = GUI.color; GUI.color = new Color(0.14f, 0.13f, 0.11f); GUI.DrawTexture(dot, solid); GUI.color = before;
            }
            GUI.Label(new Rect(x, y + h + 5, w, 50), message, small);
#if UNITY_EDITOR || UNITY_STANDALONE
            GUI.Label(new Rect(10, Screen.height - 30, Screen.width - 20, 24), "Editor: press 1–7 to play; R restarts.", small);
#endif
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
