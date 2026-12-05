using System;
using System.Collections.Generic;
using UnityEngine;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        [Serializable]
        private sealed class ExternalLinksResponse
        {
            public string jira;
        }

        // Empty when no tracker is configured.
        public static VideoReviewResponse<VideoReviewIssue[]> GetIssues(string videoId)
        {
            var result = ExecuteQuietly(TimeoutMs, "get-issue-status", "--video_id", videoId);
            var response = new VideoReviewResponse<VideoReviewIssue[]>
            {
                success = result.success,
                command = result,
                data = Array.Empty<VideoReviewIssue>(),
            };

            if (result.success)
            {
                response.data = ParseIssues(result.stdOut).ToArray();
            }

            return response;
        }

        public static VideoReviewResponse<VideoReviewIssueTransition[]> GetIssueTransitions(string commentId)
        {
            return ParseArray<VideoReviewIssueTransition>(ExecuteQuietly(TimeoutMs, "get-issue-transitions", "--comment_id", commentId));
        }

        // The tracker's refusal comes back as the error, in the server's words.
        public static VideoReviewResponse<VideoReviewIssueStatus> TransitionIssue(string commentId, string transitionId)
        {
            return ParseObject<VideoReviewIssueStatus>(ExecuteQuietly(TimeoutMs, "transition-issue", "--comment_id", commentId, "--transition_id", transitionId));
        }

        // Null data with success when no tracker is configured.
        public static VideoReviewResponse<string> GetIssueUrl(string commentId)
        {
            var result = ExecuteQuietly(TimeoutMs, "get-external-links", "--comment_id", commentId);
            var response = new VideoReviewResponse<string> { success = result.success, command = result };

            if (!result.success)
            {
                return response;
            }

            try
            {
                var url = JsonUtility.FromJson<ExternalLinksResponse>(result.stdOut)?.jira;
                response.data = string.IsNullOrEmpty(url) ? null : url;
            }
            catch (ArgumentException exception)
            {
                response.success = false;
                response.parseError = exception.Message;
            }

            return response;
        }

        // JsonUtility cannot read an object keyed by issue key, so each top-level value is cut out and read alone; every value carries its own key.
        private static List<VideoReviewIssue> ParseIssues(string json)
        {
            var issues = new List<VideoReviewIssue>();
            var depth = 0;
            var valueStart = -1;
            var inString = false;
            var escaped = false;

            for (var index = 0; index < json.Length; index++)
            {
                var character = json[index];

                if (inString)
                {
                    if (escaped)
                    {
                        escaped = false;
                    }
                    else if (character == '\\')
                    {
                        escaped = true;
                    }
                    else if (character == '"')
                    {
                        inString = false;
                    }

                    continue;
                }

                if (character == '"')
                {
                    inString = true;
                }
                else if (character == '{')
                {
                    depth++;

                    if (depth == 2)
                    {
                        valueStart = index;
                    }
                }
                else if (character == '}')
                {
                    if (depth == 2)
                    {
                        AddIssue(issues, json.Substring(valueStart, index - valueStart + 1));
                    }

                    depth--;
                }
            }

            return issues;
        }

        private static void AddIssue(List<VideoReviewIssue> issues, string json)
        {
            try
            {
                var issue = JsonUtility.FromJson<VideoReviewIssue>(json);

                if (!string.IsNullOrEmpty(issue?.key) && issue.status != null)
                {
                    issues.Add(issue);
                }
            }
            catch (ArgumentException)
            {
                // A malformed value drops only its own chip status.
            }
        }
    }
}
