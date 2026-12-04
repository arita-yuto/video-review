using System;
using System.Threading.Tasks;
using UnityEngine;

namespace VideoReview.Editor.API
{
    public static partial class VideoReviewAPI
    {
        [Serializable]
        private sealed class ErrorResponse
        {
            public string error;
        }

        private static VideoReviewResponse<T> ExecuteObject<T>(string command, params string[] args)
        {
            var result = Execute(command, args);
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

        private static VideoReviewResponse<T[]> ExecuteArray<T>(string command, params string[] args)
        {
            var result = Execute(command, args);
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
            var result = Execute(command, args);
            return new VideoReviewResponse<VideoReviewSimpleMessage>
            {
                success = result.success,
                command = result,
                data = new VideoReviewSimpleMessage { text = result.stdOut?.Trim() ?? string.Empty },
                parseError = null,
            };
        }

        private static Task<(string stdOut, string error)> ExecuteAsync(string command, params string[] args)
        {
            return ExecuteAsync(TimeoutMs, command, args);
        }

        // The stdOut is null when the command fails, and the error is null when it succeeds.
        private static Task<(string stdOut, string error)> ExecuteAsync(int timeoutMs, string command, params string[] args)
        {
            var serverUrl = ServerUrl;
            var apiToken = ApiToken;
            var cliRootOverride = CliRootOverride;

            return Task.Run<(string stdOut, string error)>(() =>
            {
                try
                {
                    var result = VideoReviewAPIExecute.Run(command, args, serverUrl, apiToken, timeoutMs, cliRootOverride);

                    if (!result.success)
                    {
                        return (null, ReadError(result));
                    }

                    return (result.stdOut, null);
                }
                catch (Exception exception)
                {
                    return (null, exception.GetBaseException().Message);
                }
            });
        }

        // The server's own message when the CLI got one, otherwise the first line the CLI printed.
        private static string ReadError(VideoReviewCommandResult result)
        {
            if (result.timedOut)
            {
                return "Timed out";
            }

            var stdErr = result.stdErr?.Trim() ?? string.Empty;
            var bodyStart = stdErr.IndexOf(": ", StringComparison.Ordinal);

            // The CLI prints a refused request as "status <code>: <body>".
            if (stdErr.StartsWith("status ", StringComparison.Ordinal) && bodyStart >= 0)
            {
                var error = ParseError(stdErr.Substring(bodyStart + 2));

                if (error != null)
                {
                    return error;
                }
            }

            var firstLine = stdErr.Split('\n')[0].Trim();

            return firstLine.Length > 0 ? firstLine : $"CLI exited with {result.exitCode}";
        }

        private static string ParseError(string json)
        {
            try
            {
                var error = JsonUtility.FromJson<ErrorResponse>(json)?.error;
                return string.IsNullOrWhiteSpace(error) ? null : error;
            }
            catch (ArgumentException)
            {
                return null;
            }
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
    }
}
