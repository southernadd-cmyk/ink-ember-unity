using System;
using System.IO;
using UnityEditor;
using UnityEditor.Build;
using UnityEditor.Build.Reporting;
using UnityEditor.SceneManagement;
using UnityEngine;
using UnityEngine.SceneManagement;

namespace InkEmber.Editor
{
    public static class BuildWeb
    {
        private const string ScenePath = "Assets/Scenes/InkTable.unity";

        [MenuItem("Ink & Ember/Generate prototype scene")]
        public static void GenerateScene()
        {
            Directory.CreateDirectory("Assets/Scenes");
            AssetDatabase.Refresh();
            var scene = EditorSceneManager.NewScene(NewSceneSetup.EmptyScene, NewSceneMode.Single);
            var cameraObject = new GameObject("Main Camera");
            cameraObject.tag = "MainCamera";
            var camera = cameraObject.AddComponent<Camera>();
            camera.clearFlags = CameraClearFlags.SolidColor;
            camera.backgroundColor = new Color(0.96f, 0.94f, 0.89f);
            camera.orthographic = false;   // TowerView sets the camera up for each view
            var controller = new GameObject("GameController");
            var game = controller.AddComponent<InkEmber.InkGame>();
            // Materials for the Ink shaders, referenced from the scene so the build includes the shaders.
            Directory.CreateDirectory("Assets/Generated");
            AssetDatabase.Refresh();
            game.washMaterial = MakeMaterial("Ink/Wash", "Assets/Generated/InkWash.mat");
            game.glowMaterial = MakeMaterial("Ink/Glow", "Assets/Generated/InkGlow.mat");
            game.paperMaterial = MakeMaterial("Ink/Paper", "Assets/Generated/InkPaper.mat");
            game.blotMaterial = MakeMaterial("Ink/Blot", "Assets/Generated/InkBlot.mat");
            game.grainMaterial = MakeMaterial("Ink/Grain", "Assets/Generated/InkGrain.mat");
            if (!EditorSceneManager.SaveScene(scene, ScenePath)) throw new Exception("Could not save generated scene.");
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
        }

        private static Material MakeMaterial(string shaderName, string path)
        {
            Shader shader = Shader.Find(shaderName);
            if (shader == null) throw new Exception("Shader not found: " + shaderName);
            AssetDatabase.DeleteAsset(path);
            var material = new Material(shader);
            AssetDatabase.CreateAsset(material, path);
            AssetDatabase.SaveAssets();
            return AssetDatabase.LoadAssetAtPath<Material>(path);
        }

        [MenuItem("Ink & Ember/Generate scene and build Web slice")]
        public static void Build()
        {
            try
            {
                GenerateScene();
                PlayerSettings.companyName = "Ink and Ember";
                PlayerSettings.productName = "Ink and Ember";
                PlayerSettings.WebGL.template = "PROJECT:InkAccessible";
                // No Content-Encoding configuration is required for the first CI artifact.
                // This increases download size; production should review compression.
                PlayerSettings.WebGL.compressionFormat = WebGLCompressionFormat.Disabled;
                // Name the build files by their content, so a browser never mixes a cached file from an
                // older build with newer code (that crashed on load: "memory access out of bounds").
                PlayerSettings.WebGL.nameFilesAsHashes = true;
                PlayerSettings.SplashScreen.show = false;          // no black splash before the painting
                // Smaller download and faster start: IL2CPP built for size, unused engine and .NET code stripped.
                // Assets/link.xml keeps all of our own code (the page calls it by name).
                PlayerSettings.SetIl2CppCodeGeneration(NamedBuildTarget.WebGL, Il2CppCodeGeneration.OptimizeSize);
                PlayerSettings.SetManagedStrippingLevel(NamedBuildTarget.WebGL, ManagedStrippingLevel.High);
                PlayerSettings.stripEngineCode = true;
                string output = Path.GetFullPath("build/WebGL");
                Directory.CreateDirectory(output);
                BuildReport report = BuildPipeline.BuildPlayer(new BuildPlayerOptions
                {
                    scenes = new[] { ScenePath },
                    locationPathName = output,
                    target = BuildTarget.WebGL,
                    options = BuildOptions.None
                });
                if (report.summary.result != BuildResult.Succeeded)
                    throw new Exception("Unity Web build did not succeed: " + report.summary.result);
                Debug.Log("Ink & Ember Web build created at " + output);
            }
            catch (Exception exception)
            {
                Debug.LogException(exception);
                if (Application.isBatchMode) EditorApplication.Exit(1);
                else throw;
            }
        }
    }
}
