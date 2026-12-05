using System;
using System.IO;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        // The image file's bytes; null data when the user has no avatar.
        public static VideoReviewResponse<byte[]> GetAvatar(string email)
        {
            if (string.IsNullOrEmpty(email))
            {
                return new VideoReviewResponse<byte[]> { success = true };
            }

            if (string.IsNullOrWhiteSpace(ServerUrl))
            {
                return new VideoReviewResponse<byte[]> { success = false, parseError = "Server URL is not set" };
            }

            var path = Path.Combine(Path.GetTempPath(), $"video-review-avatar-{Guid.NewGuid():N}");

            try
            {
                var result = ExecuteQuietly(TimeoutMs, "get-avatar", "--email", email, "--out_path", path);
                var response = new VideoReviewResponse<byte[]> { success = result.success, command = result };

                // The CLI writes no file when the user has no avatar.
                if (result.success && File.Exists(path))
                {
                    response.data = File.ReadAllBytes(path);
                }

                return response;
            }
            finally
            {
                File.Delete(path);
            }
        }
    }
}
