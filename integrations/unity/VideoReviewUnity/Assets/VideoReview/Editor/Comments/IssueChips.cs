using System;
using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using UnityEngine;
using UnityEngine.UIElements;
using VideoReview.Editor.API;

namespace VideoReview.Editor.Comments
{
    public sealed class IssueChips
    {
        public event Action<string, bool> StatusReported;

        private readonly EditorWindow _window;
        private readonly List<CommentCard> _cards = new List<CommentCard>();
        private readonly Dictionary<string, VideoReviewIssue> _issues = new Dictionary<string, VideoReviewIssue>();
        private int _request;

        public IssueChips(EditorWindow window)
        {
            _window = window;
        }

        public void Add(CommentCard card)
        {
            card.IssueClicked += OpenIssueMenu;
            _cards.Add(card);
        }

        // Also drops the results still loading for the previous cards.
        public void Clear()
        {
            _request++;
            _cards.Clear();
            _issues.Clear();
        }

        public async void Load(string videoId)
        {
            var request = _request;
            var issues = await VideoReviewAPI.GetIssues(videoId);

            if (_window == null || request != _request)
            {
                return;
            }

            foreach (var issue in issues)
            {
                _issues[issue.key] = issue;
                ShowIssue(issue);
            }
        }

        private void ShowIssue(VideoReviewIssue issue)
        {
            foreach (var card in _cards.Where(candidate => candidate.Comment.issueId == issue.key))
            {
                card.SetIssue(issue);
            }
        }

        private async void OpenIssueMenu(CommentCard card)
        {
            var request = _request;
            var menu = new GenericDropdownMenu();

            // As on the web, transitions are offered only for an issue the tracker reported.
            if (_issues.ContainsKey(card.Comment.issueId))
            {
                var (transitions, error) = await VideoReviewAPI.GetIssueTransitions(card.Comment.id);

                if (_window == null || request != _request)
                {
                    return;
                }

                StatusReported?.Invoke(error ?? string.Empty, error != null);

                foreach (var transition in transitions ?? new VideoReviewIssueTransition[0])
                {
                    menu.AddItem(transition.name, false, () => TransitionIssue(card, transition));
                }

                menu.AddSeparator(string.Empty);
            }

            menu.AddItem("Open in Jira", false, () => OpenIssue(card));
            card.DropDownIssueMenu(menu);
        }

        private async void TransitionIssue(CommentCard card, VideoReviewIssueTransition transition)
        {
            var request = _request;
            var (status, error) = await VideoReviewAPI.TransitionIssue(card.Comment.id, transition.id);

            if (_window == null || request != _request)
            {
                return;
            }

            if (error != null)
            {
                StatusReported?.Invoke(error, true);
                return;
            }

            StatusReported?.Invoke(string.Empty, false);

            if (_issues.TryGetValue(card.Comment.issueId, out var issue))
            {
                issue.status = status;
                ShowIssue(issue);
            }
        }

        private async void OpenIssue(CommentCard card)
        {
            var (url, error) = await VideoReviewAPI.GetIssueUrl(card.Comment.id);

            if (_window == null)
            {
                return;
            }

            if (url == null)
            {
                StatusReported?.Invoke(error ?? "No Jira link for " + card.Comment.issueId, true);
                return;
            }

            Application.OpenURL(url);
        }
    }
}
