"use client"
import { createContext, ReactNode, useContext, useState } from "react";
import { createStore, StoreApi, useStore } from "zustand";

// The sync session's playback state as this screen received it.
export interface ReceivedSyncState {
    revisionId: string;
    playing: boolean;
    time: number;
    rate: number;
    by: string;
    // performance.now() at the moment the sender was at `time`; local clock only.
    anchor: number;
}

export interface Participant {
    name: string;
    email: string | null;
}

export const DEFAULT_VIDEO_ASPECT = "16 / 9";

export interface PlaybackState {
    // The URL the video element loads; null while it holds no source.
    sourceUrl: string | null;
    isPlaying: boolean;
    currentTime: number;
    // Set while the seek bar is dragged or a jump is requested; the player seeks to it.
    timelineTime: number | null;
    // While the seek bar is held, so the sync session gets only where it is let go.
    scrubbing: boolean;
    duration: number;
    // The picture's width / height as a CSS ratio; 16 / 9 until the metadata loads.
    videoAspect: string;
    // Waiting for data to play, or to finish a seek while paused.
    buffering: boolean;
    // The connections in this video's sync session, in join order, known whether or not this screen is in it.
    participants: Participant[];
    // The sync link the dialog shows, null while closed; kept here so it survives joining from another video's URL.
    syncLink: string | null;
    syncState: ReceivedSyncState | null;
    // Tags what this screen sends, so the echo of its own action is not followed.
    screenId: string;
    // This screen's stream, from `hello`; null until it opens.
    connectionId: string | null;
    // Who presents in the sync session; null while this screen is not syncing.
    presenter: Participant | null;
    presenting: boolean;
    // Who requests the presenter to hand over; null while nobody does or this screen is not syncing.
    requester: Participant | null;
    requesting: boolean;

    setSourceUrl: (sourceUrl: string | null) => void;
    // Back to the state before any source loaded; videoAspect stays until the next source reports its own.
    resetSource: () => void;
    setIsPlaying: (playing: boolean) => void;
    togglePlay: () => void;
    setCurrentTime: (time: number) => void;
    setTimelineTime: (time: number | null) => void;
    setScrubbing: (scrubbing: boolean) => void;
    setDuration: (duration: number) => void;
    setVideoAspect: (videoAspect: string) => void;
    setBuffering: (buffering: boolean) => void;
    setParticipants: (participants: Participant[]) => void;
    setSyncLink: (link: string | null) => void;
    setSyncState: (state: ReceivedSyncState | null) => void;
    setConnectionId: (connectionId: string | null) => void;
    setPresenter: (presenter: Participant | null, presenting: boolean) => void;
    setRequester: (requester: Participant | null, requesting: boolean) => void;
}

export const createPlaybackStore = () => createStore<PlaybackState>()((set) => ({
    sourceUrl: null,
    isPlaying: false,
    currentTime: 0,
    timelineTime: null,
    scrubbing: false,
    duration: 0,
    videoAspect: DEFAULT_VIDEO_ASPECT,
    buffering: false,
    participants: [],
    syncLink: null,
    syncState: null,
    // Not crypto.randomUUID: on-premises http is not a secure context.
    screenId: Math.random().toString(36).slice(2),
    connectionId: null,
    presenter: null,
    presenting: false,
    requester: null,
    requesting: false,

    setSourceUrl: (sourceUrl) => set({ sourceUrl }),
    resetSource: () => set({
        sourceUrl: null,
        duration: 0,
        currentTime: 0,
        timelineTime: null,
        isPlaying: false,
        buffering: false,
    }),
    setIsPlaying: (playing) => set({ isPlaying: playing }),
    togglePlay: () => set((s) => ({ isPlaying: !s.isPlaying })),
    setCurrentTime: (time) => set({ currentTime: time }),
    setTimelineTime: (time) => set({ timelineTime: time }),
    setScrubbing: (scrubbing) => set({ scrubbing }),
    setDuration: (duration) => set({ duration }),
    setVideoAspect: (videoAspect) => set({ videoAspect }),
    setBuffering: (buffering) => set({ buffering }),
    setParticipants: (participants) => set({ participants }),
    setSyncLink: (syncLink) => set({ syncLink }),
    setSyncState: (syncState) => set({ syncState }),
    setConnectionId: (connectionId) => set({ connectionId }),
    setPresenter: (presenter, presenting) => set({ presenter, presenting }),
    setRequester: (requester, requesting) => set({ requester, requesting }),
}));

const PlaybackStoreContext = createContext<StoreApi<PlaybackState> | null>(null);

// Each screen gets its own playback state, so the review page and the diff-view never see each other's position or play state.
export function PlaybackStoreProvider({ children }: { children: ReactNode }) {
    const [store] = useState(createPlaybackStore);

    return <PlaybackStoreContext.Provider value={store}>{children}</PlaybackStoreContext.Provider>;
}

export function usePlaybackStoreApi() {
    const store = useContext(PlaybackStoreContext);
    if (!store) throw new Error("usePlaybackStoreApi must be used inside PlaybackStoreProvider");
    return store;
}

export const usePlayback = <T,>(selector: (s: PlaybackState) => T) => useStore(usePlaybackStoreApi(), selector);
