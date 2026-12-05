using UnityEditor.Timeline;

namespace VideoReview.Editor.Playback
{
    public static class TimelinePlayhead
    {
        public static bool TryMovePreview(double seconds)
        {
            var window = TimelineEditor.GetWindow();

            if (window == null || TimelineEditor.masterAsset == null)
            {
                return false;
            }

            // Global, since the video covers the root timeline even while a sub-timeline is shown.
            window.playbackControls.SetCurrentTime(seconds, TimelinePlaybackControls.Context.Global);
            TimelineEditor.Refresh(RefreshReason.WindowNeedsRedraw);

            return true;
        }

        // A director has a playable graph only while the Timeline window previews it or it plays.
        public static bool TryGetPreviewTime(out double seconds)
        {
            var director = TimelineEditor.masterDirector;

            if (director == null || !director.playableGraph.IsValid())
            {
                seconds = 0;
                return false;
            }

            seconds = director.time;

            return true;
        }
    }
}
