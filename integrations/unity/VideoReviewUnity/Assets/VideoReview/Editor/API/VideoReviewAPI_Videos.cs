using System.Collections.Generic;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        public static VideoReviewResponse<VideoReviewVideo[]> GetVideos(string filterTree = null, bool includeRevisions = false)
        {
            var args = new List<string>
            {
                "--include_revisions",  includeRevisions ? "true" : "false",
                "--filter_tree", filterTree,
            };

            return ExecuteArray<VideoReviewVideo>("get-videos", args.ToArray());
        }

        public static VideoReviewResponse<VideoReviewVideoRevision[]> GetVideosRev(string videoID)
        {
            return ExecuteArray<VideoReviewVideoRevision>(
                "get-videos-rev",
                "--video_id", videoID
            );
        }

        public static VideoReviewResponse<VideoReviewGenericResult> DeleteVideo(string videoID)
        {
            return ExecuteObject<VideoReviewGenericResult>(
                "delete-video",
                "--video_id", videoID
            );
        }

        public static VideoReviewResponse<VideoReviewGenericResult> PurgeRev(string videoID, int revision = -1)
        {
            return ExecuteObject<VideoReviewGenericResult>(
                "purge-revision",
                "--video_id", videoID,
                "--revision", revision.ToString()
            );
        }

        public static VideoReviewResponse<VideoReviewVideoRevision> UploadVideo(string title, string folderKey, string scenePath, string videoPath, string[] vcsWatchPaths = null)
        {
            var args = new List<string>
            {
                "--title", title,
                "--folder_key", folderKey,
                "--video_path", videoPath,
            };

            if (!string.IsNullOrWhiteSpace(scenePath))
            {
                args.Add("--scene_path");
                args.Add(scenePath);
            }

            if (vcsWatchPaths != null && vcsWatchPaths.Length > 0)
            {
                args.Add("--vcs_watch_paths");
                args.Add(string.Join(",", vcsWatchPaths));
            }

            return ExecuteObject<VideoReviewVideoRevision>("upload-video", args.ToArray());
        }

        public static VideoReviewResponse<VideoReviewSimpleMessage> CreateVideoThumbnail(string videoID)
        {
            return ExecuteText(
                "create-video-tmb",
                "--video_id", videoID
            );
        }

        public static VideoReviewResponse<VideoReviewAnnotateResult> AnnotateVideoRev(string videoRevID, string[] tags = null, string summary = null)
        {
            // The CLI needs a revision id; without one it would call the API with an empty path.
            if (string.IsNullOrWhiteSpace(videoRevID))
            {
                return new VideoReviewResponse<VideoReviewAnnotateResult>
                {
                    success = false,
                    parseError = "video revision id is required",
                };
            }

            var args = new List<string>
            {
                "--video_rev_id", videoRevID,
            };

            if (tags != null && tags.Length > 0)
            {
                args.Add("--tags");
                args.Add(string.Join(",", tags));
            }

            if (!string.IsNullOrWhiteSpace(summary))
            {
                args.Add("--summary");
                args.Add(summary);
            }

            return ExecuteObject<VideoReviewAnnotateResult>("annotate-video-rev", args.ToArray());
        }

        public static VideoReviewResponse<VideoReviewSimpleMessage> UploadEventContext(string videoRevID, string jsonPath)
        {
            return ExecuteText(
                "upload-video-event-context",
                "--video_rev_id", videoRevID,
                "--json_path", jsonPath
            );
        }

        public static VideoReviewResponse<VideoReviewSimpleMessage> PatchVideo(string videoID, string[] vcsWatchPaths = null)
        {
            var args = new List<string>
            {
                "--video_id", videoID,
            };

            if (vcsWatchPaths != null && vcsWatchPaths.Length > 0)
            {
                args.Add("--vcs_watch_paths");
                args.Add(string.Join(",", vcsWatchPaths));
            }

            return ExecuteText("patch-video", args.ToArray());
        }
    }
}
