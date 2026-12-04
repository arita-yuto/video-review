using System;
using System.Collections.Generic;

namespace VideoReview.Editor.Comments
{
    public sealed class ActiveComments
    {
        public event Action<IReadOnlyList<CommentCard>> Changed;

        private double? _activeTime;

        public void FollowPlayhead(IReadOnlyList<CommentCard> cards)
        {
            var activeTime = Playhead.TryGetTime(out var position) ? ActiveTime(cards, position) : null;

            if (activeTime == _activeTime)
            {
                return;
            }

            _activeTime = activeTime;
            var activeCards = new List<CommentCard>();

            foreach (var card in cards)
            {
                var active = activeTime.HasValue && GroupTime(card) == activeTime.Value;
                card.SetActive(active);

                if (active)
                {
                    activeCards.Add(card);
                }
            }

            Changed?.Invoke(activeCards);
        }

        public void Reset()
        {
            _activeTime = null;
        }

        // As the web player: the last comment time at or before the position, else the next one, within 0.3 s.
        private static double? ActiveTime(IReadOnlyList<CommentCard> cards, double position)
        {
            const double ActiveWindowSeconds = 0.3;
            double? before = null;
            double? after = null;

            foreach (var card in cards)
            {
                var time = GroupTime(card);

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
        private static double GroupTime(CommentCard card)
        {
            return Math.Round(card.Comment.time, 2);
        }
    }
}
