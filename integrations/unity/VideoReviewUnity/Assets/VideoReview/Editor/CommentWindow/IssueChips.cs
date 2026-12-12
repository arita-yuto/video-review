using System;
using System.Collections.Generic;
using System.Linq;
using UnityEngine;
using UnityEngine.UIElements;
using VideoReview.Editor.API;

namespace VideoReview.Editor.CommentWindow
{
    public sealed class IssueChips
    {
        public event Action<string, bool> StatusReported;

        private readonly List<CommentCard> _cards = new List<CommentCard>();
        private readonly Dictionary<string, VideoReviewIssue> _issues = new Dictionary<string, VideoReviewIssue>();
        private readonly VideoReviewRequests _requests = new VideoReviewRequests();
        // Apart from _requests, so a Jira link still opens after the cards change.
        private readonly VideoReviewRequests _linkRequests = new VideoReviewRequests();

        public void Add(CommentCard card)
        {
            card.IssueClicked += OpenIssueMenu;
            _cards.Add(card);
        }

        // Also drops the results still loading for the previous cards.
        public void Clear()
        {
            _requests.Cancel();
            _cards.Clear();
            _issues.Clear();
        }

        public void Release()
        {
            _requests.Cancel();
            _linkRequests.Cancel();
        }

        public void Load(string videoId)
        {
            if (_cards.Count == 0)
            {
                return;
            }

            _requests.Send(() => VideoReviewAPI.GetIssues(videoId), issues =>
            {
                foreach (var issue in issues)
                {
                    _issues[issue.key] = issue;
                    ShowIssue(issue);
                }
            });
        }

        private void ShowIssue(VideoReviewIssue issue)
        {
            foreach (var card in _cards.Where(candidate => candidate.Comment.issueId == issue.key))
            {
                card.SetIssue(issue);
            }
        }

        private void OpenIssueMenu(CommentCard card)
        {
            // As on the web, transitions are offered only for an issue the tracker reported.
            if (!_issues.ContainsKey(card.Comment.issueId))
            {
                DropDownIssueMenu(card, null);
                return;
            }

            _requests.Send(() => VideoReviewAPI.GetIssueTransitions(card.Comment.id), transitions =>
            {
                StatusReported?.Invoke(string.Empty, false);
                DropDownIssueMenu(card, transitions);
            }, error =>
            {
                StatusReported?.Invoke(error, true);
                DropDownIssueMenu(card, Array.Empty<VideoReviewIssueTransition>());
            });
        }

        // Null transitions leave out the transitions' section.
        private void DropDownIssueMenu(CommentCard card, VideoReviewIssueTransition[] transitions)
        {
            var menu = new GenericDropdownMenu();

            if (transitions != null)
            {
                foreach (var transition in transitions)
                {
                    menu.AddItem(transition.name, false, () => TransitionIssue(card, transition));
                }

                menu.AddSeparator(string.Empty);
            }

            menu.AddItem("Open in Jira", false, () => OpenIssue(card));
            card.DropDownIssueMenu(menu);
        }

        private void TransitionIssue(CommentCard card, VideoReviewIssueTransition transition)
        {
            _requests.Send(() => VideoReviewAPI.TransitionIssue(card.Comment.id, transition.id), status =>
            {
                StatusReported?.Invoke(string.Empty, false);

                if (_issues.TryGetValue(card.Comment.issueId, out var issue))
                {
                    issue.status = status;
                    ShowIssue(issue);
                }
            }, error => StatusReported?.Invoke(error, true));
        }

        private void OpenIssue(CommentCard card)
        {
            _linkRequests.Send(() => VideoReviewAPI.GetIssueUrl(card.Comment.id), url =>
            {
                if (url == null)
                {
                    StatusReported?.Invoke("No Jira link for " + card.Comment.issueId, true);
                    return;
                }

                Application.OpenURL(url);
            }, error => StatusReported?.Invoke(error, true));
        }
    }
}
