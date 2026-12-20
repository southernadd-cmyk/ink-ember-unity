// Solid things in the tower, painted like an ink-wash illustration (no lights):
// - a brush outline: the back faces pushed out along the normal, by a width that swells and thins
//   along the stroke, so it reads as a brush line rather than a pen line;
// - a wash: flat colour in two soft tones, mottled where the ink settled unevenly;
// - ink pooling darker at the edges, as wet ink does on paper;
// - dry-brush flecks, streaked along the stroke, where the brush ran out and the paper shows.
// Colour per object comes through a MaterialPropertyBlock (_Color, _Outline).
Shader "Ink/Wash"
{
    Properties
    {
        _Color ("Colour", Color) = (1,1,1,1)
        _Ink ("Ink", Color) = (0.1,0.09,0.08,1)
        _Paper ("Paper", Color) = (0.96,0.93,0.86,1)
        _Outline ("Outline width", Float) = 0.025
        _Shade ("Shade depth", Range(0,1)) = 0.3
        _Dry ("Dry brush", Range(0,1)) = 0.35
    }
    CGINCLUDE
    #include "UnityCG.cginc"
    float inkHash (float3 p) { return frac(sin(dot(p, float3(12.9898, 78.233, 37.719))) * 43758.5453); }
    float inkNoise (float3 p)
    {
        float3 i = floor(p), f = frac(p);
        f = f * f * (3.0 - 2.0 * f);
        float a = lerp(inkHash(i), inkHash(i + float3(1, 0, 0)), f.x);
        float b = lerp(inkHash(i + float3(0, 1, 0)), inkHash(i + float3(1, 1, 0)), f.x);
        float c = lerp(inkHash(i + float3(0, 0, 1)), inkHash(i + float3(1, 0, 1)), f.x);
        float d = lerp(inkHash(i + float3(0, 1, 1)), inkHash(i + float3(1, 1, 1)), f.x);
        return lerp(lerp(a, b, f.y), lerp(c, d, f.y), f.z);
    }
    ENDCG
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }
        Pass
        {
            Cull Front
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            fixed4 _Ink;
            float _Outline;
            struct appdata { float4 vertex : POSITION; float3 normal : NORMAL; };
            struct v2f { float4 pos : SV_POSITION; };
            v2f vert (appdata v)
            {
                v2f o;
                float3 w = mul(unity_ObjectToWorld, v.vertex).xyz;
                // Pressure along the stroke: thick, thin, thick.
                float pressure = 0.35 + 1.3 * inkNoise(w * 2.7);
                float3 p = v.vertex.xyz + normalize(v.normal) * _Outline * pressure;
                o.pos = UnityObjectToClipPos(float4(p, 1.0));
                return o;
            }
            fixed4 frag (v2f i) : SV_Target { return _Ink; }
            ENDCG
        }
        Pass
        {
            Cull Back
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            fixed4 _Color;
            fixed4 _Ink;
            fixed4 _Paper;
            float _Shade;
            float _Dry;
            struct appdata { float4 vertex : POSITION; float3 normal : NORMAL; };
            struct v2f { float4 pos : SV_POSITION; float3 n : TEXCOORD0; float3 w : TEXCOORD1; };
            v2f vert (appdata v)
            {
                v2f o;
                o.pos = UnityObjectToClipPos(v.vertex);
                o.n = UnityObjectToWorldNormal(v.normal);
                o.w = mul(unity_ObjectToWorld, v.vertex).xyz;
                return o;
            }
            fixed4 frag (v2f i) : SV_Target
            {
                float3 n = normalize(i.n);
                float3 l = normalize(float3(-0.45, 0.85, -0.3));
                float d = dot(n, l) * 0.5 + 0.5;
                // Two washes: a light one, and a second layer laid over the side away from the light.
                float wash = lerp(1.0 - _Shade, 1.0, smoothstep(0.42, 0.55, d));
                float3 c = _Color.rgb * wash;
                // Where the ink settled unevenly.
                float mottle = inkNoise(i.w * 2.3) * 0.6 + inkNoise(i.w * 7.0) * 0.4;
                c *= lerp(0.86, 1.1, mottle);
                // Wet ink pools at the edge of a wash.
                float3 v = normalize(_WorldSpaceCameraPos - i.w);
                float rim = 1.0 - saturate(dot(n, v));
                c = lerp(c, c * 0.45 + _Ink.rgb * 0.25, smoothstep(0.5, 0.95, rim) * 0.7);
                // Dry brush: paper showing through, streaked across the surface.
                float3 streak = float3(i.w.x * 1.6 + i.w.z * 1.1, i.w.y * 26.0, i.w.z * 1.6 - i.w.x * 0.7);
                float dry = smoothstep(0.74, 0.93, inkNoise(streak)) * _Dry;
                c = lerp(c, _Paper.rgb, dry);
                return fixed4(saturate(c), 1.0);
            }
            ENDCG
        }
    }
}
