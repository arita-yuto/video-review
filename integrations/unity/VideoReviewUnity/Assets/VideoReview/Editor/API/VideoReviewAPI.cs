using System;
using System.Threading.Tasks;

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

        // Null when ServerUrl and ApiToken reach the server; otherwise the error.
        public static async Task<string> CheckConnection()
        {
            if (string.IsNullOrWhiteSpace(ServerUrl))
            {
                return "Server URL is not set";
            }

            if (string.IsNullOrWhiteSpace(ApiToken))
            {
                return "API Token is not set";
            }

            const int CheckTimeoutMs = 10000;

            // Short, so a check against an unreachable server fails fast.
            var (_, error) = await ExecuteAsync(CheckTimeoutMs, "check-connection");

            return error;
        }
    }
}
