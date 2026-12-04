using System;
using System.Collections.Generic;
using System.Threading.Tasks;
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

        // Empty when the request fails or no tracker is configured.
        public static async Task<List<VideoReviewIssue>> GetIssues(string videoId)
        {
            var (body, _) = await ExecuteAsync("get-issue-status", "--video_id", videoId);

            if (body == null)
            {
                return new List<VideoReviewIssue>();
            }

            return ParseIssues(body);
        }

        public static async Task<(VideoReviewIssueTransition[] transitions, string error)> GetIssueTransitions(string commentId)
        {
            var (body, error) = await ExecuteAsync("get-issue-transitions", "--comment_id", commentId);

            if (body == null)
            {
                return (null, error);
            }

            if (!VideoReviewJson.TryParseArray<VideoReviewIssueTransition>(body, out var transitions, out var parseError))
            {
                return (null, parseError);
            }

            return (transitions, null);
        }

        // The tracker's refusal comes back as the error, in the server's words.
        public static async Task<(VideoReviewIssueStatus status, string error)> TransitionIssue(string commentId, string transitionId)
        {
            var (body, error) = await ExecuteAsync("transition-issue", "--comment_id", commentId, "--transition_id", transitionId);

            if (body == null)
            {
                return (null, error);
            }

            if (!VideoReviewJson.TryParseObject<VideoReviewIssueStatus>(body, out var status, out var parseError))
            {
                return (null, parseError);
            }

            return (status, null);
        }

        // The url is null with no error when no tracker is configured.
        public static async Task<(string url, string error)> GetIssueUrl(string commentId)
        {
            var (body, error) = await ExecuteAsync("get-external-links", "--comment_id", commentId);

            if (body == null)
            {
                return (null, error);
            }

            try
            {
                var url = JsonUtility.FromJson<ExternalLinksResponse>(body)?.jira;
                return (string.IsNullOrEmpty(url) ? null : url, null);
            }
            catch (ArgumentException exception)
            {
                return (null, exception.Message);
            }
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
