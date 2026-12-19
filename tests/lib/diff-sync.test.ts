import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attachDiffSync, compareTimeFor } from "@/components/review/diff/use-diff-sync";
import { TrackTime } from "@/components/review/hooks/track-time";
import { createPlaybackStore } from "@/components/review/stores/playback-store";
import { stepFrameTime } from "@/lib/frames";

beforeAll(() => {
    vi.stubGlobal("HTMLMediaElement", { HAVE_NOTHING: 0, HAVE_METADATA: 1, HAVE_CURRENT_DATA: 2 });
});

afterAll(() => {
    vi.unstubAllGlobals();
});

class FakeVideoElement extends EventTarget {
    currentTime = 0;
    duration = 10;
    paused = true;
    ended = false;
    muted = false;
    playbackRate = 1;
    readyState = 0;

    play = vi.fn(() => {
        this.paused = false;
        return Promise.resolve();
    });

    pause = vi.fn(() => {
        this.paused = true;
    });

    emit(type: string) {
        this.dispatchEvent(new Event(type));
    }

    /** Simulate a browser seek: update currentTime, fire timeupdate then seeked (HTML media spec order). */
    seekTo(time: number, order: "timeupdate-then-seeked" | "seeked-then-timeupdate" = "timeupdate-then-seeked") {
        this.currentTime = time;
        if (order === "timeupdate-then-seeked") {
            this.emit("timeupdate");
            this.emit("seeked");
        } else {
            this.emit("seeked");
            this.emit("timeupdate");
        }
    }
}

const asVideo = (fake: FakeVideoElement): HTMLVideoElement => fake as unknown as HTMLVideoElement;

describe("compareTimeFor", () => {
    it("follows the primary while the compare revision still has footage", () => {
        expect(compareTimeFor(12.5, 30)).toBe(12.5);
    });

    it("holds a shorter compare revision on its last frame", () => {
        expect(compareTimeFor(45, 30)).toBe(30);
    });

    it("returns the primary time unchanged when compare duration is not yet known", () => {
        expect(compareTimeFor(7.25, Number.NaN)).toBe(7.25);
    });
});

describe("TrackTime", () => {
    it("clears timelineTime and updates currentTime on seeked even when timeupdate fires before seeked", () => {
        const video = new FakeVideoElement();
        const store = createPlaybackStore();
        const trackTime = new TrackTime({ video: asVideo(video), store });
        trackTime.attach();

        store.getState().setTimelineTime(1.55);
        video.seekTo(1.55, "timeupdate-then-seeked");

        expect(store.getState().timelineTime).toBeNull();
        expect(store.getState().currentTime).toBe(1.55);

        // Subsequent playback timeupdates keep flowing once the requested jump has finished.
        video.currentTime = 2.1;
        video.emit("timeupdate");
        expect(store.getState().currentTime).toBe(2.1);

        trackTime.detach();
    });

    it("keeps timelineTime intact while the seek bar is held (scrubbing)", () => {
        const video = new FakeVideoElement();
        const store = createPlaybackStore();
        const trackTime = new TrackTime({ video: asVideo(video), store });
        trackTime.attach();

        store.getState().setCurrentTime(0.5);
        store.getState().setScrubbing(true);
        store.getState().setTimelineTime(4.2);

        video.seekTo(4.2, "timeupdate-then-seeked");

        expect(store.getState().timelineTime).toBe(4.2);
        expect(store.getState().currentTime).toBe(0.5);

        // Releasing the seek bar allows the next seeked/timeupdate to report position normally.
        store.getState().setScrubbing(false);
        video.seekTo(4.2, "timeupdate-then-seeked");
        expect(store.getState().timelineTime).toBeNull();
        expect(store.getState().currentTime).toBe(4.2);

        trackTime.detach();
    });

    it("stops listening after detach", () => {
        const video = new FakeVideoElement();
        const store = createPlaybackStore();
        const trackTime = new TrackTime({ video: asVideo(video), store });
        trackTime.attach();
        trackTime.detach();

        store.getState().setTimelineTime(3.0);
        video.seekTo(3.0);

        expect(store.getState().timelineTime).toBe(3.0);
        expect(store.getState().currentTime).toBe(0);
    });
});

describe("attachDiffSync (#489)", () => {
    it("keeps currentTime updated across 15 keyboard frame steps on a paused 10 fps Compare video", () => {
        const primary = new FakeVideoElement();
        const compare = new FakeVideoElement();
        primary.duration = 10;
        compare.duration = 10;
        const store = createPlaybackStore();

        const detach = attachDiffSync(asVideo(primary), asVideo(compare), store, () => 1);

        // Reproduces #489: step 15 frames forward on a 10 fps video while paused.
        for (let step = 0; step < 15; step += 1) {
            const next = stepFrameTime(primary.currentTime, 10, primary.duration, 1);
            store.getState().setIsPlaying(false);
            store.getState().setTimelineTime(next);
            primary.seekTo(next, "timeupdate-then-seeked");
        }

        expect(primary.currentTime).toBeCloseTo(1.55, 5);
        expect(compare.currentTime).toBeCloseTo(1.55, 5);
        expect(store.getState().timelineTime).toBeNull();
        expect(store.getState().currentTime).toBeCloseTo(1.55, 5);

        detach();
    });

    it("preserves a held seek bar drag request while still keeping the compare video aligned", () => {
        const primary = new FakeVideoElement();
        const compare = new FakeVideoElement();
        primary.duration = 20;
        compare.duration = 12;
        const store = createPlaybackStore();

        const detach = attachDiffSync(asVideo(primary), asVideo(compare), store, () => 1);

        store.getState().setScrubbing(true);
        store.getState().setTimelineTime(15);
        primary.seekTo(15, "timeupdate-then-seeked");

        expect(store.getState().timelineTime).toBe(15);
        expect(store.getState().currentTime).toBe(0);
        // Compare side still follows primary, clamped to its shorter duration.
        expect(compare.currentTime).toBe(12);

        detach();
    });

    it("mutes compare, syncs metadata, playback rate, drift tolerance, play/pause, and cleans up on detach", () => {
        const primary = new FakeVideoElement();
        const compare = new FakeVideoElement();
        primary.duration = 30;
        compare.duration = 30;
        let rate = 1.5;
        const store = createPlaybackStore();

        const detach = attachDiffSync(asVideo(primary), asVideo(compare), store, () => rate);
        expect(compare.muted).toBe(true);

        primary.emit("loadedmetadata");
        compare.emit("loadedmetadata");
        expect(store.getState().duration).toBe(30);
        expect(primary.playbackRate).toBe(1.5);
        expect(compare.playbackRate).toBe(1.5);

        // Starting playback syncs store and plays compare.
        primary.paused = false;
        primary.emit("play");
        expect(store.getState().isPlaying).toBe(true);
        expect(compare.play).toHaveBeenCalledTimes(1);

        // Small drift (< 0.15s) does not force-seek compare; large drift does.
        primary.currentTime = 2.0;
        compare.currentTime = 1.95;
        primary.emit("timeupdate");
        expect(compare.currentTime).toBe(1.95);
        expect(store.getState().currentTime).toBe(2.0);

        primary.currentTime = 2.5;
        primary.emit("timeupdate");
        expect(compare.currentTime).toBe(2.5);

        // Emptying primary source clears isPlaying.
        primary.emit("emptied");
        expect(store.getState().isPlaying).toBe(false);

        // Detach pauses both sides and removes listeners.
        rate = 2;
        detach();
        expect(primary.pause).toHaveBeenCalled();
        expect(compare.pause).toHaveBeenCalled();

        primary.currentTime = 9.0;
        primary.emit("timeupdate");
        expect(store.getState().currentTime).toBe(2.5);
    });
});
