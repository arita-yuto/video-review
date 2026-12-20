using System.Collections.Generic;
using System.Linq;
using UnityEditor;
using VideoReview.Editor.API;
using VideoReview.Editor.Utility;

namespace VideoReview.Editor.Review
{
    public sealed class CommentToast : IReviewListener
    {
        private const string ShowOnScreenPref = "VideoReview.Comments.ShowOnScreen";

        public bool ShowOnScreen
        {
            get => EditorPrefs.GetBool(ShowOnScreenPref, true);
            set
            {
                EditorPrefs.SetBool(ShowOnScreenPref, value);

                if (!value)
                {
                    GameViewToast.Hide();
                }
            }
        }

        public void OnVideosLoaded(VideoReviewVideo[] videos)
        {
        }

        public void OnVideoChanged(VideoReviewVideo video, IReadOnlyList<VideoReviewComment> comments)
        {
        }

        public void OnActiveCommentsChanged(IReadOnlyList<VideoReviewComment> activeComments)
        {
            if (activeComments.Count == 0 || !ShowOnScreen)
            {
                return;
            }

            var lines = activeComments.Select(comment => $"{comment.userName}: {comment.comment}");
            GameViewToast.Show(string.Join("\n", lines));
        }
    }
}
