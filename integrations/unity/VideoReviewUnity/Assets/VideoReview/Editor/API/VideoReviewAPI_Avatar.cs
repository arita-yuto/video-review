using System;
using System.IO;
using System.Threading.Tasks;
using UnityEngine;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        // Null when the user has no avatar or a request fails; the caller destroys the texture.
        public static async Task<Texture2D> GetAvatar(string email)
        {
            if (string.IsNullOrEmpty(email) || string.IsNullOrWhiteSpace(ServerUrl))
            {
                return null;
            }

            var path = Path.Combine(Application.temporaryCachePath, $"video-review-avatar-{Guid.NewGuid():N}");

            try
            {
                var (_, error) = await ExecuteAsync("get-avatar", "--email", email, "--out_path", path);

                // The CLI writes no file when the user has no avatar.
                if (error != null || !File.Exists(path))
                {
                    return null;
                }

                return DecodeImage(File.ReadAllBytes(path));
            }
            finally
            {
                File.Delete(path);
            }
        }

        private static Texture2D DecodeImage(byte[] bytes)
        {
            if (bytes == null || bytes.Length == 0)
            {
                return null;
            }

            var texture = new Texture2D(2, 2) { hideFlags = HideFlags.DontSave };

            if (!texture.LoadImage(bytes))
            {
                UnityEngine.Object.DestroyImmediate(texture);
                return null;
            }

            return texture;
        }
    }
}
