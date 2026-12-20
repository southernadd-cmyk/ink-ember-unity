// Solid things in the tower: counters, rods, trays. An ink-wash look without lights: a brush outline
// (the back faces, pushed out along the normal) and soft banded shading from a fixed paper-light,
// with a faint grain. Colour per object comes through a MaterialPropertyBlock (_Color).
Shader "Ink/Wash"
{
    Properties
    {
        _Color ("Colour", Color) = (1,1,1,1)
        _Ink ("Ink", Color) = (0.13,0.12,0.1,1)
        _Outline ("Outline width", Float) = 0.025
        _Shade ("Shade depth", Range(0,1)) = 0.42
    }
    SubShader
    {
        Tags { "RenderType"="Opaque" "Queue"="Geometry" }
        Pass
        {
            Cull Front
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            fixed4 _Ink;
            float _Outline;
            struct appdata { float4 vertex : POSITION; float3 normal : NORMAL; };
            struct v2f { float4 pos : SV_POSITION; };
            v2f vert (appdata v)
            {
                v2f o;
                float3 p = v.vertex.xyz + normalize(v.normal) * _Outline;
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
            #include "UnityCG.cginc"
            fixed4 _Color;
            fixed4 _Ink;
            float _Shade;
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
                // Two soft washes rather than smooth shading.
                float wash = lerp(1.0 - _Shade, 1.0, smoothstep(0.38, 0.52, d)) * lerp(0.92, 1.0, smoothstep(0.7, 0.85, d));
                float3 c = _Color.rgb * wash;
                // Ink pooling at the edges seen from the camera.
                float3 v = normalize(_WorldSpaceCameraPos - i.w);
                float rim = 1.0 - saturate(dot(n, v));
                c = lerp(c, _Ink.rgb, smoothstep(0.72, 1.0, rim) * 0.45);
                // Paper grain.
                float g = frac(sin(dot(floor(i.w * 48.0), float3(12.9898, 78.233, 37.719))) * 43758.5453);
                c *= 1.0 - 0.045 * g;
                return fixed4(c, 1.0);
            }
            ENDCG
        }
    }
}
