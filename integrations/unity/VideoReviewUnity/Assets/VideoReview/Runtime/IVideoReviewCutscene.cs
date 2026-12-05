namespace VideoReview
{
    // Implemented by a project's own cutscene component, which the VideoReview comment window follows and moves in Play Mode.
    public interface IVideoReviewCutscene
    {
        // The --scene_path of the video whose comments the window shows; null or empty leaves it to the active scene.
        string ScenePath { get; }

        bool IsPlaying { get; }

        double PlaybackTime { get; }

        void Seek(double seconds);
    }
}
