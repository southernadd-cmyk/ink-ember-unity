using System;
using System.IO;
using UnityEditor;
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
            camera.orthographic = true;
            var controller = new GameObject("GameController");
            controller.AddComponent<InkEmber.InkGame>();
            if (!EditorSceneManager.SaveScene(scene, ScenePath)) throw new Exception("Could not save generated scene.");
            EditorBuildSettings.scenes = new[] { new EditorBuildSettingsScene(ScenePath, true) };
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
