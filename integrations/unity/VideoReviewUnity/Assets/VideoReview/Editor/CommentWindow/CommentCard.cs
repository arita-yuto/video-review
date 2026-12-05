using System;
using UnityEngine;
using UnityEngine.UIElements;
using VideoReview.Editor.API;

namespace VideoReview.Editor.CommentWindow
{
    public sealed class CommentCard : VisualElement
    {
        public VideoReviewComment Comment { get; }

        public event Action<CommentCard> IssueClicked;

        private readonly VisualElement _avatar = new VisualElement();
        private readonly VisualElement _issueChip = new VisualElement();
        private readonly Label _issueStatus = new Label();

        public CommentCard(VideoReviewComment comment, int latestRevision)
        {
            Comment = comment;

            AddToClassList("timeline-card");
            AddToClassList("revision-age-" + Mathf.Clamp(latestRevision - comment.videoRevNum, 0, 3));

            _avatar.AddToClassList("avatar");

            var header = new VisualElement();
            header.AddToClassList("timeline-card__header");
            header.Add(_avatar);
            header.Add(CreateAuthor(comment));
            Add(header);
            Add(CreateContent(comment));
            Add(CreateFooter(comment));
        }

        public void SetSelected(bool selected)
        {
            EnableInClassList("timeline-card--selected", selected);
        }

        public void SetActive(bool active)
        {
            EnableInClassList("timeline-card--active", active);
        }

        public void SetAvatar(Texture2D texture)
        {
            _avatar.style.backgroundImage = texture;
        }

        public void SetIssue(VideoReviewIssue issue)
        {
            var categories = new[] { "new", "indeterminate", "done" };

            _issueStatus.text = issue.status.name;
            _issueStatus.style.display = DisplayStyle.Flex;
            _issueChip.tooltip = string.IsNullOrEmpty(issue.summary) ? issue.status.name : $"{issue.status.name}: {issue.summary}";

            foreach (var category in categories)
            {
                _issueStatus.EnableInClassList("issue-chip__status--" + category, category == issue.status.category);
            }
        }

        public void DropDownIssueMenu(GenericDropdownMenu menu)
        {
            menu.DropDown(_issueChip.worldBound, _issueChip, DropdownMenuSizeMode.Auto);
        }

        private static VisualElement CreateAuthor(VideoReviewComment comment)
        {
            var author = new VisualElement();
            author.AddToClassList("comment-author");

            var name = new Label(comment.userName) { enableRichText = false };
            name.AddToClassList("comment-author__name");
            author.Add(name);

            var createdAt = comment.CreatedAt;
            var date = createdAt.HasValue ? createdAt.Value.ToLocalTime().ToString("g") : string.Empty;
            var dateRevision = new Label($"{date} : Rev.{comment.videoRevNum}");
            dateRevision.AddToClassList("comment-date-revision");
            author.Add(dateRevision);

            return author;
        }

        private static VisualElement CreateContent(VideoReviewComment comment)
        {
            var content = new VisualElement();
            content.AddToClassList("timeline-card__content");

            var badge = new Label(FormatTime(comment.time));
            badge.AddToClassList("time-badge");
            content.Add(badge);

            var text = new Label(comment.comment) { enableRichText = false };
            text.AddToClassList("comment-text");
            content.Add(text);

            return content;
        }

        private VisualElement CreateFooter(VideoReviewComment comment)
        {
            var footer = new VisualElement();
            footer.AddToClassList("timeline-card__footer");

            if (!string.IsNullOrEmpty(comment.issueId))
            {
                footer.Add(CreateIssueChip(comment));
            }

            var openChip = new Label("Open in VideoReview");
            openChip.AddToClassList("open-chip");
            // Stopped here so the card's click does not seek as well.
            openChip.RegisterCallback<ClickEvent>(click =>
            {
                click.StopPropagation();
                Application.OpenURL(VideoReviewAPI.CommentUrl(Comment));
            });
            footer.Add(openChip);

            return footer;
        }

        private VisualElement CreateIssueChip(VideoReviewComment comment)
        {
            _issueChip.AddToClassList("issue-chip");

            // Shown once the tracker's status arrives.
            _issueStatus.style.display = DisplayStyle.None;
            _issueStatus.AddToClassList("issue-chip__status");
            _issueChip.Add(_issueStatus);

            var key = new Label(comment.issueId);
            key.AddToClassList("issue-chip__key");
            _issueChip.Add(key);

            // Stopped here so the card's click does not seek as well.
            _issueChip.RegisterCallback<ClickEvent>(click =>
            {
                click.StopPropagation();
                IssueClicked?.Invoke(this);
            });

            return _issueChip;
        }

        private static string FormatTime(float totalSeconds)
        {
            var minutes = (int)Math.Floor(totalSeconds / 60f);
            var seconds = (int)Math.Floor(totalSeconds % 60f);

            return $"{minutes:00}:{seconds:00}";
        }
    }
}
