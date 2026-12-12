namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        // Backward-compatible typo alias.
        public static VideoReviewResponse<VideoReviewGenericResult> Boostrap(string email, string pass)
        {
            return Bootstrap(email, pass);
        }

        public static VideoReviewResponse<VideoReviewGenericResult> Bootstrap(string email, string pass)
        {
            return ExecuteObject<VideoReviewGenericResult>(
                "bootstrap",
                "--email", email,
                "--pass", pass
            );
        }

        public static VideoReviewResponse<VideoReviewGenericResult> CreateUser(string name, string email, string pass)
        {
            return ExecuteObject<VideoReviewGenericResult>(
                "create-user",
                "--name", name,
                "--email", email,
                "--pass", pass
            );
        }
    }
}
