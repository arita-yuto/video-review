using System;
using System.Collections.Generic;
using VideoReview.Editor.API;
using VideoReview.Editor.Playback;

namespace VideoReview.Editor.Review
{
    public sealed class ActiveComments
    {
        public event Action<IReadOnlyList<VideoReviewComment>> Changed;

        private double? _activeTime;

        public void FollowPlayhead(IReadOnlyList<VideoReviewComment> comments)
        {
            var activeTime = Playhead.TryGetTime(out var position) ? ActiveTime(comments, position) : null;

            if (activeTime == _activeTime)
            {
                return;
            }

            _activeTime = activeTime;
            var activeComments = new List<VideoReviewComment>();

            foreach (var comment in comments)
            {
                if (activeTime.HasValue && GroupTime(comment) == activeTime.Value)
                {
                    activeComments.Add(comment);
                }
            }

            Changed?.Invoke(activeComments);
        }

        public void Reset()
        {
            _activeTime = null;
        }

        // As the web player: the last comment time at or before the position, else the next one, within 0.3 s.
        private static double? ActiveTime(IReadOnlyList<VideoReviewComment> comments, double position)
        {
            const double ActiveWindowSeconds = 0.3;
            double? before = null;
            double? after = null;

            foreach (var comment in comments)
            {
                var time = GroupTime(comment);

                if (time <= position)
                {
                    before = time;
                }
                else
                {
                    after = time;
                    break;
                }
            }

            if (before.HasValue && position - before.Value <= ActiveWindowSeconds)
            {
                return before;
            }

            if (after.HasValue && after.Value - position <= ActiveWindowSeconds)
            {
                return after;
            }

            return null;
        }

        // Comments at the same hundredth of a second are active together, as on the web.
        private static double GroupTime(VideoReviewComment comment)
        {
            return Math.Round(comment.time, 2);
        }
    }
}
