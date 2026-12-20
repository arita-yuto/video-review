using System;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.Playables;
using Object = UnityEngine.Object;

namespace VideoReview.Editor.Playback
{
    // Reading the time and moving it go through ActiveSource, so a card click moves the playback the review follows.
    public static class Playhead
    {
        private static MonoBehaviour _playingCutscene;
        private static double _nextCutsceneSearchTime;
        private static PlayableDirector _playingDirector;
        private static double _nextDirectorSearchTime;

        public static bool TryGetTime(out double seconds)
        {
            switch (ActiveSource())
            {
                case IVideoReviewCutscene cutscene:
                    seconds = cutscene.PlaybackTime;
                    return true;

                case PlayableDirector director:
                    seconds = director.time;
                    return true;

                default:
                    return TimelinePlayhead.TryGetPreviewTime(out seconds);
            }
        }

        public static bool TryMove(double seconds)
        {
            switch (ActiveSource())
            {
                case IVideoReviewCutscene cutscene:
                    cutscene.Seek(seconds);
                    return true;

                case PlayableDirector director:
                    director.time = seconds;
                    // Shows the frame at once, also while the editor is paused.
                    director.Evaluate();
                    return true;

                default:
                    return TimelinePlayhead.TryMovePreview(seconds);
            }
        }

        // An enabled component in the loaded scenes, kept until it stops playing.
        public static IVideoReviewCutscene PlayingCutscene()
        {
            if (!EditorApplication.isPlaying)
            {
                return null;
            }

            if (!IsPlayingCutscene(_playingCutscene))
            {
                _playingCutscene = FindPlaying<MonoBehaviour>(IsPlayingCutscene, ref _nextCutsceneSearchTime);
            }

            return _playingCutscene as IVideoReviewCutscene;
        }

        // A director in the loaded scenes, kept until it stops playing; the Timeline window's director is tried first.
        private static PlayableDirector PlayingDirector()
        {
            if (!EditorApplication.isPlaying)
            {
                return null;
            }

            if (!IsPlayingDirector(_playingDirector))
            {
                var windowDirector = TimelinePlayhead.WindowDirector();

                _playingDirector = IsPlayingDirector(windowDirector)
                    ? windowDirector
                    : FindPlaying<PlayableDirector>(IsPlayingDirector, ref _nextDirectorSearchTime);
            }

            return _playingDirector;
        }

        // A playing cutscene, else a playing director in Play Mode, else null for the Timeline window's preview.
        private static object ActiveSource()
        {
            var cutscene = PlayingCutscene();

            if (cutscene != null)
            {
                return cutscene;
            }

            return PlayingDirector();
        }

        private static T FindPlaying<T>(Func<T, bool> isPlaying, ref double nextSearchTime) where T : Object
        {
            const double SearchIntervalSeconds = 0.5;

            // Searching the scenes on every editor update is costly, so a search that finds nothing waits a while.
            if (EditorApplication.timeSinceStartup < nextSearchTime)
            {
                return null;
            }

            var found = Object.FindObjectsByType<T>(FindObjectsSortMode.None).FirstOrDefault(isPlaying);

            if (found == null)
            {
                nextSearchTime = EditorApplication.timeSinceStartup + SearchIntervalSeconds;
            }

            return found;
        }

        private static bool IsPlayingCutscene(MonoBehaviour behaviour)
        {
            return behaviour != null && behaviour.isActiveAndEnabled && behaviour is IVideoReviewCutscene cutscene && cutscene.IsPlaying;
        }

        private static bool IsPlayingDirector(PlayableDirector director)
        {
            return director != null && director.state == PlayState.Playing;
        }
    }
}
