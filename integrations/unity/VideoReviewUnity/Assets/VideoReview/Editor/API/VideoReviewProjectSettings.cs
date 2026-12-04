using System.IO;
using UnityEditor;
using UnityEngine;

namespace VideoReview.Editor.API
{
    [FilePath("ProjectSettings/VideoReviewSettings.asset", FilePathAttribute.Location.ProjectFolder)]
    internal class VideoReviewProjectSettings : ScriptableSingleton<VideoReviewProjectSettings>
    {
        [SerializeField] private string _serverUrl = string.Empty;

        public string ServerUrl => _serverUrl ?? string.Empty;

        public void SetServerUrl(string serverUrl)
        {
            _serverUrl = serverUrl;

            // An empty URL removes the file so the project has nothing to commit.
            if (serverUrl.Length == 0)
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
