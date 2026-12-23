import {
    ASK_READ_AHEAD_STATE,
    CLEAR_READ_AHEAD,
    LOADED_RANGES,
    PREVIEW_PARAM,
    READ_AHEAD_STATE,
    VIDEOS_ON_SCREEN,
    type AskReadAheadStateMessage,
    type ClearReadAheadMessage,
    type LoadedRangesMessage,
    type ReadAheadDropReason,
    type ReadAheadIndexState,
    type ReadAheadRetargetCause,
    type ReadAheadScale,
    type ReadAheadStateMessage,
    type VideosOnScreenMessage,
} from "../../lib/url";
import type { WorkerService } from "../worker-service";
import { ClientVideos, REQUEST_GRACE_MS } from "./client-videos";
import { LoadedRanges } from "./loaded-ranges";
import { RangeDownload, type DownloadFailure } from "./range-download";
import { RangeResponse } from "./range-response";
import { ReadAheadLog, type LogVideoEvent } from "./read-ahead-log";
import { locateMoov, Mp4Index, type MoovSearch } from "./mp4-index";
import { ByteShareScale, Mp4IndexScale, type TimelineScale } from "./timeline-scale";

type Video = {
    loaded: LoadedRanges;
    download: RangeDownload;
    // Requests whose response has not ended, in the order they arrived.
    openRequests: Request[];
    responses: Map<Request, RangeResponse>;
    requestPosition: number;
    // unloaded names the byte the search reads next; absent also stands for a moov box that Mp4Index cannot parse.
    moovSearch: MoovSearch;
    index: Mp4Index | null;
    timelineScale: TimelineScale;
    logEvent: LogVideoEvent;
    // Set while a post of the loaded ranges is due.
    postTimer: ReturnType<typeof setTimeout> | null;
    lastPostTime: number;
};

type RequestRange = {
    start: number;
    end: number | null;
};

type DownloadTarget = {
    playerPosition: number;
    // null when every byte is loaded.
    target: number | null;
    isOnTarget: boolean;
};

export class VideoReadAhead implements WorkerService {
    private readonly videos = new Map<string, Video>();
    private readonly clientVideos = new ClientVideos();
    private readonly log = new ReadAheadLog();
    private requestCount = 0;

    // Without listLiveClients no client is taken as gone; without postToClient no page hears what is loaded.
    constructor(
        private readonly origin: string,
        private readonly listLiveClients: (() => Promise<string[]>) | null = null,
        private readonly postToClient: ((clientId: string, message: LoadedRangesMessage | ReadAheadStateMessage) => void) | null = null,
    ) {}

    handles(request: Request): boolean {
        const url = new URL(request.url);
        const path = url.pathname.toLowerCase();

        // The server answers a Range request only for .mp4.
        const isVideo = path.startsWith("/api/v1/media/local/") && path.endsWith(".mp4");

        const isPreview = url.searchParams.has(PREVIEW_PARAM);

        return (
            request.method === "GET" &&
            url.origin === this.origin &&
            isVideo &&
            !isPreview &&
            this.requestRange(request) !== null
        );
    }

    async respond(request: Request, clientId = ""): Promise<Response> {
        const range = this.requestRange(request);

        if (!range) {
            return fetch(request);
        }

        const requestId = this.requestCount++;

        this.log.add(request.url, { kind: "request-received", request: requestId, clientId, start: range.start, end: range.end });
        this.clientVideos.request(clientId, request.url, Date.now());
        this.dropUnkeptVideos("left-screen");

        const video = this.video(request.url);
        const { loaded, download, logEvent } = video;

        video.requestPosition = range.start;

        if (download.file && range.start >= download.file.size) {
            logEvent({ kind: "request-failed", request: requestId, status: 416 });

            return this.unsatisfiableResponse(download.file.size);
        }

        const closeRequest = () => {
            video.openRequests = video.openRequests.filter((open) => open !== request);
            video.responses.delete(request);

            // A failed download starts again only for a request.
            if (!download.failure) {
                void this.retargetDownload(video, "response-ended");
            }
        };

        video.openRequests.push(request);

        const isStartLoaded = loaded.isLoaded(range.start);
        // Loaded bytes beside a running download are answered without waiting for the server.
        const answersAtOnce = isStartLoaded && download.isRunning;

        logEvent({ kind: "request-answered", request: requestId, answer: isStartLoaded ? "loaded" : "waits", start: range.start, downloadPosition: download.position });

        const move = this.retargetDownload(video, "request");

        if (move && !answersAtOnce) {
            await move;
        }

        while (!download.file && !download.failure && !download.isStopped) {
            await download.waitProgress();
        }

        if (download.failure || !download.file || download.isStopped) {
            closeRequest();
            logEvent({ kind: "request-failed", request: requestId, status: download.failure?.status ?? null });

            return this.failureResponse(download.failure, request);
        }

        const file = download.file;

        if (range.start >= file.size) {
            closeRequest();
            logEvent({ kind: "request-failed", request: requestId, status: 416 });

            return this.unsatisfiableResponse(file.size);
        }

        const end = Math.min(range.end ?? file.size - 1, file.size - 1);

        const retargetDownload = () => void this.retargetDownload(video, "response-waits");

        const response = new RangeResponse(loaded, download, retargetDownload, closeRequest, logEvent, requestId);

        video.responses.set(request, response);

        return response.build(file, range.start, end);
    }

    async receive(message: unknown, clientId: string): Promise<void> {
        // Returns before the drops below, so a page that only watches changes nothing.
        if (this.isAskReadAheadState(message)) {
            this.postToClient?.(clientId, this.readAheadState(clientId, message));

            return;
        }

        if (this.isClearReadAhead(message)) {
            this.dropClearedVideos(message.videoUrl);

            return;
        }

        if (this.isVideosOnScreen(message)) {
            this.log.add(null, { kind: "report-received", clientId, videoUrls: message.videoUrls });
            this.clientVideos.report(clientId, message.videoUrls);

            // Without waiting for the next loaded byte, and with no ranges for a video this worker does not hold.
            for (const videoUrl of message.videoUrls) {
                this.postLoadedRanges(videoUrl, [clientId]);
            }
        }

        this.dropUnkeptVideos("left-screen");

        await this.releaseGoneClients(clientId);
        this.dropUnkeptVideos("client-gone");

        // No event follows the end of a request's grace period.
        setTimeout(() => this.dropUnkeptVideos("left-screen"), REQUEST_GRACE_MS);
    }

    // Only the newest open response counts as the player: two responses would otherwise move the download away from each other.
    private downloadTarget({ loaded, download, openRequests, responses, requestPosition }: Video): DownloadTarget {
        const leadingRequest = openRequests.at(-1);
        const playerPosition = (leadingRequest && responses.get(leadingRequest)?.position) ?? requestPosition;
        const target = download.file ? loaded.nextGap(playerPosition, download.file.size) : playerPosition;

        return { playerPosition, target, isOnTarget: download.isRunning && download.position === target };
    }

    // Returns the move, or null when the download stays as it is.
    private retargetDownload(video: Video, cause: ReadAheadRetargetCause): Promise<void> | null {
        const { download, logEvent } = video;
        const { playerPosition, target, isOnTarget } = this.downloadTarget(video);

        if (target === null || isOnTarget || download.isStopped) {
            return null;
        }

        logEvent({ kind: "download-retargeted", cause, playerPosition, target, downloadPosition: download.position });

        return download.move(target);
    }

    private continueDownload(video: Video): number | null {
        const { playerPosition, target } = this.downloadTarget(video);

        if (target !== null) {
            video.logEvent({ kind: "download-retargeted", cause: "gap-loaded", playerPosition, target, downloadPosition: video.download.position });
        }

        return target;
    }

    private isVideosOnScreen(message: unknown): message is VideosOnScreenMessage {
        const { type, videoUrls } = (message ?? {}) as Partial<VideosOnScreenMessage>;

        return (
            type === VIDEOS_ON_SCREEN &&
            Array.isArray(videoUrls) &&
            videoUrls.every((videoUrl) => typeof videoUrl === "string")
        );
    }

    private isAskReadAheadState(message: unknown): message is AskReadAheadStateMessage {
        const { type, logAfter, playbackTimes } = (message ?? {}) as Partial<AskReadAheadStateMessage>;

        return (
            type === ASK_READ_AHEAD_STATE &&
            typeof logAfter === "number" &&
            (playbackTimes === undefined || (typeof playbackTimes === "object" && playbackTimes !== null))
        );
    }

    private isClearReadAhead(message: unknown): message is ClearReadAheadMessage {
        const { type, videoUrl } = (message ?? {}) as Partial<ClearReadAheadMessage>;

        return type === CLEAR_READ_AHEAD && (videoUrl === null || typeof videoUrl === "string");
    }

    private readAheadState(clientId: string, { logAfter, playbackTimes = {} }: AskReadAheadStateMessage): ReadAheadStateMessage {
        const { instanceId, startTime } = this.log;

        const videos = [...this.videos].map(([videoUrl, video]) => {
            const { loaded, download, openRequests, responses, requestPosition } = video;
            const { playerPosition, target, isOnTarget } = this.downloadTarget(video);
            const byteRanges = loaded.byteRanges();
            const requestRange = byteRanges.find(({ start, end }) => start <= requestPosition && requestPosition < end);
            const newestRequest = openRequests.at(-1);
            const newestResponse = newestRequest ? responses.get(newestRequest) : undefined;
            const loadedAheadEnd = requestRange?.end ?? requestPosition;

            return {
                videoUrl,
                fileSize: download.file?.size ?? null,
                loadedBytes: byteRanges.reduce((total, { start, end }) => total + end - start, 0),
                loadedRangeCount: byteRanges.length,
                downloadPosition: download.position,
                isDownloadRunning: download.isRunning,
                downloadRequest: download.request,
                downloadSpeed: download.recentSpeed,
                playerPosition,
                downloadTarget: target,
                isDownloadOnTarget: isOnTarget,
                requestPosition,
                loadedAheadBytes: loadedAheadEnd - requestPosition,
                responsePosition: newestResponse?.position ?? null,
                openResponseCount: openRequests.length,
                responseWaitTime: Math.max(0, ...[...responses.values()].map((response) => response.waitTime)),
                isOnScreen: this.clientVideos.onScreenClientIds(videoUrl).includes(clientId),
                scale: this.scale(video),
                index: this.indexState(video, playerPosition, target, loadedAheadEnd, playbackTimes[videoUrl]),
            };
        });

        return {
            type: READ_AHEAD_STATE,
            instanceId,
            startTime,
            runTime: Date.now() - startTime,
            videos,
            logEntries: this.log.entriesAfter(logAfter),
        };
    }

    private scale({ index, moovSearch }: Video): ReadAheadScale {
        if (index) {
            return "mp4-index";
        }

        return moovSearch.state === "absent" ? "no-readable-index" : "byte-share";
    }

    private indexState(
        { index, download, requestPosition }: Video,
        playerPosition: number,
        downloadTarget: number | null,
        loadedAheadEnd: number,
        playbackTime: unknown,
    ): ReadAheadIndexState | null {
        if (!index) {
            return null;
        }

        const requestTime = index.timeAt(requestPosition);

        return {
            duration: index.duration,
            playback: typeof playbackTime === "number" ? { time: playbackTime, position: index.byteAt(playbackTime) } : null,
            requestTime,
            playerTime: index.timeAt(playerPosition),
            downloadTargetTime: downloadTarget === null ? null : index.timeAt(downloadTarget),
            downloadTime: index.timeAt(download.position),
            loadedAheadTime: index.timeAt(loadedAheadEnd) - requestTime,
        };
    }

    private readIndex(videoUrl: string): void {
        const video = this.videos.get(videoUrl);
        const file = video?.download.file;

        if (!video || !file || video.index || video.moovSearch.state === "absent") {
            return;
        }

        const { loaded, logEvent } = video;

        if (video.moovSearch.state === "unloaded") {
            if (!loaded.isLoaded(video.moovSearch.position)) {
                return;
            }

            video.moovSearch = locateMoov((position, length) => loaded.readExact(position, length), file.size);
        }

        if (video.moovSearch.state === "found") {
            const { start, end } = video.moovSearch.range;
            const moov = loaded.readExact(start, end - start);

            if (!moov) {
                return;
            }

            video.index = this.parseIndex(moov);

            if (!video.index) {
                video.moovSearch = { state: "absent" };
            }
        }

        if (video.index) {
            video.timelineScale = new Mp4IndexScale(video.index);
            logEvent({ kind: "index-built", duration: video.index.duration });
        } else if (video.moovSearch.state === "absent") {
            logEvent({ kind: "index-unreadable" });
        }
    }

    private parseIndex(moov: Uint8Array): Mp4Index | null {
        // Called from the download's read loop, where a throw counts as a failed download.
        try {
            return Mp4Index.parse(moov);
        } catch {
            return null;
        }
    }

    private async releaseGoneClients(senderClientId: string): Promise<void> {
        if (!this.listLiveClients) {
            return;
        }

        // A client first seen while the list is awaited may be missing from it.
        const knownClientIds = this.clientVideos.clientIds;
        // A request without a client id cannot be matched with a live client, so "" is never taken as gone.
        const liveClientIds = new Set([...(await this.listLiveClients()), senderClientId, ""]);

        this.clientVideos.release(knownClientIds.filter((clientId) => !liveClientIds.has(clientId)));
    }

    private dropUnkeptVideos(reason: ReadAheadDropReason): void {
        const now = Date.now();

        for (const [videoUrl, video] of this.videos) {
            if (!this.clientVideos.isKept(videoUrl, now)) {
                this.dropVideo(videoUrl, video, reason);
            }
        }
    }

    private dropClearedVideos(clearedUrl: string | null): void {
        for (const [videoUrl, video] of this.videos) {
            if (clearedUrl === null || clearedUrl === videoUrl) {
                this.dropVideo(videoUrl, video, "cleared");
                this.postLoadedRanges(videoUrl, this.clientVideos.onScreenClientIds(videoUrl));
            }
        }
    }

    private dropVideo(videoUrl: string, video: Video, reason: ReadAheadDropReason): void {
        video.logEvent({ kind: "video-dropped", reason });
        this.videos.delete(videoUrl);
        video.download.stop();
        video.loaded.clear();

        if (video.postTimer !== null) {
            clearTimeout(video.postTimer);
        }
    }

    private video(url: string): Video {
        let video = this.videos.get(url);

        if (!video) {
            const loaded = new LoadedRanges();
            const logEvent: LogVideoEvent = (event) => this.log.add(url, event);

            const onLoad = () => {
                this.readIndex(url);
                this.scheduleLoadedRangesPost(url);
            };

            const created: Video = {
                loaded,
                download: new RangeDownload(url, loaded, () => this.continueDownload(created), onLoad, logEvent),
                openRequests: [],
                responses: new Map(),
                requestPosition: 0,
                moovSearch: { state: "unloaded", position: 0 },
                index: null,
                timelineScale: new ByteShareScale(),
                logEvent,
                postTimer: null,
                lastPostTime: 0,
            };

            video = created;
            this.videos.set(url, video);
        }

        return video;
    }

    private scheduleLoadedRangesPost(videoUrl: string): void {
        // A page draws these on its seek bar, where a few steps a second read as steady growth.
        const POST_INTERVAL_MS = 250;
        const video = this.videos.get(videoUrl);

        if (!this.postToClient || !video || video.postTimer !== null) {
            return;
        }

        // A timer rather than a skipped post, so the state after the last loaded byte is posted too.
        video.postTimer = setTimeout(
            () => {
                video.postTimer = null;
                video.lastPostTime = Date.now();
                this.postLoadedRanges(videoUrl, this.clientVideos.onScreenClientIds(videoUrl));
            },
            Math.max(0, video.lastPostTime + POST_INTERVAL_MS - Date.now()),
        );
    }

    private postLoadedRanges(videoUrl: string, clientIds: string[]): void {
        const video = this.videos.get(videoUrl);
        const file = video?.download.file;

        if (!this.postToClient) {
            return;
        }

        const message: LoadedRangesMessage = {
            type: LOADED_RANGES,
            videoUrl,
            ranges: video && file ? video.timelineScale.timelineRanges(video.loaded.byteRanges(), file.size) : [],
        };

        for (const clientId of clientIds) {
            this.postToClient(clientId, message);
        }
    }

    private requestRange(request: Request): RequestRange | null {
        const match = /^bytes=(\d+)-(\d*)$/.exec(request.headers.get("Range") ?? "");

        if (!match) {
            return null;
        }

        const start = Number(match[1]);
        const end = match[2] === "" ? null : Number(match[2]);

        if (end !== null && end < start) {
            return null;
        }

        return { start, end };
    }

    private unsatisfiableResponse(size: number): Response {
        return new Response(null, { status: 416, headers: { "Content-Range": `bytes */${size}` } });
    }

    private failureResponse(failure: DownloadFailure | null, request: Request): Response | Promise<Response> {
        if (!failure || failure.status === null) {
            return Response.error();
        }

        if (failure.status >= 400) {
            return new Response(null, { status: failure.status });
        }

        // The server answered without a usable range, so no answer for this file comes from loaded bytes.
        return fetch(request);
    }
}
