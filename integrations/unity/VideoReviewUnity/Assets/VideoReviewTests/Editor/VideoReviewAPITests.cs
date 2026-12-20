using System;
using System.Collections;
using System.IO;
using System.Linq;
using System.Threading.Tasks;
using NUnit.Framework;
using UnityEngine;
using UnityEngine.TestTools;
using VideoReview.Editor.API;

namespace VideoReviewTests
{
    // Uploads to and deletes from the server in VIDEO_REVIEW_SERVER_URL, through the real CLI.
    public class VideoReviewAPITests
    {
        [OneTimeSetUp]
        public void RequireTheServerVariables()
        {
            // Otherwise Project Settings choose the server, and the tests would upload there.
            if (string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("VIDEO_REVIEW_SERVER_URL"))
                || string.IsNullOrWhiteSpace(Environment.GetEnvironmentVariable("VIDEO_REVIEW_API_TOKEN")))
            {
                Assert.Ignore("VIDEO_REVIEW_SERVER_URL and VIDEO_REVIEW_API_TOKEN are not set");
            }
        }

        // An async OneTimeSetUp deadlocks: NUnit blocks the main thread that the await resumes on.
        [UnitySetUp]
        public IEnumerator RequireAConnection()
        {
            var check = Task.Run(() => VideoReviewAPI.CheckConnection());

            while (!check.IsCompleted)
            {
                yield return null;
            }

            Assert.IsTrue(check.Result.success, $"Cannot reach the server: {Describe(check.Result)}");
        }

        [Test]
        public void UploadedVideoAppearsInTheList()
        {
            WithUploadedVideo(null, revision =>
            {
                Assert.IsNotNull(FindVideo(revision.videoId), "The uploaded video is not in the list");
            });
        }

        [Test]
        public void UploadedVideoKeepsItsScenePath()
        {
            WithUploadedVideo("Assets/Scenes/E2E.unity", revision =>
            {
                Assert.AreEqual("Assets/Scenes/E2E.unity", FindVideo(revision.videoId)?.scenePath);
            });
        }

        [Test]
        public void AnnotatedRevisionKeepsItsTagsAndSummary()
        {
            WithUploadedVideo(null, revision =>
            {
                var annotated = VideoReviewAPI.AnnotateVideoRev(revision.id, new[] { "unity-e2e", "boss-fight" }, "Unity E2E summary");

                Assert.IsTrue(annotated.success, Describe(annotated));

                var stored = FindVideo(revision.videoId)?.revisions?.FirstOrDefault(candidate => candidate.id == revision.id);

                Assert.IsNotNull(stored, "The uploaded revision is not in the list");
                CollectionAssert.AreEquivalent(new[] { "unity-e2e", "boss-fight" }, stored.tags);
                Assert.AreEqual("Unity E2E summary", stored.summary);
            });
        }

        // No CLI command reads events back, so this checks only that the server accepted them.
        [Test]
        public void EventContextIsAcceptedForTheUploadedRevision()
        {
            WithUploadedVideo(null, revision =>
            {
                var jsonPath = Path.Combine(Application.temporaryCachePath, $"unity-e2e-events-{Guid.NewGuid():N}.json");

                File.WriteAllText(jsonPath, "[{\"kind\":\"unity-e2e\",\"startMs\":0,\"endMs\":1000,\"data\":\"Unity E2E event\"}]");

                try
                {
                    var uploaded = VideoReviewAPI.UploadEventContext(revision.id, jsonPath);

                    Assert.IsTrue(uploaded.success, Describe(uploaded));
                }
                finally
                {
                    File.Delete(jsonPath);
                }
            });
        }

        [Test]
        public void CheckConnectionReportsAWrongToken()
        {
            var apiToken = VideoReviewAPI.ApiToken;

            try
            {
                VideoReviewAPI.ApiToken = "wrong-token";

                Assert.IsFalse(VideoReviewAPI.CheckConnection().success);
            }
            finally
            {
                VideoReviewAPI.ApiToken = apiToken;
            }
        }

        private static void WithUploadedVideo(string scenePath, Action<VideoReviewVideoRevision> check)
        {
            var videoPath = Path.GetFullPath(Path.Combine(Application.dataPath, "../../../../tests/fixtures/preview.mp4"));

            var upload = VideoReviewAPI.UploadVideo($"unity-e2e-{Guid.NewGuid():N}", "unity-e2e", scenePath, videoPath);

            Assert.IsTrue(upload.success, Describe(upload));
            Assert.IsNotEmpty(upload.data.videoId);
            Assert.IsNotEmpty(upload.data.id);

            try
            {
                check(upload.data);
            }
            finally
            {
                var deleted = VideoReviewAPI.DeleteVideo(upload.data.videoId);

                // A warning, so a failed delete does not replace the assertion that failed above.
                if (!deleted.success)
                {
                    Debug.LogWarning($"Could not delete the uploaded video: {Describe(deleted)}");
                }
            }
        }

        private static VideoReviewVideo FindVideo(string videoId)
        {
            var videos = VideoReviewAPI.GetVideos(includeRevisions: true);

            Assert.IsTrue(videos.success, Describe(videos));

            return videos.data.FirstOrDefault(video => video.id == videoId);
        }

        private static string Describe<T>(VideoReviewResponse<T> response)
        {
            return $"{response.parseError} {response.command?.stdOut} {response.command?.stdErr}".Trim();
        }
    }
}
