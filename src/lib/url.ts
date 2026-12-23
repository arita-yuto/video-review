// The review page's sync session lives in this query parameter, so a reload stays in it.
export const SYNC_PARAM = "sync";
// The shared link asks before joining, so the click that answers also lets the browser play.
export const JOIN_PARAM = "join";
// A media URL with this query parameter is a list preview, which the service worker does not read ahead.
export const PREVIEW_PARAM = "preview";

// videoUrls holds the currentSrc of every <video> that has a source.
export const VIDEOS_ON_SCREEN = "videos-on-screen";
export type VideosOnScreenMessage = {
    type: typeof VIDEOS_ON_SCREEN;
    videoUrls: string[];
};

// start and end are shares of the video's timeline, 0 to 1.
export type TimelineRange = {
    start: number;
    end: number;
};

// The service worker's answer: videoUrl is a reported currentSrc, ranges the parts of it that are loaded.
export const LOADED_RANGES = "loaded-ranges";
export type LoadedRangesMessage = {
    type: typeof LOADED_RANGES;
    videoUrl: string;
    ranges: TimelineRange[];
};

// logAfter is the sequence of the newest log entry the page holds, -1 for none.
export const ASK_READ_AHEAD_STATE = "ask-read-ahead-state";
export type AskReadAheadStateMessage = {
    type: typeof ASK_READ_AHEAD_STATE;
    logAfter: number;
    // The currentTime of the page's videos in seconds, keyed by currentSrc.
    playbackTimes?: Record<string, number>;
};

// Both "byte-share" and "no-readable-index" scale by byte share: the first until the MP4 index is loaded, the second for good.
export type ReadAheadScale = "mp4-index" | "byte-share" | "no-readable-index";

// Times are seconds on the MP4 index's timeline, positions byte offsets.
export type ReadAheadIndexState = {
    duration: number;
    // The time the asking page stated in playbackTimes with the byte of its sample, null when it stated none.
    playback: { time: number; position: number } | null;
    requestTime: number;
    playerTime: number;
    // null when ReadAheadVideoState.downloadTarget is.
    downloadTargetTime: number | null;
    downloadTime: number;
    // From requestPosition to the end of the bytes loaded from it without a gap.
    loadedAheadTime: number;
};

// One request of the download to the server. Times are milliseconds, speeds bytes per second.
export type ReadAheadDownloadRequest = {
    loadedBytes: number;
    // Since the request was sent.
    runTime: number;
    // loadedBytes over runTime.
    averageSpeed: number;
    // From sending the request to the first byte of its body, null when none has come.
    firstByteTime: number | null;
};

export type ReadAheadVideoState = {
    videoUrl: string;
    // null until the server has stated it.
    fileSize: number | null;
    loadedBytes: number;
    loadedRangeCount: number;
    downloadPosition: number;
    isDownloadRunning: boolean;
    // The request the download runs, null when it does not run.
    downloadRequest: ReadAheadDownloadRequest | null;
    // Bytes per second downloadRequest loaded over about its last 2 seconds, null when downloadRequest is.
    downloadSpeed: number | null;
    // The next byte the newest open response delivers; requestPosition when no response is open.
    playerPosition: number;
    // The first byte at or after playerPosition that is not loaded, else the first in the file; null when all is loaded.
    downloadTarget: number | null;
    // Whether the download runs and downloadPosition is downloadTarget.
    isDownloadOnTarget: boolean;
    // The start of the newest request for the video.
    requestPosition: number;
    // Bytes loaded from requestPosition on without a gap.
    loadedAheadBytes: number;
    // The next byte the newest open response delivers, null when none delivers yet.
    responsePosition: number | null;
    openResponseCount: number;
    // Milliseconds the open response that waits longest has waited for its next byte, 0 when none waits.
    responseWaitTime: number;
    // Whether the asking page reported it in VIDEOS_ON_SCREEN.
    isOnScreen: boolean;
    scale: ReadAheadScale;
    // null unless scale is "mp4-index".
    index: ReadAheadIndexState | null;
};

export type ReadAheadDropReason = "left-screen" | "client-gone" | "cleared";

// The event at which the download was found off its target.
export type ReadAheadRetargetCause = "request" | "response-waits" | "response-ended" | "gap-loaded";

// request numbers the requests of one service worker; positions are byte offsets in the video, times milliseconds.
export type ReadAheadLogEvent =
    | { kind: "worker-started"; instanceId: string; startTime: number }
    | { kind: "report-received"; clientId: string; videoUrls: string[] }
    | { kind: "request-received"; request: number; clientId: string; start: number; end: number | null }
    | { kind: "request-answered"; request: number; answer: "loaded" | "waits"; start: number; downloadPosition: number }
    | { kind: "request-failed"; request: number; status: number | null }
    | { kind: "response-wait-started" | "response-wait-ended"; request: number; position: number; waitTime: number }
    | { kind: "response-ended"; request: number; outcome: "complete" | "cancelled" | "errored"; deliveredBytes: number }
    | { kind: "download-retargeted"; cause: ReadAheadRetargetCause; playerPosition: number; target: number; downloadPosition: number }
    | { kind: "download-started"; position: number }
    | ({ kind: "download-finished" } & ReadAheadDownloadRequest)
    | ({ kind: "download-aborted"; position: number } & ReadAheadDownloadRequest)
    | ({ kind: "download-failed"; status: number | null } & ReadAheadDownloadRequest)
    | { kind: "index-built"; duration: number }
    | { kind: "index-unreadable" }
    | { kind: "video-dropped"; reason: ReadAheadDropReason };

export type ReadAheadLogEntry = {
    sequence: number;
    // Milliseconds since the service worker started.
    time: number;
    videoUrl: string | null;
    event: ReadAheadLogEvent;
};

// instanceId changes when the service worker is replaced or restarted, which loses what it loaded.
// The number changes with the shape, so a page ignores the answer of a worker built before the change.
export const READ_AHEAD_STATE = "read-ahead-state-4";
export type ReadAheadStateMessage = {
    type: typeof READ_AHEAD_STATE;
    instanceId: string;
    startTime: number;
    // Milliseconds since startTime, on the clock of the log entries.
    runTime: number;
    videos: ReadAheadVideoState[];
    logEntries: ReadAheadLogEntry[];
};

// videoUrl null clears every video the service worker holds.
export const CLEAR_READ_AHEAD = "clear-read-ahead";
export type ClearReadAheadMessage = {
    type: typeof CLEAR_READ_AHEAD;
    videoUrl: string | null;
};

export function createVideoSyncLink(baseURL: string, videoId: string): string {
    return `${baseURL}/video-review/review/${videoId}?${SYNC_PARAM}=1`;
}

export function createVideoJoinLink(baseURL: string, videoId: string): string {
    return `${baseURL}/video-review/review/${videoId}?${JOIN_PARAM}=1`;
}

export function createLoginLink(returnPath: string): string {
    return `/login?returnUrl=${encodeURIComponent(returnPath)}`;
}

// Only a page of this app; anything else falls back to the list, so the link cannot send people elsewhere.
export function parseLoginReturnUrl(search: string): string {
    const base = "http://video-review.invalid";
    const url = new URL(new URLSearchParams(search).get("returnUrl") ?? "", base);
    if (url.origin === base && url.pathname.startsWith("/video-review/")) {
        return url.pathname + url.search;
    }
    return "/video-review/review";
}

export function createVideoCommentLink(baseURL: string, videoId: string | null, commentId: string | null): string | null {
    if (videoId === null) {
        return null;
    }
    if (commentId === null) {
        return null;
    }
    return `${baseURL}/video-review/review/${videoId}?comment=${commentId}`
}

export function createVideoTimeLink(baseURL: string, videoId: string | null, time: number, revisionId?: string): string | null {
    if (videoId === null) {
        return null;
    }
    const revision = revisionId ? `&revision=${revisionId}` : "";
    return `${baseURL}/video-review/review/${videoId}?t=${time}${revision}`
}

// template is the General settings' URL scheme, passed in because the server and the client read it from different places.
export function createOpenSceneLink(template: string | null | undefined, scenePath: string, videoId: string): string | null {
    if (!template) {
        return null;
    }
    const filled = template.replace("{videoId}", videoId);
    if (filled.includes("{scenePath}")) {
        return filled.replace("{scenePath}", scenePath);
    }
    const sep = filled.endsWith("/") ? "" : "/";
    return `${filled}${sep}${scenePath}`;
}

export function createVideoEventLink(baseURL: string, videoId: string | null, videoRevId: string | null, eventId: string | null): string | null {
    if (videoId === null || videoRevId === null || eventId === null) {
        return null;
    }
    return `${baseURL}/video-review/review/${videoId}?revision=${videoRevId}&event=${eventId}`;
}

export function createDocsLink(page: string, locale: string): string {
    // The docs have no Korean pages, so every locale but ja reads the English ones.
    const prefix = locale === "ja" ? "ja/" : "";
    return `https://arita-yuto.github.io/video-review/${prefix}${page}/`;
}
