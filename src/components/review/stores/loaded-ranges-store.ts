import { create } from "zustand";
import type { TimelineRange } from "@/lib/url";

interface LoadedRangesState {
    // Keyed by the absolute URL the video element requests, which is the service worker's name for the video.
    rangesByVideoUrl: Record<string, TimelineRange[]>;

    setRanges: (videoUrl: string, ranges: TimelineRange[]) => void;
    keepVideos: (videoUrls: string[]) => void;
}

export const useLoadedRangesStore = create<LoadedRangesState>()((set) => ({
    rangesByVideoUrl: {},

    setRanges: (videoUrl, ranges) => set((state) => ({
        rangesByVideoUrl: { ...state.rangesByVideoUrl, [videoUrl]: ranges },
    })),

    keepVideos: (videoUrls) => set((state) => {
        const kept = Object.entries(state.rangesByVideoUrl).filter(([videoUrl]) => videoUrls.includes(videoUrl));

        // The same state when nothing is dropped, so a report that changes nothing redraws nothing.
        if (kept.length === Object.keys(state.rangesByVideoUrl).length) {
            return state;
        }

        return { rangesByVideoUrl: Object.fromEntries(kept) };
    }),
}));

const NO_RANGES: TimelineRange[] = [];

// videoUrl may be relative, as the player's source is.
export const useLoadedRanges = (videoUrl: string | null): TimelineRange[] => useLoadedRangesStore((state) => {
    if (videoUrl === null) {
        return NO_RANGES;
    }

    return state.rangesByVideoUrl[new URL(videoUrl, document.baseURI).href] ?? NO_RANGES;
});
