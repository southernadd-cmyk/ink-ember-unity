// Paper fibres laid over the whole picture last, multiplied in, so the tower, the washes and the marks
// all sit on the same sheet of paper.
Shader "Ink/Grain"
{
    Properties
    {
        _MainTex ("Grain", 2D) = "white" {}
        _Scale ("Texels per pixel", Float) = 0.004
    }
    SubShader
    {
        Tags { "RenderType"="Transparent" "Queue"="Overlay" "IgnoreProjector"="True" }
        Blend DstColor Zero
        ZWrite Off
        ZTest Always
        Cull Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex;
            float _Scale;
            struct appdata { float4 vertex : POSITION; };
            struct v2f { float4 pos : SV_POSITION; float4 screen : TEXCOORD0; };
            v2f vert (appdata v) { v2f o; o.pos = UnityObjectToClipPos(v.vertex); o.screen = ComputeScreenPos(o.pos); return o; }
            fixed4 frag (v2f i) : SV_Target
            {
                float2 px = i.screen.xy / max(i.screen.w, 1e-5) * _ScreenParams.xy;
                return tex2D(_MainTex, px * _Scale);
            }
            ENDCG
        }
    }
}
