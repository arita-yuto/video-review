using System;
using System.Threading.Tasks;
using UnityEngine;

namespace VideoReview.Editor.API
{
    // Runs VideoReviewAPI calls off the main thread and drops the responses of calls sent before the last Cancel.
    public sealed class VideoReviewRequests
    {
        [Serializable]
        private sealed class ErrorResponse
        {
            public string error;
        }

        private int _generation;

        // The callbacks run on the thread that called Send; a failure arrives as the text to show.
        public async void Send<T>(Func<VideoReviewResponse<T>> call, Action<T> succeeded, Action<string> failed = null)
        {
            var generation = _generation;

            // Off the main thread: the CLI call blocks until the process exits.
            var response = await Task.Run(call);

            if (generation != _generation)
            {
                return;
            }

            if (response.success)
            {
                succeeded(response.data);
            }
            else
            {
                failed?.Invoke(ErrorText(response));
            }
        }

        public void Cancel()
        {
            _generation++;
        }

        // The server's own message when the CLI got one, otherwise the first line the CLI printed.
        private static string ErrorText<T>(VideoReviewResponse<T> response)
        {
            if (!string.IsNullOrWhiteSpace(response.parseError))
            {
                return response.parseError;
            }

            var result = response.command;

            if (result?.timedOut == true)
            {
                return "Timed out";
            }

            var stdErr = result?.stdErr?.Trim() ?? string.Empty;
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

            return firstLine.Length > 0 ? firstLine : $"CLI exited with {result?.exitCode}";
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
    }
}
