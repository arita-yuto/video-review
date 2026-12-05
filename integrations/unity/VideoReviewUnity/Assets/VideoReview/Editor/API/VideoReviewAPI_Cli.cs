using System;
using UnityEngine;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        private static VideoReviewResponse<T> ExecuteObject<T>(string command, params string[] args)
        {
            return ParseObject<T>(Execute(command, args));
        }

        private static VideoReviewResponse<T[]> ExecuteArray<T>(string command, params string[] args)
        {
            return ParseArray<T>(Execute(command, args));
        }

        private static VideoReviewResponse<T> ParseObject<T>(VideoReviewCommandResult result)
        {
            var response = new VideoReviewResponse<T>
            {
                success = result.success,
                command = result,
                data = default(T),
                parseError = null,
            };

            if (!result.success)
            {
                return response;
            }

            if (VideoReviewJson.TryParseObject(result.stdOut, out T value, out var parseError))
            {
                response.data = value;
                return response;
            }

            response.parseError = parseError;
            response.success = false;
            return response;
        }

        private static VideoReviewResponse<T[]> ParseArray<T>(VideoReviewCommandResult result)
        {
            var response = new VideoReviewResponse<T[]>
            {
                success = result.success,
                command = result,
                data = Array.Empty<T>(),
                parseError = null,
            };

            if (!result.success)
            {
                return response;
            }

            if (VideoReviewJson.TryParseArray(result.stdOut, out T[] values, out var parseError))
            {
                response.data = values;
                return response;
            }

            response.parseError = parseError;
            response.success = false;
            return response;
        }

        private static VideoReviewResponse<VideoReviewSimpleMessage> ExecuteText(string command, params string[] args)
        {
            return ParseText(Execute(command, args));
        }

        private static VideoReviewResponse<VideoReviewSimpleMessage> ParseText(VideoReviewCommandResult result)
        {
            return new VideoReviewResponse<VideoReviewSimpleMessage>
            {
                success = result.success,
                command = result,
                data = new VideoReviewSimpleMessage { text = result.stdOut?.Trim() ?? string.Empty },
                parseError = null,
            };
        }

        private static VideoReviewCommandResult Execute(string command, params string[] args)
        {
            try
            {
                var result = VideoReviewAPIExecute.Run(
                    command,
                    args,
                    ServerUrl,
                    ApiToken,
                    TimeoutMs,
                    CliRootOverride
                );

                if (!result.success)
                {
                    Debug.LogError($"[VideoReview] CLI failed: {command}\n{result.stdErr}");
                }

                return result;
            }
            catch (Exception e)
            {
                Debug.LogError($"[VideoReview] CLI execution error: {e.Message}");
                return new VideoReviewCommandResult
                {
                    success = false,
                    timedOut = false,
                    exitCode = -1,
                    command = command,
                    stdOut = string.Empty,
                    stdErr = e.ToString(),
                };
            }
        }

        // Unlike Execute, it leaves a failure for the caller to show and writes nothing to the console.
        private static VideoReviewCommandResult ExecuteQuietly(int timeoutMs, string command, params string[] args)
        {
            try
            {
                return VideoReviewAPIExecute.Run(command, args, ServerUrl, ApiToken, timeoutMs, CliRootOverride);
            }
            catch (Exception exception)
            {
                return new VideoReviewCommandResult
                {
                    success = false,
                    timedOut = false,
                    exitCode = -1,
                    command = command,
                    stdOut = string.Empty,
                    stdErr = exception.GetBaseException().Message,
                };
            }
        }
    }
}
