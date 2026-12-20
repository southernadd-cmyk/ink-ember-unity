// A soft wash with a ragged edge, from a texture's alpha: the ink shadow pooled under the tower.
Shader "Ink/Blot"
{
    Properties
    {
        _MainTex ("Shape", 2D) = "white" {}
        _Color ("Colour", Color) = (0.1,0.09,0.08,0.3)
    }
    SubShader
    {
        Tags { "RenderType"="Transparent" "Queue"="Transparent-10" "IgnoreProjector"="True" }
        Blend SrcAlpha OneMinusSrcAlpha
        ZWrite Off
        Cull Off
        Pass
        {
            CGPROGRAM
            #pragma vertex vert
            #pragma fragment frag
            #include "UnityCG.cginc"
            sampler2D _MainTex;
            fixed4 _Color;
            struct appdata { float4 vertex : POSITION; float2 uv : TEXCOORD0; };
            struct v2f { float4 pos : SV_POSITION; float2 uv : TEXCOORD0; };
            v2f vert (appdata v) { v2f o; o.pos = UnityObjectToClipPos(v.vertex); o.uv = v.uv; return o; }
            fixed4 frag (v2f i) : SV_Target { fixed4 t = tex2D(_MainTex, i.uv); return fixed4(_Color.rgb, _Color.a * t.a); }
            ENDCG
        }
    }
}
