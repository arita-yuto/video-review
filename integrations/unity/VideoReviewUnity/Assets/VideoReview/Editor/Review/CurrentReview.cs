using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;
using VideoReview.Editor.API;

namespace VideoReview.Editor.Review
{
    // The video the editor is on, its comments and the active ones, followed and told to the listeners between Start and Stop.
    [Serializable]
    public sealed class CurrentReview
    {
        public event Action<string, bool> StatusReported;

        // Serialized so a domain reload, such as entering Play Mode, keeps the video and does not count as a scene change.
        [SerializeField] private string _selectedVideoId;
        [SerializeField] private LinkedVideo _linkedVideo = new LinkedVideo();

        private readonly List<IReviewListener> _listeners = new List<IReviewListener>();
        private readonly CommentToast _commentToast = new CommentToast();
        private VideoReviewRequests _videosRequests;
        private VideoReviewRequests _commentsRequests;
        private ActiveComments _activeComments;
        private VideoReviewVideo[] _videos;
        private IReadOnlyList<VideoReviewComment> _comments;
        private bool _loadingVideos;

        // Whether the active comments are also drawn over the Game view.
        public bool ShowOnScreen
        {
            get => _commentToast.ShowOnScreen;
            set => _commentToast.ShowOnScreen = value;
        }

        public void AddListener(IReviewListener listener)
        {
            _listeners.Add(listener);
        }

        public void RemoveListener(IReviewListener listener)
        {
            _listeners.Remove(listener);
        }

        public void Start()
        {
            _videosRequests = new VideoReviewRequests();
            _commentsRequests = new VideoReviewRequests();
            _activeComments = new ActiveComments();
            _comments = Array.Empty<VideoReviewComment>();
            _activeComments.Changed += NotifyActiveComments;
            _listeners.Add(_commentToast);
            EditorApplication.update += Follow;

            LoadVideos();
        }

        public void Stop()
        {
            EditorApplication.update -= Follow;
            _listeners.Remove(_commentToast);
            _videosRequests?.Cancel();
            _commentsRequests?.Cancel();
        }

        public void RequestVideo(string videoId)
        {
            _linkedVideo.Request(videoId);
        }

        public void LoadVideos()
        {
            _loadingVideos = true;
            ReportStatus("Loading...", false);

            _videosRequests.Cancel();
            _videosRequests.Send(() => VideoReviewAPI.GetVideos(includeRevisions: true), TakeVideos, error =>
            {
                _loadingVideos = false;

                // Otherwise the next update reloads again for the request.
                _linkedVideo.CancelRequest();
                ReportStatus(error, true);
            });
        }

        public void SelectVideo(VideoReviewVideo video)
        {
            _selectedVideoId = video.id;
            _comments = Array.Empty<VideoReviewComment>();
            NotifyVideoChanged(video);
            ReportStatus("Loading...", false);

            _commentsRequests.Cancel();
            _commentsRequests.Send(() => VideoReviewAPI.GetComments(video.id), comments =>
            {
                ReportStatus(string.Empty, false);
                _comments = comments.Where(comment => !comment.deleted).OrderBy(comment => comment.time).ToArray();
                NotifyVideoChanged(video);

                // The next update notifies the active comments of the loaded ones.
                _activeComments.Reset();
            }, error => ReportStatus(error, true));
        }

        private void TakeVideos(VideoReviewVideo[] videos)
        {
            _loadingVideos = false;
            ReportStatus(string.Empty, false);
            _videos = videos;

            var video = _linkedVideo.Take(_videos) ?? _videos.FirstOrDefault(candidate => candidate.id == _selectedVideoId);

            NotifyVideosLoaded();

            if (video != null)
            {
                SelectVideo(video);
            }
        }

        private void Follow()
        {
            FollowLinkedVideo();
            _activeComments.FollowPlayhead(_comments);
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

        private void NotifyVideosLoaded()
        {
            foreach (var listener in _listeners)
            {
                listener.OnVideosLoaded(_videos);
            }
        }

        private void NotifyVideoChanged(VideoReviewVideo video)
        {
            foreach (var listener in _listeners)
            {
                listener.OnVideoChanged(video, _comments);
            }
        }

        private void NotifyActiveComments(IReadOnlyList<VideoReviewComment> activeComments)
        {
            foreach (var listener in _listeners)
            {
                listener.OnActiveCommentsChanged(activeComments);
            }
        }

        private void ReportStatus(string text, bool isError)
        {
            StatusReported?.Invoke(text, isError);
        }
    }
}
