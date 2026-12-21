using System.Collections;
using System.Collections.Generic;
using InkEmber.Rules;
using UnityEngine;
using UnityEngine.Networking;

namespace InkEmber
{
    // Draws the match in 3D: a garden pagoda, its floors threaded by rods (spots), or the flat board standing up.
    // Two views of a tower: the tower itself, turned in quarter steps, and the trays laid out side by side
    // from above. Everything is built in code (the build is made on GitHub, without an editor), and
    // shaded by the Ink shaders in Assets/Shaders.
    //
    // InkGame calls Show after every move; each call queues that move's Changes, played as animations
    // in order, then the board is set exactly to the position it was shown with. Busy is true until the
    // queue has finished, so the rival can wait for the board to settle.
    public sealed class TowerView : MonoBehaviour
    {
        public enum Mode { Tower, Trays }

        public Material wash, glow, paper, blot, grain;   // set by InkGame from the scene
        public Tuning tuning = new Tuning();

        const float Spot = 1f;                 // distance between neighbouring spots
        const float DiscRadius = 0.44f, DiscHeight = 0.3f, Layer = 0.62f;
        // The palette of an ink painting: ink, vermilion (the colour of seal paste), pale washes on paper.
        static readonly Color Ink = new Color(0.1f, 0.09f, 0.08f);
        static readonly Color PaperColour = new Color(0.937f, 0.898f, 0.812f);   // the page's painted paper, #efe5cf
        static readonly Color YouColour = new Color(0.22f, 0.22f, 0.23f);
        static readonly Color RivalColour = new Color(0.8f, 0.25f, 0.15f);
        static readonly Color StoneColour = new Color(0.76f, 0.74f, 0.69f);   // stones: a pale grey wash, stamped with the owner's seal
        static readonly Color SteamColour = new Color(0.95f, 0.94f, 0.9f);
        static readonly Color Bamboo = new Color(0.8f, 0.69f, 0.47f);
        static readonly Color PaleBamboo = new Color(0.87f, 0.8f, 0.64f);   // rods and rims: behind the counters, not over them
        static readonly Color Wood = new Color(0.66f, 0.5f, 0.3f);
        // The pagoda's plinth and base: a lighter, warmer wood than the timber posts, so it reads apart from the frame.
        static readonly Color PlinthWood = new Color(0.62f, 0.45f, 0.29f);
        static readonly Color BaseWood = new Color(0.72f, 0.55f, 0.37f);
        static readonly Color Timber = new Color(0.36f, 0.26f, 0.18f);   // its posts, outer floors and eaves
        static readonly Color LockColour = new Color(0.64f, 0.24f, 0.19f);
        static readonly Color GongColour = new Color(0.86f, 0.64f, 0.2f);

        int width, depth, height;
        bool flat;
        Mode mode = Mode.Tower;
        int quarter;
        float yaw, yawGoal;
        Color highlightColour = new Color(1f, 0.82f, 0.25f);
        readonly List<int> highlight = new List<int>();

        Camera cam;
        Transform root, towerFrame, trayFrame;
        Transform background;
        Material paperInstance;
        Mesh discMesh, stoneMesh, inlayMesh, sealMesh, rodMesh, ringMesh, columnMesh, slotMesh, quadMesh;
        Transform grainCover;
        Material grainInstance;
        Cell[] shown;                          // what the board shows now
        Piece[] pieces;                        // one per cell, made when first needed
        Transform[] slots;                     // empty places, in the flat and trays views
        Transform[] ghosts, rings, columns, lids;   // one each per spot
        Transform lastMark;
        int lastCell = -1, lockedSpot = -1, forcedSpot = -1;
        static MaterialPropertyBlock block;

        sealed class Piece
        {
            public Transform t;
            public MeshFilter mf;
            public MeshRenderer mr;
            public Transform inlay;
            public MeshRenderer inlayRenderer;
            public int key = -1;
            public Vector3 lift;               // offset during animations
            public float scale = 1f;
        }

        sealed class Entry
        {
            public Cell[] cells;
            public List<Change> changes;
            public int last, locked, forced;
            public bool reset;
        }
        readonly Queue<Entry> queue = new Queue<Entry>();
        bool running;

        public bool Busy { get { return running || queue.Count > 0; } }
        public string ModeName { get { return flat ? "flat" : mode == Mode.Trays ? "trays" : "tower"; } }

        // ── From the game ─────────────────────────────────────────
        // The position after a move, with that move's changes to animate. reset: a new or restored game,
        // shown at once.
        public void Show(MatchState s, bool reset)
        {
            var e = new Entry
            {
                cells = (Cell[])s.Cells.Clone(),
                changes = reset ? new List<Change>() : new List<Change>(s.Changes),
                last = s.LastRow >= 0 ? s.Index(s.LastColumn, s.LastRow) : -1,
                locked = s.Ended ? -1 : s.LockedColumn,
                forced = s.Ended ? -1 : s.ForcedColumn,
                reset = reset,
            };
            if (reset || s.Width != width || s.Depth != depth || s.Rows != height)
            {
                StopAllCoroutines();
                queue.Clear(); running = false;
                Build(s.Width, s.Depth, s.Rows);
                Settle(e);
                return;
            }
            queue.Enqueue(e);
            if (!running) StartCoroutine(Run());
        }

        // Spots to mark for the page's scanner (empty for none), in the hub's highlight colour.
        string highlightLabel = "";
        public void Highlight(List<int> spots, Color colour, string label = "")
        {
            highlightLabel = label ?? "";
            highlight.Clear();
            foreach (int s in spots) if (s >= 0 && s < width * depth) highlight.Add(s);
            highlightColour = colour;
            Mark();
        }

        public void Turn(int steps)
        {
            if (flat) return;
            quarter = ((quarter + steps) % 4 + 4) % 4;
            yawGoal += 90f * steps;
            if (tuning.reducedMotion) yaw = yawGoal;
        }

        public void SetMode(Mode m)
        {
            if (flat) return;
            mode = m;
            Layout();
        }

        // ── Building the board ───────────────────────────────────
        void Awake()
        {
            if (block == null) block = new MaterialPropertyBlock();
            discMesh = Prism(28, DiscRadius, DiscHeight, 0f, true);
            stoneMesh = Prism(4, DiscRadius * 1.12f, DiscHeight, 45f, false);
            inlayMesh = Prism(20, DiscRadius * 0.42f, 0.03f, 0f, true);
            sealMesh = Prism(4, DiscRadius * 0.5f, 0.03f, 45f, false);
            slotMesh = Prism(24, DiscRadius * 0.86f, 0.03f, 0f, true);
            ringMesh = Ring(DiscRadius * 0.95f, DiscRadius * 1.25f, 32);
            quadMesh = Quad();
        }

        void Start() { StartCoroutine(LoadPaper()); }

        void Build(int w, int d, int h)
        {
            if (wash == null) wash = new Material(Shader.Find("Ink/Wash"));
            if (glow == null) glow = new Material(Shader.Find("Ink/Glow"));
            width = w; depth = d; height = h; flat = d == 1;
            if (flat) mode = Mode.Tower;
            if (root != null) Destroy(root.gameObject);
            root = new GameObject("Board").transform;
            root.SetParent(transform, false);
            towerFrame = new GameObject("Frame").transform; towerFrame.SetParent(root, false);
            trayFrame = new GameObject("Trays").transform; trayFrame.SetParent(root, false);
            int spots = w * d, n = spots * h;
            pieces = new Piece[n];
            shown = new Cell[n];
            slots = new Transform[n];
            ghosts = new Transform[spots]; rings = new Transform[spots]; columns = new Transform[spots]; lids = new Transform[spots];
            rodMesh = Prism(10, 0.028f, h * Layer, 0f, true);
            columnMesh = flat ? Box(new Vector3(Spot * 0.96f, h * Spot + 0.1f, 0.5f)) : Prism(20, DiscRadius * 1.18f, h * Layer + 0.2f, 0f, true);

            float ex = w * Spot / 2f, ez = d * Spot / 2f;
            if (flat)
            {
                Solid(towerFrame, "Back", Box(new Vector3(w * Spot + 0.4f, h * Spot + 0.4f, 0.14f)), new Vector3(0, h * Spot / 2f, 0.3f), Bamboo, 0.02f);
                Solid(towerFrame, "Base", Box(new Vector3(w * Spot + 0.9f, 0.22f, 1.2f)), new Vector3(0, -0.11f, 0.1f), Wood, 0.02f);
            }
            else
            {
                // A garden pagoda: a stone plinth, timber posts at the corners, and a floor at every level whose
                // eaves lift at the corners. Inner floors stay pale and thin so they never hide the counters.
                Solid(towerFrame, "Plinth", Box(new Vector3(w * Spot + 1.1f, 0.16f, d * Spot + 1.1f)), new Vector3(0, -0.28f, 0), PlinthWood, 0.035f);
                Solid(towerFrame, "Base", Box(new Vector3(w * Spot + 0.7f, 0.2f, d * Spot + 0.7f)), new Vector3(0, -0.1f, 0), BaseWood, 0.035f);
                for (int spot = 0; spot < spots; spot++)
                    Solid(towerFrame, "Rod", rodMesh, TowerSpot(spot) + Vector3.up * (h * Layer) / 2f, PaleBamboo, 0.02f);
                Mesh post = Box(new Vector3(0.09f, h * Layer + 0.06f, 0.09f));
                for (int sx = -1; sx <= 1; sx += 2)
                    for (int sz = -1; sz <= 1; sz += 2)
                        Solid(towerFrame, "Post", post, new Vector3(sx * (ex + 0.03f), (h * Layer + 0.06f) / 2f, sz * (ez + 0.03f)), Timber, 0.01f);
                for (int z = 0; z <= h; z++)
                {
                    float y = z * Layer + (z == 0 ? 0.03f : -0.02f);
                    bool edge = z == 0 || z == h;
                    float t = edge ? 0.07f : 0.035f;
                    Color rim = edge ? Timber : PaleBamboo;
                    float line = edge ? 0.008f : 0f;
                    Mesh across = Box(new Vector3(w * Spot + 0.12f, t, t)), along = Box(new Vector3(t, t, d * Spot + 0.12f));
                    Solid(towerFrame, "Rim", across, new Vector3(0, y, -ez - 0.03f), rim, line);
                    Solid(towerFrame, "Rim", across, new Vector3(0, y, ez + 0.03f), rim, line);
                    Solid(towerFrame, "Rim", along, new Vector3(-ex - 0.03f, y, 0), rim, line);
                    Solid(towerFrame, "Rim", along, new Vector3(ex + 0.03f, y, 0), rim, line);
                    if (z == 0) continue;
                    // Eaves: a short beam at each corner, pointing out and tilted up, larger on the top floor.
                    float reach = z == h ? 0.5f : 0.34f;
                    Mesh eave = Box(new Vector3(reach, 0.05f, 0.07f));
                    for (int sx = -1; sx <= 1; sx += 2)
                        for (int sz = -1; sz <= 1; sz += 2)
                        {
                            Vector3 corner = new Vector3(sx * (ex + 0.03f), y + 0.03f, sz * (ez + 0.03f));
                            Vector3 outward = new Vector3(sx, 0f, sz).normalized;
                            var e = Solid(towerFrame, "Eave", eave, corner + outward * (reach * 0.45f) + Vector3.up * reach * 0.12f, Timber, 0.006f);
                            e.transform.localRotation = Quaternion.Euler(0f, Mathf.Atan2(-sz, sx) * Mathf.Rad2Deg, 18f);
                        }
                }
                // The trays laid flat, for the side-by-side view.
                for (int z = 0; z < h; z++)
                    Solid(trayFrame, "Tray", Box(new Vector3(w * Spot + 0.3f, 0.1f, d * Spot + 0.3f)), TrayCentre(z) - Vector3.up * 0.2f, Bamboo, 0.015f);
            }
            // An ink wash pooled under the board, as if painted round it.
            if (blot != null)
            {
                var shadow = new GameObject("Shadow");
                shadow.transform.SetParent(root, false);
                shadow.transform.localPosition = new Vector3(0f, -0.23f, flat ? 0.1f : 0f);
                shadow.transform.localRotation = Quaternion.Euler(90f, 0f, 0f);
                shadow.transform.localScale = new Vector3(w * Spot + 2.6f, (flat ? 1.2f : d * Spot) + 2.6f, 1f);
                shadow.AddComponent<MeshFilter>().sharedMesh = quadMesh;
                var mr = shadow.AddComponent<MeshRenderer>();
                mr.sharedMaterial = new Material(blot) { mainTexture = BlotTexture() };
                mr.sharedMaterial.color = new Color(Ink.r, Ink.g, Ink.b, 0.45f);
            }
            for (int i = 0; i < n; i++)
            {
                slots[i] = Solid(root, "Slot", slotMesh, Vector3.zero, flat ? new Color(0.66f, 0.56f, 0.38f) : new Color(0.7f, 0.6f, 0.42f), 0.006f).transform;
                if (flat) slots[i].localRotation = Quaternion.Euler(90f, 0f, 0f);
            }
            for (int spot = 0; spot < spots; spot++)
            {
                ghosts[spot] = Glow(root, "Ghost", discMesh, Color.clear).transform;
                rings[spot] = Glow(root, "Ring", ringMesh, Color.clear).transform;
                columns[spot] = Glow(root, "Column", columnMesh, Color.clear).transform;
                lids[spot] = Solid(root, "Lid", Prism(4, DiscRadius * 0.7f, 0.08f, 45f, false), Vector3.zero, LockColour, 0.012f).transform;
            }
            lastMark = Glow(root, "Last", Ring(DiscRadius * 0.18f, DiscRadius * 0.3f, 20), new Color(0.98f, 0.96f, 0.9f, 0.95f)).transform;
            quarter = 0; yaw = yawGoal = 0f;
            Layout();
        }

        // ── Where things go ───────────────────────────────────────
        Vector3 TowerSpot(int spot)
        {
            int x = spot % width, y = spot / width;
            return new Vector3((x - (width - 1) / 2f) * Spot, 0f, (y - (depth - 1) / 2f) * Spot);
        }

        int trayColumns = 1, trayRows = 1;
        Vector3 TrayCentre(int z)
        {
            float pw = width * Spot + 1.2f, ph = depth * Spot + 1.4f;
            int c = z % trayColumns, r = z / trayColumns;
            return new Vector3((c - (trayColumns - 1) / 2f) * pw, 0f, ((trayRows - 1) / 2f - r) * ph);
        }

        Vector3 CellPosition(int cell)
        {
            int spots = width * depth, spot = cell % spots, z = cell / spots;
            if (flat) return new Vector3((spot - (width - 1) / 2f) * Spot, (z + 0.5f) * Spot, 0f);
            if (mode == Mode.Trays) return TrayCentre(z) + TowerSpot(spot);
            return TowerSpot(spot) + Vector3.up * (z * Layer + DiscHeight / 2f + 0.05f);
        }
        Quaternion CellRotation() { return flat ? Quaternion.Euler(90f, 0f, 0f) : Quaternion.identity; }

        void Layout()
        {
            if (root == null) return;
            if (!flat)
            {
                // Choose how many trays go across so they fill the canvas best.
                float aspect = Mathf.Max(0.5f, (float)Screen.width / Mathf.Max(1, Screen.height));
                float pw = width * Spot + 1.2f, ph = depth * Spot + 1.4f, bestSize = float.MaxValue;
                for (int c = 1; c <= height; c++)
                {
                    int r = (height + c - 1) / c;
                    float size = Mathf.Max(c * pw / aspect, r * ph);
                    if (size < bestSize - 0.01f) { bestSize = size; trayColumns = c; trayRows = r; }
                }
                trayFrame.gameObject.SetActive(mode == Mode.Trays);
                for (int z = 0; z < trayFrame.childCount; z++) trayFrame.GetChild(z).localPosition = TrayCentre(z) - Vector3.up * 0.2f;
                towerFrame.gameObject.SetActive(mode == Mode.Tower);
            }
            for (int i = 0; i < slots.Length; i++)
            {
                slots[i].localPosition = CellPosition(i) + (flat ? new Vector3(0f, 0f, 0.22f) : Vector3.down * 0.13f);
                slots[i].gameObject.SetActive((flat || mode == Mode.Trays) && shown != null && shown[i].State == CellState.Empty);
            }
            if (pieces != null) for (int i = 0; i < pieces.Length; i++) Place(i);
            Mark();
        }

        void Place(int i)
        {
            Piece p = pieces[i];
            if (p == null) return;
            p.t.localPosition = CellPosition(i) + p.lift;
            p.t.localRotation = CellRotation();
            p.t.localScale = Vector3.one * p.scale;
        }

        // ── Looks ────────────────────────────────────────────────
        static int KeyOf(Cell c) { return (int)c.State * 100 + (int)c.Owner * 10 + (int)c.Chip; }

        void SetLook(int i, Cell c)
        {
            bool empty = c.State == CellState.Empty;
            slots[i].gameObject.SetActive(empty && (flat || mode == Mode.Trays));
            if (empty) { if (pieces[i] != null) pieces[i].t.gameObject.SetActive(false); return; }
            Piece p = pieces[i] ?? (pieces[i] = MakePiece());
            p.t.gameObject.SetActive(true);
            int key = KeyOf(c);
            if (p.key == key) return;
            p.key = key;
            bool stone = c.State == CellState.Stone || c.State == CellState.Wall;
            p.mf.sharedMesh = stone ? stoneMesh : discMesh;
            Color owner = c.Owner == Side.You ? YouColour : RivalColour;
            Color colour = c.State == CellState.Steaming ? SteamColour : c.State == CellState.Wall ? Wood : stone ? StoneColour : owner;
            Paint(p.mr, colour, 0.045f);
            // A stone carries its owner's seal; a live chip shows the chip.
            bool seal = c.State == CellState.Stone, chip = !stone && c.Chip != Chip.Plain;
            p.inlay.gameObject.SetActive(seal || chip);
            p.inlay.GetComponent<MeshFilter>().sharedMesh = seal ? sealMesh : inlayMesh;
            if (seal || chip) Paint(p.inlayRenderer, seal ? owner : ChipColour(c.Chip), 0.012f);
        }

        static Color ChipColour(Chip chip)
        {
            switch (chip)
            {
                case Chip.Sesame: return new Color(0.94f, 0.87f, 0.66f);
                case Chip.Chilli: return new Color(0.9f, 0.3f, 0.12f);
                case Chip.Spark: return new Color(0.99f, 0.8f, 0.22f);
                case Chip.Brush: return new Color(0.5f, 0.4f, 0.66f);
                case Chip.Gong: return new Color(0.86f, 0.66f, 0.22f);
                case Chip.Steamer: return new Color(0.98f, 0.98f, 0.95f);
                case Chip.Ember: return new Color(0.97f, 0.52f, 0.16f);
                default: return PaperColour;
            }
        }

        Piece MakePiece()
        {
            var p = new Piece();
            GameObject go = Solid(root, "Counter", discMesh, Vector3.zero, YouColour, 0.02f);
            p.t = go.transform; p.mf = go.GetComponent<MeshFilter>(); p.mr = go.GetComponent<MeshRenderer>();
            GameObject inlay = Solid(p.t, "Chip", inlayMesh, Vector3.up * (DiscHeight / 2f + 0.012f), PaperColour, 0.01f);
            p.inlay = inlay.transform; p.inlayRenderer = inlay.GetComponent<MeshRenderer>();
            return p;
        }

        // The scan highlight, locks, the Gong, and the last counter played.
        const float GhostAlpha = 0.5f, LitShaft = 0.06f;
        void Mark()
        {
            if (ghosts == null || shown == null) return;
            int spots = width * depth;
            bool trays = mode == Mode.Trays && !flat;
            for (int spot = 0; spot < spots; spot++)
            {
                bool lit = highlight.Contains(spot);
                int landing = -1;
                for (int z = 0; z < height; z++) if (shown[z * spots + spot].State == CellState.Empty) { landing = z; break; }
                Vector3 top = flat ? new Vector3((spot - (width - 1) / 2f) * Spot, height * Spot + 0.45f, 0f) : TowerSpot(spot) + Vector3.up * (height * Layer + 0.42f);

                ghosts[spot].gameObject.SetActive(lit && landing >= 0);
                if (lit && landing >= 0)
                {
                    ghosts[spot].localPosition = CellPosition(landing * spots + spot);
                    ghosts[spot].localRotation = CellRotation();
                    // A faint ghost counter where it would land: the counters around it stay readable.
                    Tint(ghosts[spot], new Color(highlightColour.r, highlightColour.g, highlightColour.b, GhostAlpha));
                }
                bool locked = spot == lockedSpot, forced = spot == forcedSpot;
                // A shaft of colour up the stack: only a whisper for the scanned spots in the tower, so it
                // doesn't bury the counters; stronger on the flat board, and for locked or forced stacks.
                float shaft = lit ? (flat ? 0.22f : LitShaft) : 0.14f;
                bool column = !trays && (lit || locked || forced) && shaft > 0f;
                columns[spot].gameObject.SetActive(column);
                if (column)
                {
                    Color c = lit ? highlightColour : forced ? GongColour : LockColour;
                    columns[spot].localPosition = flat ? new Vector3(top.x, height * Spot / 2f, -0.05f) : TowerSpot(spot) + Vector3.up * (height * Layer + 0.2f) / 2f;
                    Tint(columns[spot], new Color(c.r, c.g, c.b, shaft));
                }
                // A ring over the top of the stack (or round the landing place, in the trays view).
                bool ring = lit || forced;
                rings[spot].gameObject.SetActive(ring);
                if (ring)
                {
                    rings[spot].localPosition = trays ? (landing >= 0 ? CellPosition(landing * spots + spot) : TrayCentre(height - 1) + TowerSpot(spot)) + Vector3.up * 0.2f : top;
                    rings[spot].localRotation = flat ? Quaternion.Euler(90f, 0f, 0f) : Quaternion.identity;
                    Color c = lit ? highlightColour : GongColour;
                    Tint(rings[spot], new Color(c.r, c.g, c.b, 0.95f));
                }
                // A red lid on a locked stack.
                lids[spot].gameObject.SetActive(locked);
                if (locked) lids[spot].localPosition = trays ? TrayCentre(height - 1) + TowerSpot(spot) + Vector3.up * 0.3f : top + Vector3.up * 0.08f;
            }
            lastMark.gameObject.SetActive(lastCell >= 0 && lastCell < shown.Length && shown[lastCell].State != CellState.Empty);
            if (lastMark.gameObject.activeSelf)
            {
                lastMark.localPosition = CellPosition(lastCell) + (flat ? new Vector3(0, 0, -DiscHeight / 2f - 0.02f) : Vector3.up * (DiscHeight / 2f + 0.03f));
                lastMark.localRotation = flat ? Quaternion.Euler(90f, 0f, 0f) : Quaternion.identity;
            }
        }

        // ── Animation ────────────────────────────────────────────
        IEnumerator Run()
        {
            running = true;
            while (queue.Count > 0)
            {
                Entry e = queue.Dequeue();
                foreach (Change c in e.changes)
                {
                    switch (c.Kind)
                    {
                        case ChangeKind.Placed: yield return Drop(c.Cell, new Cell { Owner = c.Side, Chip = c.Chip, State = c.Steaming ? CellState.Steaming : CellState.Live }); break;
                        case ChangeKind.Relit: yield return Pop(c.Cell, e.cells[c.Cell].State == CellState.Live ? e.cells[c.Cell] : new Cell { Owner = c.Side, State = CellState.Live }, tuning.relightTime); break;
                        case ChangeKind.Steamed: yield return Pop(c.Cell, new Cell { Owner = c.Side, Chip = Chip.Steamer, State = CellState.Live }, tuning.steamTime); break;
                        case ChangeKind.Stoned: yield return Stone(c.Line, e); break;
                    }
                }
                Settle(e);
            }
            running = false;
        }

        void Settle(Entry e)
        {
            shown = e.cells;
            for (int i = 0; i < shown.Length; i++)
            {
                SetLook(i, shown[i]);
                if (pieces[i] != null) { pieces[i].lift = Vector3.zero; pieces[i].scale = 1f; Place(i); }
            }
            lastCell = e.last; lockedSpot = e.locked; forcedSpot = e.forced;
            Mark();
        }

        float Time01(float elapsed, float duration) { return duration <= 0f ? 1f : Mathf.Clamp01(elapsed / duration); }

        IEnumerator Drop(int cell, Cell look)
        {
            if (cell < 0 || cell >= shown.Length) yield break;
            shown[cell] = look;
            SetLook(cell, look);
            Piece p = pieces[cell];
            Mark();
            if (tuning.reducedMotion) { p.lift = Vector3.zero; p.scale = 1f; Place(cell); yield return Wait(0.15f); yield break; }
            bool trays = mode == Mode.Trays && !flat;
            int z = cell / (width * depth);
            float fall = trays ? 0f : (flat ? (height - z) * Spot + 0.6f : (height - z) * Layer + 0.8f);
            float full = flat ? height * Spot + 0.6f : height * Layer + 0.8f;
            float duration = trays ? 0.25f : tuning.dropTime * Mathf.Sqrt(fall / full);
            for (float t = 0f; t < duration; t += Time.unscaledDeltaTime)
            {
                float k = Time01(t, duration);
                if (trays) { p.scale = Mathf.Lerp(1.6f, 1f, k * k); }
                else p.lift = Vector3.up * fall * (1f - k * k);
                Place(cell);
                yield return null;
            }
            // A small bounce on landing.
            for (float t = 0f; t < tuning.bounceTime; t += Time.unscaledDeltaTime)
            {
                float k = Time01(t, tuning.bounceTime);
                p.lift = Vector3.up * Mathf.Sin(k * Mathf.PI) * tuning.dropBounce * (trays ? 0f : 1f);
                p.scale = 1f + Mathf.Sin(k * Mathf.PI) * (trays ? 0.08f : 0f);
                Place(cell);
                yield return null;
            }
            p.lift = Vector3.zero; p.scale = 1f; Place(cell);
        }

        IEnumerator Pop(int cell, Cell look, float duration)
        {
            if (cell < 0 || cell >= shown.Length) yield break;
            shown[cell] = look;
            SetLook(cell, look);
            Piece p = pieces[cell];
            if (p == null) yield break;
            if (tuning.reducedMotion) { yield return Wait(0.15f); yield break; }
            for (float t = 0f; t < duration; t += Time.unscaledDeltaTime)
            {
                p.scale = 1f + 0.25f * Mathf.Sin(Time01(t, duration) * Mathf.PI);
                Place(cell);
                yield return null;
            }
            p.scale = 1f; Place(cell);
        }

        // A four turning to stone: it glows, then each counter is stamped down as stone, one after another.
        IEnumerator Stone(int[] line, Entry e)
        {
            if (line == null) yield break;
            if (!tuning.reducedMotion)
            {
                for (float t = 0f; t < tuning.stoneHold; t += Time.unscaledDeltaTime)
                {
                    float pulse = 1f + tuning.stonePulse * Mathf.Sin(Time01(t, tuning.stoneHold) * Mathf.PI);
                    foreach (int i in line) if (pieces[i] != null) { pieces[i].scale = pulse; Place(i); }
                    yield return null;
                }
            }
            foreach (int i in line)
            {
                Cell stone = shown[i];
                stone.State = CellState.Stone;
                shown[i] = stone;
                SetLook(i, stone);
                if (pieces[i] == null) continue;
                if (tuning.reducedMotion) { pieces[i].scale = 1f; Place(i); continue; }
                for (float t = 0f; t < tuning.stoneTime; t += Time.unscaledDeltaTime)
                {
                    float k = Time01(t, tuning.stoneTime);
                    pieces[i].scale = Mathf.Lerp(tuning.stoneStamp, 1f, k * k);
                    Place(i);
                    yield return null;
                }
                pieces[i].scale = 1f; Place(i);
                yield return Wait(tuning.stoneStagger);
            }
            yield return Wait(tuning.reducedMotion ? 0.2f : 0.3f);
        }

        static IEnumerator Wait(float seconds)
        {
            for (float t = 0f; t < seconds; t += Time.unscaledDeltaTime) yield return null;
        }

        // ── Camera and paper ────────────────────────────────────
        void LateUpdate()
        {
            if (cam == null) cam = Camera.main;
            if (cam == null || root == null) return;
            yaw = tuning.reducedMotion ? yawGoal : Mathf.Lerp(yaw, yawGoal, 1f - Mathf.Exp(-Time.unscaledDeltaTime * 9f));
            if (Mathf.Abs(yaw - yawGoal) < 0.05f) yaw = yawGoal;
            cam.clearFlags = CameraClearFlags.SolidColor;
            cam.backgroundColor = PaperColour;
            cam.nearClipPlane = 0.1f; cam.farClipPlane = 300f;
            // Beside the 3D tower: a view from above and a view from the front (not for the flat board
            // or the trays laid out, which are flat views already).
            // The main view keeps the whole canvas, so its paper runs under the small views too; with them
            // showing, its picture is shifted left so the tower sits in the left part.
            bool insets = !flat && mode == Mode.Tower;
            cam.rect = new Rect(0f, 0f, 1f, 1f);
            cam.depth = 0;
            cam.ResetProjectionMatrix();
            float aspect = Mathf.Max(0.3f, cam.aspect);
            float right = insets ? InsetSplit : 0.97f;
            if (mode == Mode.Trays && !flat)
            {
                cam.orthographic = true;
                float pw = width * Spot + 1.2f, ph = depth * Spot + 1.4f;
                cam.orthographicSize = Mathf.Max(trayRows * ph, trayColumns * pw / aspect) / 2f * 1.04f;
                cam.transform.rotation = Quaternion.Euler(90f, 0f, 0f);
                cam.transform.position = new Vector3(0f, 60f, -0.15f);
            }
            else
            {
                cam.orthographic = false;
                cam.fieldOfView = 30f;
                cam.ResetProjectionMatrix();
                if (insets)
                {
                    // Move the picture's centre from the middle of the canvas to the middle of the left part.
                    Matrix4x4 p = cam.projectionMatrix;
                    p[0, 2] = 1f - InsetSplit;
                    cam.projectionMatrix = p;
                }
                // The box the camera must show: the tower and its labels.
                // Tight to the tower in the tower view (the tray labels sit just left of it), so it fills its side.
                float pad = flat ? 0.75f : 0.4f;
                float ex = width * Spot / 2f + pad, ez = flat ? 0.6f : depth * Spot / 2f + pad;
                float top = (flat ? height * Spot : height * Layer) + (flat ? 0.5f : 0.35f), bottom = flat ? -0.5f : -0.3f;
                Vector3 centre = new Vector3(0f, (top + bottom) / 2f, 0f);
                Quaternion turn = Quaternion.Euler(flat ? 8f : 30f, (flat ? 0f : 28f) + yaw, 0f);
                cam.transform.rotation = turn;
                // Halve the gap between "fits" and "doesn't" until it's tight (8 corners, a few times a frame).
                float near = 1f, far = 80f;
                for (int k = 0; k < 14; k++)
                {
                    float mid = (near + far) / 2f;
                    cam.transform.position = centre + turn * new Vector3(0f, 0f, -mid);
                    bool fits = true;
                    for (int c = 0; c < 8 && fits; c++)
                    {
                        Vector3 corner = new Vector3((c & 1) == 0 ? -ex : ex, (c & 2) == 0 ? bottom : top, (c & 4) == 0 ? -ez : ez);
                        Vector3 v = cam.WorldToViewportPoint(corner);
                        // Clear of the page's command bar along the bottom and its banner and seals along the top.
                        fits = v.z > 0f && v.x > 0.06f && v.x < right && v.y > 0.19f && v.y < 0.86f;
                    }
                    if (fits) far = mid; else near = mid;
                }
                cam.transform.position = centre + turn * new Vector3(0f, 0f, -far);
            }
            FitBackground();
            FitGrain();
            Insets(insets);
        }

        // ── Views from above and from the front ─────────────────
        const float InsetSplit = 0.54f;          // the 3D view's share of the width; the trays get the rest
        const int PaperLayer = 31;               // the main view's paper and grain, which the insets leave out
        Camera topCam;

        // From above takes the top of the right-hand part; the trays, one map each, take the rest.
        // The view from above is off: the trays show the same and more. It comes back with ShowAbove.
        const bool ShowAbove = false;
        const float AboveShare = 0.44f;
        // The page fades the canvas's outer edges into the paper: keep the small views clear of the fade.
        const float EdgeX = 0.075f, EdgeY = 0.1f;

        bool traysBeside;
        void Insets(bool on)
        {
            traysBeside = on;
            if (!ShowAbove) { if (topCam != null) topCam.enabled = false; return; }
            if (topCam == null) topCam = MakeInset("From above");
            topCam.enabled = on;
            if (!on) return;
            topCam.rect = new Rect(InsetSplit, 1f - AboveShare, 1f - InsetSplit - EdgeX, AboveShare - EdgeY);
            float ex = width * Spot / 2f + 0.35f, ez = depth * Spot / 2f + 0.35f;
            float across = Mathf.Max(ex, ez);
            // It turns with the tower, so the front of the 3D view is the bottom of the view from above.
            topCam.transform.rotation = Quaternion.Euler(90f, yaw, 0f);
            topCam.transform.position = new Vector3(0f, 40f, 0f);
            topCam.orthographicSize = Mathf.Max(across, across / Mathf.Max(0.3f, topCam.aspect)) + 0.85f;
        }

        Camera MakeInset(string name)
        {
            var go = new GameObject(name);
            go.transform.SetParent(transform, false);
            var c = go.AddComponent<Camera>();
            c.orthographic = true;
            c.clearFlags = CameraClearFlags.Depth;    // drawn straight onto the main view's paper
            c.nearClipPlane = 0.1f; c.farClipPlane = 100f;
            c.depth = 1;
            c.cullingMask = ~(1 << PaperLayer);
            return c;
        }

        // Titles and spot names for the view from above, then the trays.
        // The page now paints the tray maps itself, in ink, beside the tower; Unity leaves that side bare.
        const bool TrayMapsInUnity = false;
        void InsetLabels()
        {
            if (!traysBeside || !TrayMapsInUnity) return;
            if (white == null) { white = new Texture2D(1, 1); white.SetPixel(0, 0, Color.white); white.Apply(); }
            if (!ShowAbove)
            {
                TrayMaps(new Rect(Screen.width * InsetSplit, Screen.height * EdgeY * 0.6f, Screen.width * (1f - InsetSplit - EdgeX), Screen.height * (1f - EdgeY * 1.6f)));
                return;
            }
            float ex = width * Spot / 2f, ez = depth * Spot / 2f;
            Rect px = topCam.pixelRect;
            Caption(new Rect(px.x + 8f, Screen.height - px.y - px.height + 4f, px.width - 12f, 30f), "From above");
            for (int y = 0; y < depth; y++) InsetLabel(topCam, new Vector3(-ex - 0.4f, 0f, (y - (depth - 1) / 2f) * Spot), ((char)('A' + y)).ToString());
            for (int x = 0; x < width; x++) InsetLabel(topCam, new Vector3((x - (width - 1) / 2f) * Spot, 0f, -ez - 0.4f), (x + 1).ToString());
            TrayMaps(new Rect(Screen.width * InsetSplit, Screen.height * AboveShare, Screen.width * (1f - InsetSplit - EdgeX), Screen.height * (1f - AboveShare - EdgeY)));
        }

        void Caption(Rect r, string text)
        {
            int before = labelStyle.fontSize;
            labelStyle.fontSize = Mathf.Max(10, Mathf.RoundToInt(before * 0.62f));
            labelStyle.alignment = TextAnchor.UpperLeft;
            labelStyle.normal.textColor = new Color(Ink.r, Ink.g, Ink.b, 0.75f);
            GUI.Label(r, text, labelStyle);
            labelStyle.alignment = TextAnchor.MiddleCenter;
            labelStyle.fontSize = before;
        }

        // ── Tray by tray ────────────────────────────────────────
        // A small flat map of every tray, lowest at the bottom left, always with row A at the front and
        // 1 on the left. Counters are discs, stones squares; the scan highlight rings its spot in every tray, and
        // the tray where the counter would land gets a solid ring.
        Texture2D disc, ring;
        static Texture2D Round(bool hollow)
        {
            const int n = 64;
            var t = new Texture2D(n, n, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            var px = new Color32[n * n];
            for (int y = 0; y < n; y++)
                for (int x = 0; x < n; x++)
                {
                    float d = Vector2.Distance(new Vector2(x + 0.5f, y + 0.5f), new Vector2(n / 2f, n / 2f)) / (n / 2f);
                    float a = Mathf.Clamp01((1f - d) * 18f);                       // soft outer edge
                    if (hollow) a *= Mathf.Clamp01((d - 0.72f) * 18f);              // a band near the edge
                    px[y * n + x] = new Color32(255, 255, 255, (byte)(a * 255f));
                }
            t.SetPixels32(px); t.Apply();
            return t;
        }

        void TrayMaps(Rect area)
        {
            if (shown == null) return;
            if (disc == null) { disc = Round(false); ring = Round(true); }
            Caption(new Rect(area.x + 8f, area.y + 2f, area.width - 12f, 30f), "Floor by floor");
            int n = height, cols = n <= 4 ? 2 : 3, rowsN = (n + cols - 1) / cols;
            float top = area.y + labelStyle.fontSize * 1.1f;
            float mapW = (area.width - 16f) / cols, mapH = (area.yMax - top - 6f) / rowsN;
            float label = Mathf.Max(12f, labelStyle.fontSize * 0.7f);
            float side = Mathf.Min(mapW * 0.84f, mapH - label - 10f);
            if (side < 20f) return;
            int spots = width * depth, along = Mathf.Max(width, depth);
            float cell = side / along;

            // Where the scan highlight would land, per spot.
            var landing = new Dictionary<int, int>();
            foreach (int spot in highlight)
            {
                int z = 0;
                while (z < height && shown[z * spots + spot].State != CellState.Empty) z++;
                landing[spot] = z;
            }

            Color was = GUI.color;
            int before = labelStyle.fontSize;
            for (int k = 0; k < n; k++)
            {
                int c = k % cols, r = rowsN - 1 - k / cols;
                float cx = area.x + 8f + mapW * (c + 0.5f);
                float cy = top + mapH * r + label + 4f + (mapH - label - 4f) / 2f;
                // The tray: a faint square of paper-deep wash and its name.
                GUI.color = new Color(Wood.r, Wood.g, Wood.b, 0.22f);
                GUI.DrawTexture(new Rect(cx - side / 2f - 3f, cy - side / 2f - 3f, side + 6f, side + 6f), white);
                labelStyle.fontSize = Mathf.Max(9, Mathf.RoundToInt(before * 0.55f));
                labelStyle.normal.textColor = Ink;
                GUI.color = was;
                GUI.Label(new Rect(cx - side / 2f, cy - side / 2f - label - 5f, side, label), "Floor " + (k + 1), labelStyle);
                // Row letters down the left of the left-hand maps; numbers under the bottom ones.
                labelStyle.fontSize = Mathf.Max(9, Mathf.RoundToInt(before * 0.48f));
                if (c == 0)
                    for (int y = 0; y < depth; y++)
                        GUI.Label(new Rect(cx - side / 2f - 22f, cy - (y - (depth - 1) / 2f) * cell - 9f, 16f, 18f), ((char)('A' + y)).ToString(), labelStyle);
                if (k / cols == 0)
                    for (int x = 0; x < width; x++)
                        GUI.Label(new Rect(cx + (x - (width - 1) / 2f) * cell - 9f, cy + side / 2f + 3f, 18f, 16f), (x + 1).ToString(), labelStyle);
                for (int spot = 0; spot < spots; spot++)
                {
                    int x = spot % width, y = spot / width;
                    // Always one way round, so spot names stay put: row A at the front (bottom), 1 on the left.
                    float sx = x - (width - 1) / 2f, sy = y - (depth - 1) / 2f;
                    var at = new Vector2(cx + sx * cell, cy - sy * cell);
                    Cell look = shown[k * spots + spot];
                    float d = cell * 0.78f;
                    var box = new Rect(at.x - d / 2f, at.y - d / 2f, d, d);
                    switch (look.State)
                    {
                        case CellState.Empty:
                            GUI.color = new Color(Ink.r, Ink.g, Ink.b, 0.28f);
                            GUI.DrawTexture(new Rect(at.x - 1.5f, at.y - 1.5f, 3f, 3f), disc);
                            break;
                        case CellState.Live:
                        case CellState.Steaming:
                            GUI.color = look.State == CellState.Steaming ? SteamColour : look.Owner == Side.You ? YouColour : RivalColour;
                            GUI.DrawTexture(box, disc);
                            GUI.color = Ink;
                            GUI.DrawTexture(box, ring);
                            break;
                        default:                // stone or wall: a square, with the owner's seal
                            GUI.color = Ink;
                            GUI.DrawTexture(new Rect(box.x - 1f, box.y - 1f, box.width + 2f, box.height + 2f), white);
                            GUI.color = look.State == CellState.Wall ? Wood : StoneColour;
                            GUI.DrawTexture(box, white);
                            if (look.State == CellState.Stone)
                            {
                                GUI.color = look.Owner == Side.You ? YouColour : RivalColour;
                                GUI.DrawTexture(new Rect(at.x - d * 0.18f, at.y - d * 0.18f, d * 0.36f, d * 0.36f), white);
                            }
                            break;
                    }
                    if (k * spots + spot == lastCell)
                    {
                        GUI.color = PaperColour;
                        GUI.DrawTexture(new Rect(at.x - d * 0.12f, at.y - d * 0.12f, d * 0.24f, d * 0.24f), disc);
                    }
                    if (landing.TryGetValue(spot, out int z))
                    {
                        bool lands = z == k;
                        float g = lands ? cell * 1.02f : cell * 0.92f;
                        GUI.color = new Color(highlightColour.r, highlightColour.g, highlightColour.b, lands ? 1f : 0.45f);
                        GUI.DrawTexture(new Rect(at.x - g / 2f, at.y - g / 2f, g, g), ring);
                        if (lands) { GUI.color = new Color(highlightColour.r, highlightColour.g, highlightColour.b, 0.35f); GUI.DrawTexture(box, disc); }
                    }
                }
            }
            GUI.color = was;
            labelStyle.fontSize = before;
        }

        void InsetLabel(Camera c, Vector3 world, string text)
        {
            Vector3 sp = c.WorldToScreenPoint(root.TransformPoint(world));
            int before = labelStyle.fontSize;
            labelStyle.fontSize = Mathf.Max(10, Mathf.RoundToInt(before * 0.6f));
            labelStyle.normal.textColor = Ink;
            GUI.Label(new Rect(sp.x - 30f, Screen.height - sp.y - 14f, 60f, 28f), text, labelStyle);
            labelStyle.fontSize = before;
        }

        // Paper fibres over everything, multiplied in, right in front of the camera.
        // The fibre grain made the board a visible rectangle on the page's own paper: off for now.
        const bool GrainOn = false;
        void FitGrain()
        {
            if (grain == null || !GrainOn) return;
            if (grainCover == null)
            {
                grainInstance = new Material(grain) { mainTexture = GrainTexture() };
                grainInstance.SetFloat("_Scale", 1f / 256f);
                var go = new GameObject("Grain");
                go.AddComponent<MeshFilter>().sharedMesh = quadMesh;
                go.AddComponent<MeshRenderer>().sharedMaterial = grainInstance;
                go.layer = PaperLayer;
                grainCover = go.transform;
            }
            grainCover.SetParent(cam.transform, false);
            float d = cam.nearClipPlane + 0.05f;
            float h = cam.orthographic ? cam.orthographicSize * 2f : 2f * d * Mathf.Tan(cam.fieldOfView * 0.5f * Mathf.Deg2Rad);
            grainCover.localPosition = new Vector3(0f, 0f, d);
            grainCover.localRotation = Quaternion.identity;
            grainCover.localScale = new Vector3(h * cam.aspect * 1.05f, h * 1.05f, 1f);
        }

        // Paper: soft clouds of fibre, with longer fibres running across. Values near white, so
        // multiplying by it only tones the picture.
        static Texture2D GrainTexture()
        {
            const int size = 256;
            var tex = new Texture2D(size, size, TextureFormat.RGB24, false) { wrapMode = TextureWrapMode.Repeat, filterMode = FilterMode.Bilinear };
            var px = new Color[size * size];
            var rng = new System.Random(7);
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    // Tileable clouds: noise sampled on a torus.
                    float u = x / (float)size * 2f * Mathf.PI, v = y / (float)size * 2f * Mathf.PI;
                    float cloud = Mathf.PerlinNoise(3f + Mathf.Cos(u) * 1.5f + Mathf.Sin(v) * 0.4f, 3f + Mathf.Sin(u) * 1.5f + Mathf.Cos(v) * 1.5f);
                    float g = 0.955f + 0.04f * cloud + (float)rng.NextDouble() * 0.02f;
                    px[y * size + x] = new Color(g, g * 0.995f, g * 0.985f);
                }
            // Fibres: short dark strokes in every direction.
            for (int f = 0; f < 420; f++)
            {
                float x = (float)rng.NextDouble() * size, y = (float)rng.NextDouble() * size;
                float a = (float)rng.NextDouble() * Mathf.PI, len = 4f + (float)rng.NextDouble() * 14f, dark = 0.04f + (float)rng.NextDouble() * 0.05f;
                for (float t = 0; t < len; t += 0.5f)
                {
                    int ix = ((int)(x + Mathf.Cos(a) * t) % size + size) % size, iy = ((int)(y + Mathf.Sin(a) * t) % size + size) % size;
                    Color c = px[iy * size + ix];
                    px[iy * size + ix] = new Color(c.r - dark, c.g - dark, c.b - dark * 1.1f);
                }
            }
            tex.SetPixels(px); tex.Apply(false, true);
            return tex;
        }

        // Like the shader smoothstep: 0 below a, 1 above b, smooth between. (Mathf.SmoothStep is not this.)
        static float Smooth(float a, float b, float x) { float t = Mathf.Clamp01((x - a) / (b - a)); return t * t * (3f - 2f * t); }

        // A round wash with a ragged, bleeding edge, in the alpha channel.
        static Texture2D BlotTexture()
        {
            const int size = 128;
            var tex = new Texture2D(size, size, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp };
            var px = new Color[size * size];
            for (int y = 0; y < size; y++)
                for (int x = 0; x < size; x++)
                {
                    float dx = (x - size / 2f) / (size / 2f), dy = (y - size / 2f) / (size / 2f);
                    float r = Mathf.Sqrt(dx * dx + dy * dy), angle = Mathf.Atan2(dy, dx);
                    float edge = 0.78f + 0.1f * Mathf.PerlinNoise(Mathf.Cos(angle) * 2f + 5f, Mathf.Sin(angle) * 2f + 5f) + 0.05f * Mathf.Sin(angle * 7f);
                    float a = 1f - Smooth(edge - 0.32f, edge, r);
                    a *= 0.75f + 0.25f * Mathf.PerlinNoise(x * 0.06f, y * 0.06f);
                    // A darker tide line where the wash dried at its edge.
                    a += 0.35f * Mathf.Exp(-Mathf.Pow((r - edge + 0.04f) / 0.03f, 2f));
                    px[y * size + x] = new Color(1f, 1f, 1f, Mathf.Clamp01(a));
                }
            tex.SetPixels(px); tex.Apply(false, true);
            return tex;
        }

        // The paper is a flat wash of the page's colour: the page lays its grain, vignette and painting over it.
        const bool PaperImage = false;
        void FitBackground()
        {
            if (paperInstance == null || !PaperImage) { if (background != null) background.gameObject.SetActive(false); return; }
            if (background == null)
            {
                var go = new GameObject("Paper");
                go.AddComponent<MeshFilter>().sharedMesh = quadMesh;
                go.AddComponent<MeshRenderer>().sharedMaterial = paperInstance;
                go.layer = PaperLayer;
                background = go.transform;
            }
            background.SetParent(cam.transform, false);
            float d = 250f;
            float h = cam.orthographic ? cam.orthographicSize * 2f : 2f * d * Mathf.Tan(cam.fieldOfView * 0.5f * Mathf.Deg2Rad);
            background.localPosition = new Vector3(0f, 0f, d);
            background.localRotation = Quaternion.identity;
            h *= 1.6f;                               // room to spare for the shifted picture
            background.localScale = new Vector3(h * cam.aspect, h, 1f);
            // Cover the screen without stretching the paper.
            Texture tex = paperInstance.mainTexture;
            if (tex != null)
            {
                float screen = cam.aspect, image = (float)tex.width / Mathf.Max(1, tex.height);
                Vector2 scale = screen > image ? new Vector2(1f, image / screen) : new Vector2(screen / image, 1f);
                paperInstance.mainTextureScale = scale;
                paperInstance.mainTextureOffset = (Vector2.one - scale) / 2f;
            }
        }

        IEnumerator LoadPaper()
        {
            if (paper == null) yield break;
            string url = Application.streamingAssetsPath + "/art/paper.jpg";
            if (!url.Contains("://")) url = "file://" + url;
            using (UnityWebRequest req = UnityWebRequest.Get(url))
            {
                yield return req.SendWebRequest();
                if (req.result != UnityWebRequest.Result.Success) yield break;
                var tex = new Texture2D(2, 2, TextureFormat.RGB24, false);
                if (!tex.LoadImage(req.downloadHandler.data)) yield break;
                tex.wrapMode = TextureWrapMode.Clamp;
                paperInstance = new Material(paper) { mainTexture = tex };
            }
        }

        // ── Labels: spot names, tray numbers ─────────────────────
        GUIStyle labelStyle;
        void OnGUI()
        {
            if (cam == null || root == null || Event.current.type != EventType.Repaint) return;
            if (labelStyle == null)
            {
                labelStyle = new GUIStyle(GUI.skin.label) { alignment = TextAnchor.MiddleCenter };
                Font brush = Resources.Load<Font>("Kalam-Regular");
                if (brush != null) labelStyle.font = brush; else labelStyle.fontStyle = FontStyle.Bold;
            }
            labelStyle.fontSize = Mathf.Clamp(Mathf.RoundToInt(Screen.height * 0.036f), 12, 34);
            float ex = width * Spot / 2f, ez = depth * Spot / 2f;
            if (flat)
            {
                for (int x = 0; x < width; x++) Label(new Vector3((x - (width - 1) / 2f) * Spot, -0.45f, -0.6f), (x + 1).ToString());
                HighlightTag();
                return;
            }
            if (mode == Mode.Trays)
            {
                for (int z = 0; z < height; z++)
                {
                    Vector3 c = TrayCentre(z);
                    Label(c + new Vector3(0f, 0f, ez + 0.5f), "Floor " + (z + 1));
                    for (int x = 0; x < width; x++) Label(c + new Vector3((x - (width - 1) / 2f) * Spot, 0f, -ez - 0.35f), (x + 1).ToString(), 0.75f);
                    for (int y = 0; y < depth; y++) Label(c + new Vector3(-ex - 0.35f, 0f, (y - (depth - 1) / 2f) * Spot), ((char)('A' + y)).ToString(), 0.75f);
                }
                HighlightTag();
                return;
            }
            InsetLabels();
            // Numbers along the edge nearest the camera, letters along the nearer side: one set each, on
            // paper tags, so none show through the cage. Turning the tower moves them to the new near edges.
            Vector3 eye = root.InverseTransformPoint(cam.transform.position);
            float nz = eye.z < 0f ? -ez : ez, nx = eye.x < 0f ? -ex : ex;
            for (int x = 0; x < width; x++)
                Label(new Vector3((x - (width - 1) / 2f) * Spot, 0f, nz + Mathf.Sign(nz) * 0.75f), (x + 1).ToString(), 0.8f, true);
            for (int y = 0; y < depth; y++)
                Label(new Vector3(nx + Mathf.Sign(nx) * 0.75f, 0f, (y - (depth - 1) / 2f) * Spot), ((char)('A' + y)).ToString(), 0.8f, true);
            // Floor numbers beside the corner post furthest left on screen, set out from it.
            Vector3 best = Vector3.zero; float left = float.MaxValue;
            foreach (Vector3 corner in new[] { new Vector3(-ex, 0, -ez), new Vector3(ex, 0, -ez), new Vector3(-ex, 0, ez), new Vector3(ex, 0, ez) })
            {
                Vector3 sp = cam.WorldToScreenPoint(root.TransformPoint(corner));
                if (sp.x < left) { left = sp.x; best = corner; }
            }
            Vector3 outward = new Vector3(Mathf.Sign(best.x), 0f, Mathf.Sign(best.z)) * 0.3f;
            for (int z = 0; z < height; z++) Label(best + outward + Vector3.up * (z * Layer + Layer / 2f), "Floor " + (z + 1), 0.72f, true, true);
            HighlightTag();
        }

        // The name of what the scanner is on ("ROW B", "B3"), in a tag over it, in the highlight colour.
        Texture2D white;
        void HighlightTag()
        {
            if (highlight.Count == 0 || highlightLabel.Length == 0) return;
            int spots = width * depth;
            Vector3 sum = Vector3.zero;
            foreach (int spot in highlight)
            {
                if (flat) sum += new Vector3((spot - (width - 1) / 2f) * Spot, height * Spot + 1.1f, 0f);
                else if (mode == Mode.Trays)
                {
                    int landing = 0;
                    while (landing < height - 1 && shown[landing * spots + spot].State != CellState.Empty) landing++;
                    sum += CellPosition(landing * spots + spot) + new Vector3(0f, 0f, 0.9f);
                }
                else sum += TowerSpot(spot) + Vector3.up * (height * Layer + 1f);
            }
            Vector3 sp = cam.WorldToScreenPoint(root.TransformPoint(sum / highlight.Count));
            if (sp.z <= 0f) return;
            if (white == null) { white = new Texture2D(1, 1); white.SetPixel(0, 0, Color.white); white.Apply(); }
            int before = labelStyle.fontSize;
            labelStyle.fontSize = Mathf.RoundToInt(before * 1.25f);
            Vector2 size = labelStyle.CalcSize(new GUIContent(highlightLabel));
            float pad = labelStyle.fontSize * 0.45f;
            var r = new Rect(sp.x - size.x / 2f - pad, Screen.height - sp.y - size.y / 2f - pad * 0.4f, size.x + pad * 2f, size.y + pad * 0.8f);
            float room = traysBeside ? Screen.width * InsetSplit : Screen.width;
            r.x = Mathf.Clamp(r.x, 4f, room - r.width - 4f);   // within the 3D view
            r.y = Mathf.Clamp(r.y, 4f, Screen.height - r.height - 4f);
            Color was = GUI.color;
            GUI.color = Ink;
            GUI.DrawTexture(new Rect(r.x - 3f, r.y - 3f, r.width + 6f, r.height + 6f), white);
            GUI.color = new Color(highlightColour.r, highlightColour.g, highlightColour.b, 1f);
            GUI.DrawTexture(r, white);
            GUI.color = was;
            labelStyle.normal.textColor = Ink;
            GUI.Label(r, highlightLabel, labelStyle);
            labelStyle.fontSize = before;
        }

        // Brushed paper dabs for labels: an uneven rounded shape of paper, with an ink rim that is heavy on
        // one side and dry (broken) on the other, like a quick brush ring. Made once, in three variants.
        Texture2D[] dabs;
        Texture2D Dab(int variant)
        {
            if (dabs == null) dabs = new Texture2D[3];
            if (dabs[variant] != null) return dabs[variant];
            const int W = 96, H = 64;
            var t = new Texture2D(W, H, TextureFormat.RGBA32, false) { wrapMode = TextureWrapMode.Clamp, filterMode = FilterMode.Bilinear };
            var px = new Color32[W * H];
            var rng = new System.Random(17 + variant * 101);
            float p1 = (float)rng.NextDouble() * 6.28f, p2 = (float)rng.NextDouble() * 6.28f, p3 = (float)rng.NextDouble() * 6.28f;
            float heavy = (float)rng.NextDouble() * 6.28f;     // the side the brush pressed hardest
            Color32 paper = PaperColour, ink = Ink;
            for (int y = 0; y < H; y++)
                for (int x = 0; x < W; x++)
                {
                    float u = (x + 0.5f) / W * 2f - 1f, v = (y + 0.5f) / H * 2f - 1f;
                    float ang = Mathf.Atan2(v, u);
                    float d = Mathf.Pow(Mathf.Pow(Mathf.Abs(u), 3.2f) + Mathf.Pow(Mathf.Abs(v), 3.2f), 1f / 3.2f);
                    float edge = 0.9f + 0.035f * Mathf.Sin(ang * 3f + p1) + 0.025f * Mathf.Sin(ang * 7f + p2) + 0.015f * Mathf.Sin(ang * 13f + p3);
                    float press = 0.5f + 0.5f * Mathf.Cos(ang - heavy);            // 1 on the heavy side, 0 opposite
                    float rim = 0.05f + 0.09f * press;
                    Color32 c = new Color32(0, 0, 0, 0);
                    if (d < edge - rim) c = new Color32(paper.r, paper.g, paper.b, 240);
                    else if (d < edge)
                    {
                        // Dry brush: streaks where the bristles skipped, more of them on the light side.
                        float streak = Mathf.PerlinNoise(ang * 9f + variant * 5f, d * 14f);
                        bool skip = streak > 0.45f + 0.4f * press;
                        c = skip ? new Color32(paper.r, paper.g, paper.b, 200) : new Color32(ink.r, ink.g, ink.b, (byte)(150 + 90 * press));
                    }
                    px[y * W + x] = c;
                }
            t.SetPixels32(px);
            t.Apply();
            return dabs[variant] = t;
        }

        // A label in the scene. tag: on a small paper tag with an ink edge, so it reads over the cage and the wash.
        // rightAlign: the tag ends at the point instead of centring on it (floor numbers, left of the post).
        void Label(Vector3 world, string text, float size = 1f, bool tag = false, bool rightAlign = false)
        {
            Vector3 sp = cam.WorldToScreenPoint(root.TransformPoint(world));
            if (sp.z <= 0f) return;
            int before = labelStyle.fontSize;
            labelStyle.fontSize = Mathf.Max(10, Mathf.RoundToInt(before * size));
            if (tag)
            {
                if (white == null) { white = new Texture2D(1, 1); white.SetPixel(0, 0, Color.white); white.Apply(); }
                Vector2 m = labelStyle.CalcSize(new GUIContent(text));
                // Sized from the font size, not CalcSize's height: Kalam's tall line box made square tags.
                float h = labelStyle.fontSize * 1.45f;
                float w = Mathf.Max(m.x + labelStyle.fontSize * (text.Length > 2 ? 1.3f : 0.8f), h * 1.1f);   // longer words need room inside the brushed rim
                float x0 = rightAlign ? sp.x - w : sp.x - w / 2f;
                x0 = Mathf.Clamp(x0, 4f, Screen.width - w - 4f);   // never off the edge of the screen
                var box = new Rect(x0, Screen.height - sp.y - h / 2f, w, h);
                // A painted paper dab, not a box: one of three brushed shapes, tilted a little, chosen by the text.
                int h0 = 0; foreach (char ch in text) h0 = h0 * 31 + ch;
                h0 &= 0x7fffffff;
                Matrix4x4 m0 = GUI.matrix;
                GUIUtility.RotateAroundPivot(((h0 % 7) - 3) * 1.3f, box.center);
                GUI.DrawTexture(new Rect(box.x - h * 0.12f, box.y - h * 0.1f, box.width + h * 0.24f, box.height + h * 0.2f), Dab(h0 % 3));
                labelStyle.normal.textColor = Ink;
                GUI.Label(box, text, labelStyle);
                GUI.matrix = m0;
                labelStyle.fontSize = before;
                return;
            }
            var r = new Rect(sp.x - 60f, Screen.height - sp.y - 16f, 120f, 32f);
            labelStyle.normal.textColor = PaperColour;
            GUI.Label(new Rect(r.x + 1.5f, r.y + 1.5f, r.width, r.height), text, labelStyle);
            labelStyle.normal.textColor = Ink;
            GUI.Label(r, text, labelStyle);
            labelStyle.fontSize = before;
        }

        // ── Making objects and meshes ───────────────────────────
        GameObject Solid(Transform parent, string name, Mesh mesh, Vector3 position, Color colour, float outline)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.transform.localPosition = position;
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = wash;
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            mr.receiveShadows = false;
            Paint(mr, colour, outline);
            return go;
        }

        GameObject Glow(Transform parent, string name, Mesh mesh, Color colour)
        {
            var go = new GameObject(name);
            go.transform.SetParent(parent, false);
            go.AddComponent<MeshFilter>().sharedMesh = mesh;
            var mr = go.AddComponent<MeshRenderer>();
            mr.sharedMaterial = glow;
            mr.shadowCastingMode = UnityEngine.Rendering.ShadowCastingMode.Off;
            mr.receiveShadows = false;
            Tint(go.transform, colour);
            go.SetActive(false);
            return go;
        }

        // The page's painting uses heavy sumi lines; every outline is drawn this much bolder.
        const float InkWeight = 1.8f;
        static void Paint(Renderer r, Color colour, float outline)
        {
            r.GetPropertyBlock(block);
            block.SetColor("_Color", colour);
            block.SetFloat("_Outline", outline * InkWeight);
            r.SetPropertyBlock(block);
        }

        static void Tint(Transform t, Color colour)
        {
            var r = t.GetComponent<Renderer>();
            r.GetPropertyBlock(block);
            block.SetColor("_Color", colour);
            r.SetPropertyBlock(block);
        }

        // A prism standing on the XZ plane, centred on the origin: a disc with many sides, a square stone
        // with four. Smooth sides for round things.
        static Mesh Prism(int sides, float radius, float h, float phaseDegrees, bool smooth)
        {
            var v = new List<Vector3>(); var n = new List<Vector3>(); var tri = new List<int>();
            float top = h / 2f, bottom = -h / 2f, phase = phaseDegrees * Mathf.Deg2Rad;
            Vector3 P(int k, float y) { float a = phase + k * 2f * Mathf.PI / sides; return new Vector3(Mathf.Cos(a) * radius, y, Mathf.Sin(a) * radius); }
            // Top cap, facing up.
            int c = v.Count; v.Add(new Vector3(0, top, 0)); n.Add(Vector3.up);
            for (int k = 0; k <= sides; k++) { v.Add(P(k, top)); n.Add(Vector3.up); }
            for (int k = 0; k < sides; k++) { tri.Add(c); tri.Add(c + 2 + k); tri.Add(c + 1 + k); }
            // Bottom cap, facing down.
            c = v.Count; v.Add(new Vector3(0, bottom, 0)); n.Add(Vector3.down);
            for (int k = 0; k <= sides; k++) { v.Add(P(k, bottom)); n.Add(Vector3.down); }
            for (int k = 0; k < sides; k++) { tri.Add(c); tri.Add(c + 1 + k); tri.Add(c + 2 + k); }
            // Sides.
            for (int k = 0; k < sides; k++)
            {
                Vector3 b0 = P(k, bottom), b1 = P(k + 1, bottom), t0 = P(k, top), t1 = P(k + 1, top);
                Vector3 face = new Vector3((b0.x + b1.x) / 2f, 0f, (b0.z + b1.z) / 2f).normalized;
                Vector3 n0 = smooth ? new Vector3(b0.x, 0f, b0.z).normalized : face, n1 = smooth ? new Vector3(b1.x, 0f, b1.z).normalized : face;
                int s = v.Count;
                v.Add(b0); v.Add(b1); v.Add(t0); v.Add(t1);
                n.Add(n0); n.Add(n1); n.Add(n0); n.Add(n1);
                tri.Add(s); tri.Add(s + 2); tri.Add(s + 3);
                tri.Add(s); tri.Add(s + 3); tri.Add(s + 1);
            }
            var m = new Mesh();
            m.SetVertices(v); m.SetNormals(n); m.SetTriangles(tri, 0);
            m.RecalculateBounds();
            return m;
        }

        static Mesh Box(Vector3 size)
        {
            var v = new List<Vector3>(); var n = new List<Vector3>(); var tri = new List<int>();
            Vector3 half = size / 2f;
            foreach (Vector3 face in new[] { Vector3.up, Vector3.down, Vector3.left, Vector3.right, Vector3.forward, Vector3.back })
            {
                Vector3 up = Mathf.Abs(face.y) > 0.5f ? Vector3.forward : Vector3.up;
                Vector3 right = Vector3.Cross(face, up);
                Vector3 c = Vector3.Scale(face, half), u = Vector3.Scale(right, half), w = Vector3.Scale(up, half);
                int s = v.Count;
                v.Add(c - u - w); v.Add(c - u + w); v.Add(c + u + w); v.Add(c + u - w);
                for (int k = 0; k < 4; k++) n.Add(face);
                tri.Add(s); tri.Add(s + 1); tri.Add(s + 2);
                tri.Add(s); tri.Add(s + 2); tri.Add(s + 3);
            }
            var m = new Mesh();
            m.SetVertices(v); m.SetNormals(n); m.SetTriangles(tri, 0);
            m.RecalculateBounds();
            return m;
        }

        // A flat ring in the XZ plane (drawn from both sides by the glow shader).
        static Mesh Ring(float inner, float outer, int sides)
        {
            var v = new List<Vector3>(); var tri = new List<int>();
            for (int k = 0; k <= sides; k++)
            {
                float a = k * 2f * Mathf.PI / sides;
                v.Add(new Vector3(Mathf.Cos(a) * inner, 0f, Mathf.Sin(a) * inner));
                v.Add(new Vector3(Mathf.Cos(a) * outer, 0f, Mathf.Sin(a) * outer));
            }
            for (int k = 0; k < sides; k++)
            {
                int s = k * 2;
                tri.Add(s); tri.Add(s + 2); tri.Add(s + 1);
                tri.Add(s + 1); tri.Add(s + 2); tri.Add(s + 3);
            }
            var m = new Mesh();
            m.SetVertices(v); m.SetTriangles(tri, 0);
            var normals = new List<Vector3>(); for (int k = 0; k < v.Count; k++) normals.Add(Vector3.up);
            m.SetNormals(normals);
            m.RecalculateBounds();
            return m;
        }

        static Mesh Quad()
        {
            var m = new Mesh();
            m.SetVertices(new List<Vector3> { new Vector3(-0.5f, -0.5f, 0), new Vector3(-0.5f, 0.5f, 0), new Vector3(0.5f, 0.5f, 0), new Vector3(0.5f, -0.5f, 0) });
            m.SetUVs(0, new List<Vector2> { new Vector2(0, 0), new Vector2(0, 1), new Vector2(1, 1), new Vector2(1, 0) });
            m.SetTriangles(new List<int> { 0, 1, 2, 0, 2, 3 }, 0);
            m.RecalculateBounds();
            return m;
        }
    }
}
