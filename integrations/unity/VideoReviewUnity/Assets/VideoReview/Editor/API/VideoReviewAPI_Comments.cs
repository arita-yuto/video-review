namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        public static VideoReviewResponse<VideoReviewComment[]> GetComments(string videoID)
        {
            return ExecuteArray<VideoReviewComment>(
                "get-comments",
                "--video_id", videoID
            );
        }

        // The page the web app links a comment with.
        public static string CommentUrl(VideoReviewComment comment)
        {
            return $"{ServerUrl.TrimEnd('/')}/video-review/review/{comment.videoId}?comment={comment.id}";
        }
    }
}
