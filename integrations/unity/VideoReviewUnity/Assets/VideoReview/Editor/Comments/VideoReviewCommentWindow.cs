using System.Collections.Generic;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using UnityEditor;
using UnityEngine;
using UnityEngine.UIElements;
using VideoReview.Editor.API;

namespace VideoReview.Editor.Comments
{
    public class VideoReviewCommentWindow : EditorWindow
    {
        private const string ShowOnScreenPref = "VideoReview.Comments.ShowOnScreen";

        private readonly List<CommentCard> _cards = new List<CommentCard>();
        private readonly ActiveComments _activeComments = new ActiveComments();
        private readonly AvatarCache _avatars = new AvatarCache();

        // Serialized so a domain reload, such as entering Play Mode, keeps the video and does not count as a scene change.
        [SerializeField] private string _selectedVideoId;
        [SerializeField] private LinkedVideo _linkedVideo = new LinkedVideo();

        private IssueChips _issueChips;
        private StyleSheet _styleSheet;
        private Label _status;
        private VideoList _videoList;
        private ScrollView _comments;
        private CommentCard _selectedCard;
        private VideoReviewVideo[] _videos;
        private bool _loadingVideos;
        private int _videosRequest;
        private int _commentsRequest;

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
            GetWindow<VideoReviewCommentWindow>()._linkedVideo.Request(videoId);
        }

        private void CreateGUI()
        {
            var root = rootVisualElement;
            root.AddToClassList("video-review");

            // Next to this script, so the folder can be moved.
            var scriptPath = AssetDatabase.GetAssetPath(MonoScript.FromScriptableObject(this));
            _styleSheet = AssetDatabase.LoadAssetAtPath<StyleSheet>(Path.ChangeExtension(scriptPath, ".uss"));
            root.styleSheets.Add(_styleSheet);

            var header = new VisualElement();
            header.AddToClassList("review-header");

            _status = new Label();
            _status.AddToClassList("review-header__status");
            header.Add(_status);

            var showOnScreen = new Toggle { text = "Show on screen", value = EditorPrefs.GetBool(ShowOnScreenPref, true) };
            showOnScreen.RegisterValueChangedCallback(change =>
            {
                EditorPrefs.SetBool(ShowOnScreenPref, change.newValue);

                if (!change.newValue)
                {
                    GameViewToast.Hide();
                }
            });
            header.Add(showOnScreen);

            header.Add(new Button(LoadVideos) { text = "Reload" });
            header.Add(new Button(VideoReviewSettings.OpenPreferences) { text = "Settings" });

            _videoList = new VideoList();
            _videoList.VideoSelected += ShowVideo;

            _comments = new ScrollView();
            _comments.AddToClassList("comment-list");

            var columns = new TwoPaneSplitView(0, 240f, TwoPaneSplitViewOrientation.Horizontal);
            columns.Add(_videoList);
            columns.Add(_comments);

            root.Add(header);
            root.Add(columns);

            LoadVideos();
        }

        private void OnEnable()
        {
            _issueChips = new IssueChips(this);
            _issueChips.StatusReported += ShowStatus;
            _activeComments.Changed += ShowActiveComments;
            EditorApplication.update += FollowEditor;
        }

        private void OnDisable()
        {
            EditorApplication.update -= FollowEditor;
            _activeComments.Changed -= ShowActiveComments;
            _issueChips.StatusReported -= ShowStatus;
            _avatars.Release();
        }

        private async void LoadVideos()
        {
            var request = ++_videosRequest;
            _loadingVideos = true;
            ShowStatus("Loading...", false);

            // Off the main thread: the CLI call blocks until the process exits.
            var response = await Task.Run(() => VideoReviewAPI.GetVideos(includeRevisions: true));

            if (this == null || request != _videosRequest)
            {
                return;
            }

            _loadingVideos = false;

            if (!response.success)
            {
                // Otherwise the next update reloads again for the request.
                _linkedVideo.CancelRequest();
                ShowStatus(ErrorText(response), true);
                return;
            }

            ShowStatus(string.Empty, false);
            _videos = response.data;
            _videoList.SetVideos(_videos);

            var video = _linkedVideo.Take(_videos) ?? _videos.FirstOrDefault(candidate => candidate.id == _selectedVideoId);

            if (video != null)
            {
                _avatars.Release();
                SelectVideo(video);
            }
        }

        private void SelectVideo(VideoReviewVideo video)
        {
            _videoList.Select(video);
            ShowVideo(video);
        }

        private void ShowVideo(VideoReviewVideo video)
        {
            _selectedVideoId = video.id;
            LoadComments(video);
        }

        private void FollowEditor()
        {
            FollowLinkedVideo();
            _activeComments.FollowPlayhead(_cards);
        }

        private void FollowLinkedVideo()
        {
            if (_videos == null || _loadingVideos)
            {
                return;
            }

            // The video may have been uploaded after the last load; the load takes the request either way.
            if (_linkedVideo.IsRequestMissing(_videos))
            {
                LoadVideos();
                return;
            }

            var video = _linkedVideo.Take(_videos);

            if (video != null && video.id != _selectedVideoId)
            {
                SelectVideo(video);
            }
        }

        private void ShowActiveComments(IReadOnlyList<CommentCard> activeCards)
        {
            if (activeCards.Count == 0)
            {
                return;
            }

            _comments.ScrollTo(activeCards[0]);

            if (!EditorPrefs.GetBool(ShowOnScreenPref, true))
            {
                return;
            }

            var lines = activeCards.Select(card => $"{card.Comment.userName}: {card.Comment.comment}");
            GameViewToast.Show(string.Join("\n", lines), _styleSheet);
        }

        private async void LoadComments(VideoReviewVideo video)
        {
            var request = ++_commentsRequest;
            _selectedCard = null;
            _cards.Clear();
            _issueChips.Clear();
            _comments.Clear();
            ShowStatus("Loading...", false);

            var response = await Task.Run(() => VideoReviewAPI.GetComments(video.id));

            // A later selection owns the list.
            if (this == null || request != _commentsRequest)
            {
                return;
            }

            if (!response.success)
            {
                ShowStatus(ErrorText(response), true);
                return;
            }

            ShowStatus(string.Empty, false);

            var revisions = video.revisions ?? new VideoReviewVideoRevision[0];
            var latestRevision = revisions.Select(revision => revision.revision).DefaultIfEmpty(0).Max();

            foreach (var comment in response.data.Where(comment => !comment.deleted).OrderBy(comment => comment.time))
            {
                var card = new CommentCard(comment, latestRevision);
                card.RegisterCallback<ClickEvent>(_ => SelectCard(card));
                _comments.Add(card);
                _cards.Add(card);
                _issueChips.Add(card);
                _avatars.Show(card);
            }

            // The next update marks the new cards.
            _activeComments.Reset();

            _issueChips.Load(video.id);
        }

        private void SelectCard(CommentCard card)
        {
            _selectedCard?.SetSelected(false);
            _selectedCard = card;
            card.SetSelected(true);

            var moved = Playhead.TryMove(card.Comment.time);
            ShowStatus(moved ? string.Empty : "No Timeline or cutscene", false);
        }

        private void ShowStatus(string text, bool isError)
        {
            _status.text = text;
            _status.EnableInClassList("review-header__status--error", isError);
        }

        private static string ErrorText<T>(VideoReviewResponse<T> response)
        {
            if (!string.IsNullOrWhiteSpace(response.parseError))
            {
                return response.parseError;
            }

            var standardError = response.command?.stdErr?.Trim();

            if (!string.IsNullOrEmpty(standardError))
            {
                return standardError.Split('\n')[0].Trim();
            }

            return $"CLI failed (exit code {response.command?.exitCode})";
        }
    }
}
