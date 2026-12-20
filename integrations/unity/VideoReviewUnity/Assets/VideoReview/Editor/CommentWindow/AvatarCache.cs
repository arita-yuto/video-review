using System.Collections.Generic;
using UnityEngine;
using VideoReview.Editor.API;

namespace VideoReview.Editor.CommentWindow
{
    public sealed class AvatarCache
    {
        private readonly VideoReviewRequests _requests = new VideoReviewRequests();

        // Null for a user without an avatar or whose request failed, so it is not asked again.
        private readonly Dictionary<string, Texture2D> _avatarsByEmail = new Dictionary<string, Texture2D>();
        private readonly Dictionary<string, List<CommentCard>> _waitingCardsByEmail = new Dictionary<string, List<CommentCard>>();

        public void Show(CommentCard card)
        {
            var email = card.Comment.userEmail ?? string.Empty;

            if (_avatarsByEmail.TryGetValue(email, out var avatar))
            {
                if (avatar != null)
                {
                    card.SetAvatar(avatar);
                }

                return;
            }

            if (_waitingCardsByEmail.TryGetValue(email, out var waitingCards))
            {
                waitingCards.Add(card);
                return;
            }

            _waitingCardsByEmail[email] = new List<CommentCard> { card };
            _requests.Send(() => VideoReviewAPI.GetAvatar(email), image => ShowLoaded(email, DecodeImage(image)), _ => ShowLoaded(email, null));
        }

        public void Release()
        {
            _requests.Cancel();

            foreach (var avatar in _avatarsByEmail.Values)
            {
                if (avatar != null)
                {
                    Object.DestroyImmediate(avatar);
                }
            }

            _avatarsByEmail.Clear();
            _waitingCardsByEmail.Clear();
        }

        private void ShowLoaded(string email, Texture2D avatar)
        {
            _avatarsByEmail[email] = avatar;

            if (!_waitingCardsByEmail.TryGetValue(email, out var waitingCards))
            {
                return;
            }

            _waitingCardsByEmail.Remove(email);

            if (avatar == null)
            {
                return;
            }

            foreach (var card in waitingCards)
            {
                card.SetAvatar(avatar);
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
                Object.DestroyImmediate(texture);
                return null;
            }

            return texture;
        }
    }
}
