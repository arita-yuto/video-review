import { useEffect } from "react";
import { api } from "@/api";
import { usePlaybackStoreApi } from "@/components/review/stores/playback-store";
import { useVideoReviewStore } from "@/components/review/stores/video-review-store";
import { useVideoStore } from "@/components/stores/video-store";
import { usePresenterLock } from "@/components/review/sync-session";
import { useCommentStore } from "@/components/review/stores/comment-store";
import { adjacentByTime } from "@/lib/comment-nav";
import { stepFrameTime } from "@/lib/frames";

const ownsKeys = (target: EventTarget | null) =>
    target instanceof HTMLElement && (target.isContentEditable || target.closest("input, textarea, select, [role=slider], [role=menu], [role=listbox]") !== null);

const arrowStep = (key: string) => (key === "ArrowRight" ? 1 : key === "ArrowLeft" ? -1 : 0);
const commentStep = (key: string) => (key === "ArrowDown" ? 1 : key === "ArrowUp" ? -1 : 0);

export const usePlaybackKeys = () => {
    const video = useVideoReviewStore((s) => s.videoRefElement);
    const videoId = useVideoStore((s) => s.selectedRevision?.videoId);
    const revisionId = useVideoStore((s) => s.selectedRevision?.id);
    const storedFps = useVideoStore((s) => s.selectedRevision?.fps ?? null);
    const playback = usePlaybackStoreApi();
    const locked = usePresenterLock();

    useEffect(() => {
        if (!video || locked || !videoId || !revisionId) {
            return;
        }

        let active = true;
        // Not written back to the store: replacing its revision would reload the video.
        let fps = storedFps;
        let nextLookupAt = 0;

        const lookUpFps = async () => {
            const LOOKUP_EVERY_MS = 5000;
            if (Date.now() < nextLookupAt) {
                return;
            }
            nextLookupAt = Date.now() + LOOKUP_EVERY_MS;
            const res = await api.videos[":id"].revisions.$get({ param: { id: videoId } });
            if (res.status !== 200) {
                return;
            }
            const found = (await res.json()).find((r) => r.id === revisionId)?.fps ?? null;
            if (active) {
                fps = found;
            }
        };

        const stepBy = (step: number) => {
            if (!fps || !video.duration) {
                return;
            }
            const { setIsPlaying, setTimelineTime } = playback.getState();
            setIsPlaying(false);
            setTimelineTime(stepFrameTime(video.currentTime, fps, video.duration, step));
        };

        let jumpedTo: number | null = null;

        const jumpToComment = (step: 1 | -1) => {
            const JUST_JUMPED_S = 1;
            const now = video.currentTime;
            // Just after a jump, up goes to the previous comment rather than back to the same one.
            const sinceJump = jumpedTo === null || video.paused ? Infinity : now - jumpedTo;
            const from = step === -1 && sinceJump >= 0 && sinceJump < JUST_JUMPED_S ? jumpedTo! : now;
            const comment = adjacentByTime(useCommentStore.getState().displayComments, from, step);
            if (!comment) {
                return;
            }
            jumpedTo = comment.time;
            playback.getState().setTimelineTime(comment.time);
            useVideoReviewStore.getState().setSelectComment(comment);
        };

        const stepOrLookUp = (step: number) => {
            if (fps) {
                stepBy(step);
                return;
            }
            lookUpFps()
                .then(() => {
                    if (active) {
                        stepBy(step);
                    }
                })
                .catch((err) => console.error("Failed to look up the frame rate", err));
        };

        const onKeyDown = (e: KeyboardEvent) => {
            if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || ownsKeys(e.target)) {
                return;
            }

            if (e.key === " ") {
                // A focused button would take Space as a click too.
                if (e.target instanceof HTMLElement && e.target.closest("button")) {
                    return;
                }
                e.preventDefault();
                playback.getState().togglePlay();
                return;
            }

            const toComment = commentStep(e.key);
            if (toComment !== 0) {
                e.preventDefault();
                jumpToComment(toComment);
                return;
            }

            const step = arrowStep(e.key);
            if (step === 0) {
                return;
            }
            e.preventDefault();
            stepOrLookUp(step);
        };

        // Capture phase, ahead of the slider's own arrow handling.
        const onSeekBarKeyDown = (e: KeyboardEvent) => {
            if (e.ctrlKey || e.metaKey || e.altKey) {
                return;
            }
            if (!(e.target instanceof HTMLElement && e.target.closest('[data-slot="seek-bar"]'))) {
                return;
            }

            if (e.key === " ") {
                e.preventDefault();
                e.stopPropagation();
                playback.getState().togglePlay();
                return;
            }

            const toComment = commentStep(e.key);
            if (toComment !== 0) {
                e.preventDefault();
                e.stopPropagation();
                jumpToComment(toComment);
                return;
            }

            const step = arrowStep(e.key);
            if (step === 0) {
                return;
            }
            if (!fps) {
                lookUpFps().catch((err) => console.error("Failed to look up the frame rate", err));
                return;
            }
            e.preventDefault();
            e.stopPropagation();
            stepBy(step);
        };

        document.addEventListener("keydown", onKeyDown);
        document.addEventListener("keydown", onSeekBarKeyDown, { capture: true });
        return () => {
            active = false;
            document.removeEventListener("keydown", onKeyDown);
            document.removeEventListener("keydown", onSeekBarKeyDown, { capture: true });
        };
    }, [video, videoId, revisionId, storedFps, locked, playback]);
};
