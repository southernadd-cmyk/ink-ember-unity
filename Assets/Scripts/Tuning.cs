using System;
using UnityEngine;

namespace InkEmber
{
    // Every number and colour that shapes how the board looks and moves. The defaults are here; the page
    // sends tuning.json (and the ?tune=1 panel's changes) through InkGame.Tune, so feel can be adjusted
    // without a Unity build (docs/ROADMAP-V1.md). Times are in seconds; sizes are fractions of a cell.
    [Serializable]
    public sealed class Tuning
    {
        // A counter falling and landing
        public float dropTime = 0.34f;          // a fall of the full board height
        public float dropBounce = 0.12f;        // rebound height after landing
        public float bounceTime = 0.16f;
        public float landSquash = 0.14f;
        public float squashTime = 0.14f;
        public float splashTime = 0.45f;
        public float splashAlpha = 0.55f;
        // A four turning to stone: the signature moment
        public float stoneHold = 0.35f;         // the four glows before it sets
        public float stonePulse = 0.12f;
        public float stoneStagger = 0.09f;      // one seal after another
        public float stoneTime = 0.34f;
        public float stoneStamp = 1.5f;         // the seal starts this big and stamps down
        // Chips
        public float steamTime = 0.6f;
        public float relightTime = 0.45f;
        public float overlayFade = 0.25f;
        // The rival's pace, after the board has finished moving
        public float rivalDelay = 0.7f;         // playtest: 1.5s felt like dead time after the drop
        public float rivalDelayAfterLine = 1.6f;
        public float rivalStepDelay = 0.8f;
        // Layout
        public float boardHeight = 0.86f;       // share of the canvas height
        public float boardWidth = 0.94f;        // share of the canvas width, when no portrait
        public float counterScale = 0.88f;
        public float slotScale = 0.9f;
        public float glyphScale = 0.62f;
        public float frameWidth = 0.08f;
        public float portraitHeight = 0.5f;     // share of the canvas height
        public float lockAlpha = 0.16f;
        public float backingAlpha = 0.05f;
        // Colours (#rrggbb or #rrggbbaa)
        public string yourTint = "#ffffff";
        public string rivalTint = "#ffffff";
        public string lockColour = "#a33c31";
        public string frameShadow = "#24211b";
        public string emberColour = "#d9772b";
        public string paperColour = "#f4eedf";
        // Players who prefer less motion: no falling, bouncing or stamping, just short fades.
        public bool reducedMotion;

        public static Color Parse(string hex, Color fallback)
        {
            Color c;
            return ColorUtility.TryParseHtmlString(hex ?? "", out c) ? c : fallback;
        }
    }
}
