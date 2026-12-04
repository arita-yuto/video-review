using UnityEditor;
using UnityEngine;

namespace VideoReview.Editor.API
{
    [InitializeOnLoad]
    public static class VideoReviewSettings
    {
        private const string PrefPrefix = "VideoReview.Settings.";
        private const string PreferencesPath = "Preferences/VideoReview";
        private const string ProjectSettingsPath = "Project/VideoReview";

        // What VideoReviewAPI starts with: the environment variables, or empty.
        private static readonly string _environmentServerUrl = VideoReviewAPI.ServerUrl.Trim();
        private static readonly string _environmentApiToken = VideoReviewAPI.ApiToken.Trim();
        private static readonly int _defaultTimeoutMs = VideoReviewAPI.TimeoutMs;

        private static SettingsProvider _provider;
        private static string _connectionStatus = string.Empty;
        private static bool _connectionFailed;
        private static int _checkRequest;
        private static double _checkDueTime;

        static VideoReviewSettings()
        {
            CarryOverTestWindowPrefs();
            Apply();
        }

        public static void OpenPreferences()
        {
            SettingsService.OpenUserPreferences(PreferencesPath);
        }

        [SettingsProvider]
        public static SettingsProvider CreateProvider()
        {
            _provider = new SettingsProvider(PreferencesPath, SettingsScope.User)
            {
                label = "VideoReview",
                activateHandler = (_, _) => CheckConnection(),
                guiHandler = _ => DrawPreferences(),
            };

            return _provider;
        }

        [SettingsProvider]
        public static SettingsProvider CreateProjectProvider()
        {
            return new SettingsProvider(ProjectSettingsPath, SettingsScope.Project)
            {
                label = "VideoReview",
                guiHandler = _ => DrawProjectSettings(),
            };
        }

        private static void DrawProjectSettings()
        {
            EditorGUI.BeginChangeCheck();

            string serverUrl;

            using (new EditorGUI.DisabledScope(_environmentServerUrl.Length > 0))
            {
                var shownServerUrl = _environmentServerUrl.Length > 0 ? VideoReviewAPI.ServerUrl : VideoReviewProjectSettings.instance.ServerUrl;
                // Saved once on Enter or focus loss, since the file is committed.
                serverUrl = EditorGUILayout.DelayedTextField("Server URL", shownServerUrl);

                if (_environmentServerUrl.Length > 0)
                {
                    EditorGUILayout.LabelField(" ", "From VIDEO_REVIEW_SERVER_URL", EditorStyles.miniLabel);
                }
            }

            if (EditorGUI.EndChangeCheck())
            {
                SaveProjectServerUrl(serverUrl);
            }
        }

        private static void SaveProjectServerUrl(string serverUrl)
        {
            var projectSettings = VideoReviewProjectSettings.instance;

            if (_environmentServerUrl.Length > 0 || serverUrl.Trim() == projectSettings.ServerUrl)
            {
                return;
            }

            projectSettings.SetServerUrl(serverUrl.Trim());
            Apply();
        }

        private static void DrawPreferences()
        {
            EditorGUI.BeginChangeCheck();

            string serverUrl;
            string apiToken;
            var projectServerUrl = VideoReviewProjectSettings.instance.ServerUrl;

            using (new EditorGUI.DisabledScope(_environmentServerUrl.Length > 0 || projectServerUrl.Length > 0))
            {
                serverUrl = EditorGUILayout.TextField("Server URL", VideoReviewAPI.ServerUrl);

                if (_environmentServerUrl.Length > 0)
                {
                    EditorGUILayout.LabelField(" ", "From VIDEO_REVIEW_SERVER_URL", EditorStyles.miniLabel);
                }
                else if (projectServerUrl.Length > 0)
                {
                    EditorGUILayout.LabelField(" ", "From Project Settings", EditorStyles.miniLabel);
                }
            }

            using (new EditorGUI.DisabledScope(_environmentApiToken.Length > 0))
            {
                apiToken = EditorGUILayout.PasswordField("API Token", VideoReviewAPI.ApiToken);

                if (_environmentApiToken.Length > 0)
                {
                    EditorGUILayout.LabelField(" ", "From VIDEO_REVIEW_API_TOKEN", EditorStyles.miniLabel);
                }
            }

            var timeoutMs = EditorGUILayout.DelayedIntField("Timeout (ms)", VideoReviewAPI.TimeoutMs);

            if (EditorGUI.EndChangeCheck())
            {
                Save(serverUrl, apiToken, timeoutMs);
            }

            EditorGUILayout.Space();
            EditorGUILayout.HelpBox(_connectionStatus, _connectionFailed ? MessageType.Error : MessageType.Info);
            EditorGUILayout.BeginHorizontal();

            if (GUILayout.Button("Check", GUILayout.ExpandWidth(false)))
            {
                CheckConnection();
            }

            if (GUILayout.Button("How to get an API token", GUILayout.ExpandWidth(false)))
            {
                Application.OpenURL("https://arita-yuto.github.io/video-review/admin/api-token/");
            }

            EditorGUILayout.EndHorizontal();
        }

        private static void Save(string serverUrl, string apiToken, int timeoutMs)
        {
            var savedServerUrl = VideoReviewAPI.ServerUrl;
            var savedApiToken = VideoReviewAPI.ApiToken;

            // A field set by a higher source is not saved, so unsetting that source returns to the saved value.
            if (_environmentServerUrl.Length == 0 && VideoReviewProjectSettings.instance.ServerUrl.Length == 0)
            {
                SaveIfEdited("ServerUrl", savedServerUrl, serverUrl.Trim());
            }

            if (_environmentApiToken.Length == 0)
            {
                SaveIfEdited("ApiToken", savedApiToken, apiToken.Trim());
            }

            if (Mathf.Max(1000, timeoutMs) != VideoReviewAPI.TimeoutMs)
            {
                EditorPrefs.SetInt(PrefPrefix + "TimeoutMs", Mathf.Max(1000, timeoutMs));
            }

            Apply();

            if (VideoReviewAPI.ServerUrl != savedServerUrl || VideoReviewAPI.ApiToken != savedApiToken)
            {
                ScheduleCheck();
            }
        }

        // The text fields save on every keystroke, so the check waits for typing to pause.
        private static void ScheduleCheck()
        {
            _checkDueTime = EditorApplication.timeSinceStartup + 0.5;
            EditorApplication.update -= CheckWhenDue;
            EditorApplication.update += CheckWhenDue;
        }

        private static void CheckWhenDue()
        {
            if (EditorApplication.timeSinceStartup < _checkDueTime)
            {
                return;
            }

            EditorApplication.update -= CheckWhenDue;
            CheckConnection();
        }

        private static async void CheckConnection()
        {
            var request = ++_checkRequest;
            ShowConnection("Checking...", false);

            var error = await VideoReviewAPI.CheckConnection();

            // A later check owns the status.
            if (request != _checkRequest)
            {
                return;
            }

            ShowConnection(error ?? "Connected", error != null);
        }

        private static void ShowConnection(string status, bool failed)
        {
            _connectionStatus = status;
            _connectionFailed = failed;
            _provider?.Repaint();
        }

        private static void SaveIfEdited(string name, string current, string edited)
        {
            if (edited == current)
            {
                return;
            }

            if (edited.Length == 0)
            {
                EditorPrefs.DeleteKey(PrefPrefix + name);
            }
            else
            {
                EditorPrefs.SetString(PrefPrefix + name, edited);
            }
        }

        // VideoReviewAPI keeps plain statics because EditorPrefs cannot be read off the main thread.
        private static void Apply()
        {
            var serverUrl = EditorPrefs.GetString(PrefPrefix + "ServerUrl", string.Empty);
            var apiToken = EditorPrefs.GetString(PrefPrefix + "ApiToken", string.Empty);

            var projectServerUrl = VideoReviewProjectSettings.instance.ServerUrl;

            // An environment variable wins over the project setting, which wins over the saved value.
            if (_environmentServerUrl.Length > 0)
            {
                VideoReviewAPI.ServerUrl = _environmentServerUrl;
            }
            else if (projectServerUrl.Length > 0)
            {
                VideoReviewAPI.ServerUrl = projectServerUrl;
            }
            else
            {
                VideoReviewAPI.ServerUrl = serverUrl;
            }

            VideoReviewAPI.ApiToken = _environmentApiToken.Length > 0 ? _environmentApiToken : apiToken;
            VideoReviewAPI.TimeoutMs = EditorPrefs.GetInt(PrefPrefix + "TimeoutMs", _defaultTimeoutMs);
        }

        private static void CarryOverTestWindowPrefs()
        {
            const string testWindowPrefix = "VideoReview.API.Test.";

            foreach (var name in new[] { "ServerUrl", "ApiToken" })
            {
                if (!EditorPrefs.HasKey(PrefPrefix + name) && EditorPrefs.HasKey(testWindowPrefix + name))
                {
                    EditorPrefs.SetString(PrefPrefix + name, EditorPrefs.GetString(testWindowPrefix + name));
                }
            }

            if (!EditorPrefs.HasKey(PrefPrefix + "TimeoutMs") && EditorPrefs.HasKey(testWindowPrefix + "TimeoutMs"))
            {
                EditorPrefs.SetInt(PrefPrefix + "TimeoutMs", EditorPrefs.GetInt(testWindowPrefix + "TimeoutMs"));
            }

            foreach (var name in new[] { "ServerUrl", "ApiToken", "TimeoutMs" })
            {
                EditorPrefs.DeleteKey(testWindowPrefix + name);
            }
        }
    }
}
