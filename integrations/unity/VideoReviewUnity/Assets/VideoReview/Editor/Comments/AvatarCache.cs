using System.Collections.Generic;
using System.Threading.Tasks;
using UnityEngine;
using VideoReview.Editor.API;

namespace VideoReview.Editor.Comments
{
    public sealed class AvatarCache
    {
        private readonly Dictionary<string, Task<Texture2D>> _avatarsByEmail = new Dictionary<string, Task<Texture2D>>();

        public async void Show(CommentCard card)
        {
            var email = card.Comment.userEmail ?? string.Empty;

            if (!_avatarsByEmail.TryGetValue(email, out var avatar))
            {
                avatar = VideoReviewAPI.GetAvatar(email);
                _avatarsByEmail[email] = avatar;
            }

            var texture = await avatar;

            if (texture != null)
            {
                card.SetAvatar(texture);
            }
        }

        public void Release()
        {
            foreach (var avatar in _avatarsByEmail.Values)
            {
                DestroyOnceLoaded(avatar);
            }

            _avatarsByEmail.Clear();
        }

        private static async void DestroyOnceLoaded(Task<Texture2D> avatar)
        {
            var texture = await avatar;

            if (texture != null)
            {
                Object.DestroyImmediate(texture);
            }
        }
    }
}
