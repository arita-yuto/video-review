using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine.UIElements;
using VideoReview.Editor.API;
using VideoReview.Editor.Playback;
using VideoReview.Editor.Review;

namespace VideoReview.Editor.CommentWindow
{
    public sealed class CommentList : ScrollView, IReviewListener
    {
        public event Action<string, bool> StatusReported;

        private readonly List<CommentCard> _cards = new List<CommentCard>();
        private readonly IssueChips _issueChips = new IssueChips();
        private readonly AvatarCache _avatars = new AvatarCache();
        private CommentCard _selectedCard;
        private bool _reloadAvatars;

        public CommentList()
        {
            AddToClassList("comment-list");
            _issueChips.StatusReported += ReportStatus;
        }

        // Released with the cards they are on, so cards left on screen keep theirs when the load selects no video.
        public void OnVideosLoaded(VideoReviewVideo[] videos)
        {
            _reloadAvatars = true;
        }

        public void OnVideoChanged(VideoReviewVideo video, IReadOnlyList<VideoReviewComment> comments)
        {
            if (_reloadAvatars)
            {
                _reloadAvatars = false;
                _avatars.Release();
            }

            _selectedCard = null;
            _cards.Clear();
            _issueChips.Clear();
            Clear();

            var revisions = video.revisions ?? new VideoReviewVideoRevision[0];
            var latestRevision = revisions.Select(revision => revision.revision).DefaultIfEmpty(0).Max();

            foreach (var comment in comments)
            {
                var card = new CommentCard(comment, latestRevision);
                card.RegisterCallback<ClickEvent>(_ => SelectCard(card));
                Add(card);
                _cards.Add(card);
                _issueChips.Add(card);
                _avatars.Show(card);
            }

            _issueChips.Load(video.id);
        }

        public void OnActiveCommentsChanged(IReadOnlyList<VideoReviewComment> activeComments)
        {
            foreach (var card in _cards)
            {
                card.SetActive(activeComments.Contains(card.Comment));
            }

            if (activeComments.Count == 0)
            {
                return;
            }

            ScrollTo(_cards.First(card => card.Comment == activeComments[0]));
        }

        public void Release()
        {
            _issueChips.Release();
            _avatars.Release();
        }

        private void SelectCard(CommentCard card)
        {
            _selectedCard?.SetSelected(false);
            _selectedCard = card;
            card.SetSelected(true);

            var moved = Playhead.TryMove(card.Comment.time);
            ReportStatus(moved ? string.Empty : "No Timeline or cutscene", false);
        }

        private void ReportStatus(string text, bool isError)
        {
            StatusReported?.Invoke(text, isError);
        }
    }
}
