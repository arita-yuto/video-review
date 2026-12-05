using System;
using System.Linq;
using UnityEngine;
using UnityEngine.SceneManagement;
using VideoReview.Editor.API;
using VideoReview.Editor.Playback;

namespace VideoReview.Editor.Review
{
    [Serializable]
    public sealed class LinkedVideo
    {
        [SerializeField] private string _activeScenePath;

        private string _requestedVideoId;
        private IVideoReviewCutscene _linkedCutscene;
        private string _cutsceneScenePath;

        public void Request(string videoId)
        {
            _requestedVideoId = videoId;
        }

        public void CancelRequest()
        {
            _requestedVideoId = null;
        }

        public bool IsRequestMissing(VideoReviewVideo[] videos)
        {
            return !string.IsNullOrEmpty(_requestedVideoId) && videos.All(candidate => candidate.id != _requestedVideoId);
        }

        // The request is taken after the scene so it wins over the scene change that came with it.
        public VideoReviewVideo Take(VideoReviewVideo[] videos)
        {
            var sceneVideo = TakeSceneVideo(videos);
            var requestedVideo = TakeRequestedVideo(videos);

            return requestedVideo ?? sceneVideo;
        }

        private VideoReviewVideo TakeRequestedVideo(VideoReviewVideo[] videos)
        {
            if (string.IsNullOrEmpty(_requestedVideoId))
            {
                return null;
            }

            var video = videos.FirstOrDefault(candidate => candidate.id == _requestedVideoId);
            _requestedVideoId = null;

            return video;
        }

        // The active scene and the playing cutscene's ScenePath each pick the video only when they change, so the later one wins.
        private VideoReviewVideo TakeSceneVideo(VideoReviewVideo[] videos)
        {
            string linkPath = null;
            var activeScenePath = SceneManager.GetActiveScene().path;

            if (activeScenePath != _activeScenePath)
            {
                _activeScenePath = activeScenePath;
                linkPath = activeScenePath;
            }

            var cutscene = Playhead.PlayingCutscene();
            var cutsceneScenePath = cutscene?.ScenePath;

            // Another cutscene starting counts as a change even with the same ScenePath.
            if (cutscene != _linkedCutscene || cutsceneScenePath != _cutsceneScenePath)
            {
                _linkedCutscene = cutscene;
                _cutsceneScenePath = cutsceneScenePath;

                if (!string.IsNullOrEmpty(cutsceneScenePath))
                {
                    linkPath = cutsceneScenePath;
                }
            }

            if (string.IsNullOrEmpty(linkPath))
            {
                return null;
            }

            return videos
                .Where(video => video.scenePath == linkPath)
                .OrderByDescending(video => video.LatestUpdatedAt)
                .FirstOrDefault();
        }
    }
}
