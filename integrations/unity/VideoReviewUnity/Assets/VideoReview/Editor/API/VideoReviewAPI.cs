using System;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        public static string CliRootOverride = null;
        public static string ServerUrl { get; set; } = Environment.GetEnvironmentVariable("VIDEO_REVIEW_SERVER_URL") ?? string.Empty;
        public static string ApiToken { get; set; } =
            Environment.GetEnvironmentVariable("VIDEO_REVIEW_API_TOKEN")
            ?? string.Empty;

        public static int TimeoutMs { get; set; } = 300000;

        public static VideoReviewResponse<VideoReviewSimpleMessage> CheckConnection()
        {
            if (string.IsNullOrWhiteSpace(ServerUrl))
            {
                return new VideoReviewResponse<VideoReviewSimpleMessage> { success = false, parseError = "Server URL is not set" };
            }

            if (string.IsNullOrWhiteSpace(ApiToken))
            {
                return new VideoReviewResponse<VideoReviewSimpleMessage> { success = false, parseError = "API Token is not set" };
            }

            const int CheckTimeoutMs = 10000;

            // Short, so a check against an unreachable server fails fast.
            return ParseText(ExecuteQuietly(CheckTimeoutMs, "check-connection"));
        }
    }
}
