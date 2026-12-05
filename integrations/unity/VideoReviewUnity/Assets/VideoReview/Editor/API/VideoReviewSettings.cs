using UnityEditor;
using UnityEngine;

namespace VideoReview.Editor.API
{
    [InitializeOnLoad]
    public static class VideoReviewSettings
    {
        private const string ProjectSettingsPath = "Project/VideoReview";

        // What VideoReviewAPI starts with: the environment variables, or empty.
        private static readonly string _environmentServerUrl = VideoReviewAPI.ServerUrl.Trim();
        private static readonly string _environmentApiToken = VideoReviewAPI.ApiToken.Trim();
        private static readonly int _defaultTimeoutMs = VideoReviewAPI.TimeoutMs;

        private static SettingsProvider _provider;
        private static string _connectionStatus = string.Empty;
        private static bool _connectionFailed;
        private static int _checkRequest;

        static VideoReviewSettings()
        {
            Apply();
        }

        public static void OpenSettings()
        {
            SettingsService.OpenProjectSettings(ProjectSettingsPath);
        }

        [SettingsProvider]
        public static SettingsProvider CreateProjectProvider()
        {
            _provider = new SettingsProvider(ProjectSettingsPath, SettingsScope.Project)
            {
                label = "VideoReview",
                activateHandler = (_, _) => CheckConnection(),
                guiHandler = _ => DrawProjectSettings(),
            };

            return _provider;
        }

        private static void DrawProjectSettings()
        {
            var projectSettings = VideoReviewProjectSettings.instance;

            EditorGUI.BeginChangeCheck();

            string serverUrl;

            using (new EditorGUI.DisabledScope(_environmentServerUrl.Length > 0))
            {
                var shownServerUrl = _environmentServerUrl.Length > 0 ? VideoReviewAPI.ServerUrl : projectSettings.ServerUrl;
                // Saved once on Enter or focus loss, since the file is committed.
                serverUrl = EditorGUILayout.DelayedTextField("Server URL", shownServerUrl);

                if (_environmentServerUrl.Length > 0)
                {
                    EditorGUILayout.LabelField(" ", "From VIDEO_REVIEW_SERVER_URL", EditorStyles.miniLabel);
                }
            }

            string apiToken;

            using (new EditorGUI.DisabledScope(_environmentApiToken.Length > 0))
            {
                var shownApiToken = _environmentApiToken.Length > 0 ? VideoReviewAPI.ApiToken : projectSettings.ApiToken;
                apiToken = EditorGUILayout.PasswordField("API Token", shownApiToken);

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
            var projectSettings = VideoReviewProjectSettings.instance;

            // A field set by an environment variable is not saved, so unsetting the variable returns to the saved value.
            if (_environmentServerUrl.Length == 0 && serverUrl.Trim() != projectSettings.ServerUrl)
            {
                projectSettings.SetServerUrl(serverUrl.Trim());
            }

            if (_environmentApiToken.Length == 0 && apiToken.Trim() != projectSettings.ApiToken)
            {
                projectSettings.SetApiToken(apiToken.Trim());
            }

            var editedTimeoutMs = Mathf.Max(1000, timeoutMs);

            if (editedTimeoutMs != VideoReviewAPI.TimeoutMs)
            {
                projectSettings.SetTimeoutMs(editedTimeoutMs == _defaultTimeoutMs ? 0 : editedTimeoutMs);
            }

            Apply();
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

        // VideoReviewAPI keeps plain statics because the project settings cannot be loaded off the main thread.
        private static void Apply()
        {
            var projectSettings = VideoReviewProjectSettings.instance;

            // An environment variable wins over the project setting.
            VideoReviewAPI.ServerUrl = _environmentServerUrl.Length > 0 ? _environmentServerUrl : projectSettings.ServerUrl;
            VideoReviewAPI.ApiToken = _environmentApiToken.Length > 0 ? _environmentApiToken : projectSettings.ApiToken;
            VideoReviewAPI.TimeoutMs = projectSettings.TimeoutMs > 0 ? projectSettings.TimeoutMs : _defaultTimeoutMs;
        }
    }
}
