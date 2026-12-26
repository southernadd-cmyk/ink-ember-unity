// Browser host for the same match controller, rules, puzzles, AI and saves used by Unity.
// Rendering alone is replaced: the HTML draws the exact PublicState passed back by this assembly.
using System;
using System.Collections;
using System.Diagnostics;
using System.Runtime.InteropServices.JavaScript;
using System.Runtime.Versioning;
using System.Text.Json;
using System.Text.Json.Serialization;
using InkEmber.Rules;

namespace InkEmber
{
    // No graphics engine, animation or canvas required. The C# controller retains the same rival
    // delays and legal-move semantics; the wrapper renders the tray maps and the scan highlight.
    internal sealed class BrowserView
    {
        internal string ModeName { get; private set; } = "trays";
        internal bool Busy => false;
        internal readonly Timing tuning = new Timing();
        internal sealed class Timing
        {
            internal float rivalDelay = 0.7f, rivalDelayAfterLine = 1.6f, rivalStepDelay = 0.8f;
            internal bool reducedMotion { get; set; }
        }
        internal void Show(MatchState match, bool reset) { ModeName = match.IsTower ? "trays" : "flat"; }
    }

    public sealed partial class InkGame
    {
        private readonly Stopwatch browserClock = Stopwatch.StartNew();
        private IEnumerator browserRival;
        private string browserJson;
        private void StartCoroutine(IEnumerator routine)
        {
            browserRival = routine;
            // Unity begins a coroutine immediately, through its first yield.
            AdvanceRival();
        }
        private void StopAllCoroutines() { browserRival = null; }
        private void AdvanceRival()
        {
            var routine = browserRival;
            if (routine != null && !routine.MoveNext() && browserRival == routine) browserRival = null;
        }
        private void BrowserPublish(PublicState state)
        {
            browserJson = JsonSerializer.Serialize(state, BrowserJson.Default.PublicState);
        }
        private string TakeState() { var json = browserJson; browserJson = null; return json; }

        internal string BrowserInitialize() { Awake(); Start(); return TakeState(); }
        internal string BrowserTick()
        {
            // Every animation frame during a rival's turn, not a blocking rule search.
            if (!paused) AdvanceRival();
            return TakeState();
        }
        internal string BrowserCommand(string method, string arg)
        {
            switch (method)
            {
                case "RequestState": RequestState(arg); break;
                case "ResetGame": ResetGame(arg); break;
                case "StartPuzzle": StartPuzzle(arg); break;
                case "PlayMove": PlayMove(arg); break;
                case "PlayColumn": PlayColumn(arg); break;
                case "LoadState": LoadState(arg); break;
                case "SetPaused": SetPaused(arg); break;
                case "HighlightColumn": HighlightColumn(arg); break;
                case "SetReducedMotion": SetReducedMotion(arg); break;
                case "SetView": SetView(arg); break;
                case "TurnView": TurnView(arg); break;
                default: throw new ArgumentException("Unknown game command");
            }
            return TakeState();
        }
    }

    [JsonSourceGenerationOptions(IncludeFields = true)]
    [JsonSerializable(typeof(InkGame.PublicState))]
    internal partial class BrowserJson : JsonSerializerContext { }

    [SupportedOSPlatform("browser")]
    public static partial class Browser
    {
        private static InkGame game;
        public static void Main() { }
        [JSExport]
        public static string Start()
        {
            game = new InkGame();
            return game.BrowserInitialize();
        }
        [JSExport]
        public static string Command(string method, string arg) => game.BrowserCommand(method, arg);
        [JSExport]
        public static string Tick() => game.BrowserTick();
    }
}
