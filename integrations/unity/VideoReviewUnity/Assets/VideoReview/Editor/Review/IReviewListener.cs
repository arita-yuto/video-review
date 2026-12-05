using System.Collections.Generic;
using VideoReview.Editor.API;

namespace VideoReview.Editor.Review
{
    public interface IReviewListener
    {
        void OnVideosLoaded(VideoReviewVideo[] videos);

        // Comments are empty until they load, and in time order without the deleted ones.
        void OnVideoChanged(VideoReviewVideo video, IReadOnlyList<VideoReviewComment> comments);

        // The comments at the playback time; empty when none is.
        void OnActiveCommentsChanged(IReadOnlyList<VideoReviewComment> activeComments);
    }
}
