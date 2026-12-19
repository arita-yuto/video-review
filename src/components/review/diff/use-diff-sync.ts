"use client"
import { RefObject, useEffect } from "react";
import type { StoreApi } from "zustand";
import { useVideoPlayerStore } from "@/components/review/stores/video-player-store";
import {
    type PlaybackState,
    usePlayback,
    usePlaybackStoreApi,
} from "@/components/review/stores/playback-store";
import { TrackTime } from "@/components/review/hooks/track-time";

// Past this gap the compare side is sought back to the primary.
// Smaller gaps are left alone because every forced seek makes the compare side stutter.
const DRIFT_TOLERANCE_SEC = 0.15;

// Where the compare side should be for a primary position. A shorter compare revision holds its last frame instead of looping or erroring.
export const compareTimeFor = (primaryTime: number, compareDuration: number) =>
    Number.isFinite(compareDuration) ? Math.min(primaryTime, compareDuration) : primaryTime;

// Synchronizes the primary and compare <video> elements with the playback store,
// reusing the player's TrackTime behavior on the primary element so requested jumps
// clear on seeked and the displayed time never freezes out of sync with the video.
export function attachDiffSync(
    primary: HTMLVideoElement,
    compare: HTMLVideoElement,
    playback: StoreApi<PlaybackState>,
    getPlaybackRate: () => number,
): () => void {
    compare.muted = true;

    const followPrimary = (force: boolean) => {
        const target = compareTimeFor(primary.currentTime, compare.duration);
        if (force || Math.abs(compare.currentTime - target) > DRIFT_TOLERANCE_SEC) {
            compare.currentTime = target;
        }

        // play() on an ended video restarts it from 0, so a finished compare side stays paused.
        const compareShouldPlay = !primary.paused && !compare.ended && primary.currentTime < compare.duration;
        if (compareShouldPlay && compare.paused) compare.play().catch(() => {});
        if (!compareShouldPlay && !compare.paused) compare.pause();
    };

    const trackTime = new TrackTime({ video: primary, store: playback });
    const { setIsPlaying, setDuration } = playback.getState();
    // Loading a new src resets playbackRate to 1, so both sides take the chosen rate again.
    const applyRate = (v: HTMLVideoElement) => { v.playbackRate = getPlaybackRate(); };
    const onMeta = () => { setDuration(primary.duration); applyRate(primary); };
    const onPlay = () => { setIsPlaying(true); followPrimary(false); };
    const onPause = () => { setIsPlaying(false); followPrimary(true); };
    const onSeeked = () => followPrimary(true);
    // A newly picked compare revision starts at 0.
    const onCompareMeta = () => { applyRate(compare); followPrimary(true); };
    // Swapping the primary's src stops it without a pause event.
    const onEmptied = () => setIsPlaying(false);
    const onTimeUpdate = () => followPrimary(false);

    if (primary.readyState >= HTMLMediaElement.HAVE_METADATA) onMeta();
    trackTime.attach();
    primary.addEventListener("loadedmetadata", onMeta);
    primary.addEventListener("play", onPlay);
    primary.addEventListener("pause", onPause);
    primary.addEventListener("seeked", onSeeked);
    primary.addEventListener("timeupdate", onTimeUpdate);
    primary.addEventListener("emptied", onEmptied);
    compare.addEventListener("loadedmetadata", onCompareMeta);

    return () => {
        trackTime.detach();
        primary.removeEventListener("loadedmetadata", onMeta);
        primary.removeEventListener("play", onPlay);
        primary.removeEventListener("pause", onPause);
        primary.removeEventListener("seeked", onSeeked);
        primary.removeEventListener("timeupdate", onTimeUpdate);
        primary.removeEventListener("emptied", onEmptied);
        compare.removeEventListener("loadedmetadata", onCompareMeta);
        primary.pause();
        compare.pause();
    };
}

// The primary video is the only clock: it drives the playback store the controls read, and the compare video just follows it, muted.
export function useDiffSync(
    primaryRef: RefObject<HTMLVideoElement | null>,
    compareRef: RefObject<HTMLVideoElement | null>,
) {
    const playback = usePlaybackStoreApi();
    const isPlaying = usePlayback((s) => s.isPlaying);
    const timelineTime = usePlayback((s) => s.timelineTime);
    const playbackRate = useVideoPlayerStore((s) => s.playbackRate);
    const volume = useVideoPlayerStore((s) => s.volume);
    const volumeEnabled = useVideoPlayerStore((s) => s.volumeEnabled);

    useEffect(() => {
        const primary = primaryRef.current;
        const compare = compareRef.current;
        if (!primary || !compare) return;

        return attachDiffSync(primary, compare, playback, () => useVideoPlayerStore.getState().playbackRate);
    }, []);

    useEffect(() => {
        const primary = primaryRef.current;
        if (!primary) return;

        if (isPlaying) primary.play().catch(() => {});
        else primary.pause();
        if (!playback.getState().scrubbing) {
            playback.getState().setTimelineTime(null);
        }
    }, [isPlaying]);

    useEffect(() => {
        for (const v of [primaryRef.current, compareRef.current]) {
            if (v) v.playbackRate = playbackRate;
        }
    }, [playbackRate]);

    useEffect(() => {
        const primary = primaryRef.current;
        if (primary) primary.volume = volumeEnabled ? volume : 0.0;
    }, [volume, volumeEnabled]);

    useEffect(() => {
        const primary = primaryRef.current;
        if (primary && timelineTime !== null) primary.currentTime = timelineTime;
    }, [timelineTime]);
}
