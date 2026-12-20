using System.IO;
using UnityEditor;
using UnityEngine;
using UnityEngine.UIElements;
using VideoReview.Editor.API;
using VideoReview.Editor.Review;

namespace VideoReview.Editor.CommentWindow
{
    public class VideoReviewCommentWindow : EditorWindow
    {
        // Serialized so a domain reload, such as entering Play Mode, keeps the video.
        [SerializeField] private CurrentReview _review = new CurrentReview();

        private Label _status;
        private VideoList _videoList;
        private CommentList _commentList;

        [MenuItem("VideoReview/Open Comment Window")]
        public static void OpenWindow()
        {
            var window = GetWindow<VideoReviewCommentWindow>("VideoReview Comments");
            window.minSize = new Vector2(600f, 400f);
            window.Show();
        }

        public static void OpenVideo(string videoId)
        {
            OpenWindow();
            GetWindow<VideoReviewCommentWindow>()._review.RequestVideo(videoId);
        }

        private void CreateGUI()
        {
            var root = rootVisualElement;
            root.AddToClassList("video-review");

            // Next to this script, so the folder can be moved.
            var scriptPath = AssetDatabase.GetAssetPath(MonoScript.FromScriptableObject(this));
            root.styleSheets.Add(AssetDatabase.LoadAssetAtPath<StyleSheet>(Path.ChangeExtension(scriptPath, ".uss")));

            var header = new VisualElement();
            header.AddToClassList("review-header");

            _status = new Label();
            _status.AddToClassList("review-header__status");
            header.Add(_status);

            var showOnScreen = new Toggle { text = "Show on screen", value = _review.ShowOnScreen };
            showOnScreen.RegisterValueChangedCallback(change => _review.ShowOnScreen = change.newValue);
            header.Add(showOnScreen);

            header.Add(new Button(_review.LoadVideos) { text = "Reload" });
            header.Add(new Button(VideoReviewSettings.OpenSettings) { text = "Settings" });

            _videoList = new VideoList();
            _videoList.VideoSelected += _review.SelectVideo;

            _commentList = new CommentList();
            _commentList.StatusReported += ShowStatus;

            var columns = new TwoPaneSplitView(0, 240f, TwoPaneSplitViewOrientation.Horizontal);
            columns.Add(_videoList);
            columns.Add(_commentList);

            root.Add(header);
            root.Add(columns);

            _review.AddListener(_videoList);
            _review.AddListener(_commentList);
            _review.Start();
        }

        private void OnEnable()
        {
            _review.StatusReported += ShowStatus;
        }

        private void OnDisable()
        {
            _review.Stop();
            _review.StatusReported -= ShowStatus;

            if (_commentList != null)
            {
                _review.RemoveListener(_videoList);
                _review.RemoveListener(_commentList);
                _commentList.Release();
            }
        }

        private void ShowStatus(string text, bool isError)
        {
            _status.text = text;
            _status.EnableInClassList("review-header__status--error", isError);
        }
    }
}
