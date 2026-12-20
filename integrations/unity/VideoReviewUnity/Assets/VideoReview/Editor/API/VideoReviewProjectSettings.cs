using System.IO;
using UnityEditor;
using UnityEngine;

namespace VideoReview.Editor.API
{
    [FilePath("ProjectSettings/VideoReviewSettings.asset", FilePathAttribute.Location.ProjectFolder)]
    internal class VideoReviewProjectSettings : ScriptableSingleton<VideoReviewProjectSettings>
    {
        [SerializeField] private string _serverUrl = string.Empty;
        [SerializeField] private string _apiToken = string.Empty;

        // 0 means the default timeout.
        [SerializeField] private int _timeoutMs;

        public string ServerUrl => _serverUrl ?? string.Empty;
        public string ApiToken => _apiToken ?? string.Empty;
        public int TimeoutMs => _timeoutMs;

        public void SetServerUrl(string serverUrl)
        {
            _serverUrl = serverUrl;
            SaveOrDelete();
        }

        public void SetApiToken(string apiToken)
        {
            _apiToken = apiToken;
            SaveOrDelete();
        }

        public void SetTimeoutMs(int timeoutMs)
        {
            _timeoutMs = timeoutMs;
            SaveOrDelete();
        }

        private void SaveOrDelete()
        {
            // With every value unset the file is removed, so the project has nothing to commit.
            if (ServerUrl.Length == 0 && ApiToken.Length == 0 && _timeoutMs == 0)
            {
                File.Delete(GetFilePath());
            }
            else
            {
                Save(true);
            }
        }
    }
}
