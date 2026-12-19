import type { StoreApi } from "zustand";
import type { PlaybackState } from "@/components/review/stores/playback-store";

export interface TrackTimeContext {
    video: HTMLVideoElement;
    store: StoreApi<PlaybackState>;
}

/** Reports the video's position, and ends a requested jump once the video has made it. */
export class TrackTime {
    constructor(private readonly ctx: TrackTimeContext) {}

    attach() {
        const { video } = this.ctx;

        video.addEventListener("timeupdate", this.onTimeUpdate);
        video.addEventListener("seeked", this.onSeeked);
    }

    detach() {
        const { video } = this.ctx;

        video.removeEventListener("timeupdate", this.onTimeUpdate);
        video.removeEventListener("seeked", this.onSeeked);
    }

    private onTimeUpdate = () => {
        const { video, store } = this.ctx;
        const playback = store.getState();

        if (playback.timelineTime !== null) {
            return;
        }

        playback.setCurrentTime(video.currentTime);
    };

    private onSeeked = () => {
        const { video, store } = this.ctx;
        const playback = store.getState();

        // A requested jump is done once the player has seeked; left set, it would keep timeupdate out of the store.
        // A held seek bar keeps its request, so the thumb stays under the pointer while the video plays on.
        // Sync currentTime here too: on a paused seek, timeupdate often fires before seeked while timelineTime is still set.
        if (!playback.scrubbing) {
            playback.setTimelineTime(null);
            playback.setCurrentTime(video.currentTime);
        }
    };
}
