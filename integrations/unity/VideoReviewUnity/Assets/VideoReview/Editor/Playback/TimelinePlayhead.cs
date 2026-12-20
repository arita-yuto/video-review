using UnityEngine.Playables;
// Defined by VideoReview.Editor.asmdef when a com.unity.timeline with TimelinePlaybackControls is installed.
#if VIDEOREVIEW_TIMELINE
using UnityEditor.Timeline;
#endif

namespace VideoReview.Editor.Playback
{
    public static class TimelinePlayhead
    {
        public static bool TryMovePreview(double seconds)
        {
#if VIDEOREVIEW_TIMELINE
            var window = TimelineEditor.GetWindow();

            if (window == null || TimelineEditor.masterAsset == null)
            {
                return false;
            }

            // Global, since the video covers the root timeline even while a sub-timeline is shown.
            window.playbackControls.SetCurrentTime(seconds, TimelinePlaybackControls.Context.Global);
            TimelineEditor.Refresh(RefreshReason.WindowNeedsRedraw);

            return true;
#else
            return false;
#endif
        }

        // A director has a playable graph only while the Timeline window previews it or it plays.
        public static bool TryGetPreviewTime(out double seconds)
        {
            var director = WindowDirector();

            if (director == null || !director.playableGraph.IsValid())
            {
                seconds = 0;
                return false;
            }

            seconds = director.time;

            return true;
        }

        public static PlayableDirector WindowDirector()
        {
#if VIDEOREVIEW_TIMELINE
            return TimelineEditor.masterDirector;
#else
            return null;
#endif
        }
    }
}
