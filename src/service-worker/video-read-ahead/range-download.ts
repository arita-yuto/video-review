import type { ReadAheadDownloadRequest } from "../../lib/url";
import type { LoadedRanges } from "./loaded-ranges";
import type { LogVideoEvent } from "./read-ahead-log";

export type VideoFile = {
    size: number;
    contentType: string;
};

export type DownloadFailure = {
    // null when no status reached us: a network error or a body that broke off.
    status: number | null;
};

const SPEED_WINDOW_MS = 2000;
const SPEED_SLICE_MS = 250;
const SPEED_SLICE_COUNT = SPEED_WINDOW_MS / SPEED_SLICE_MS;

// Measures one request to the server; times are milliseconds since the request was sent.
class DownloadRequest {
    private readonly startTime = performance.now();
    // Slice n covers SPEED_SLICE_MS from n * SPEED_SLICE_MS and is at n % SPEED_SLICE_COUNT.
    private readonly sliceBytes = new Array<number>(SPEED_SLICE_COUNT).fill(0);
    private newestSlice = 0;
    private loadedBytes = 0;
    private firstByteTime: number | null = null;

    load(byteCount: number): void {
        const runTime = performance.now() - this.startTime;
        const slice = Math.floor(runTime / SPEED_SLICE_MS);

        for (let passed = Math.max(this.newestSlice, slice - SPEED_SLICE_COUNT) + 1; passed <= slice; passed++) {
            this.sliceBytes[passed % SPEED_SLICE_COUNT] = 0;
        }

        this.newestSlice = slice;
        this.sliceBytes[slice % SPEED_SLICE_COUNT] += byteCount;
        this.loadedBytes += byteCount;
        this.firstByteTime ??= runTime;
    }

    get summary(): ReadAheadDownloadRequest {
        const runTime = performance.now() - this.startTime;

        return {
            loadedBytes: this.loadedBytes,
            runTime,
            averageSpeed: this.bytesPerSecond(this.loadedBytes, runTime),
            firstByteTime: this.firstByteTime,
        };
    }

    // The window starts with its oldest slice, so it covers the last SPEED_WINDOW_MS less up to one slice.
    get recentSpeed(): number {
        const runTime = performance.now() - this.startTime;
        const oldestSlice = Math.max(0, Math.floor(runTime / SPEED_SLICE_MS) - SPEED_SLICE_COUNT + 1);
        let windowBytes = 0;

        for (let slice = oldestSlice; slice <= this.newestSlice; slice++) {
            windowBytes += this.sliceBytes[slice % SPEED_SLICE_COUNT];
        }

        return this.bytesPerSecond(windowBytes, runTime - oldestSlice * SPEED_SLICE_MS);
    }

    private bytesPerSecond(byteCount: number, time: number): number {
        return time > 0 ? (byteCount * 1000) / time : 0;
    }
}

export class RangeDownload {
    private knownFile: VideoFile | null = null;
    private lastFailure: DownloadFailure | null = null;
    private currentPosition = 0;
    private abortController: AbortController | null = null;
    private runningRequest: DownloadRequest | null = null;
    private stopped = false;
    private progressWaiters: (() => void)[] = [];

    constructor(
        private readonly url: string,
        private readonly loaded: LoadedRanges,
        // Where the download goes on when it reaches loaded bytes; null ends it.
        private readonly nextTarget: () => number | null,
        private readonly onLoad: () => void = () => undefined,
        private readonly logEvent: LogVideoEvent = () => undefined,
    ) {}

    get file(): VideoFile | null {
        return this.knownFile;
    }

    get failure(): DownloadFailure | null {
        return this.lastFailure;
    }

    get position(): number {
        return this.currentPosition;
    }

    get isRunning(): boolean {
        return this.abortController !== null;
    }

    get isStopped(): boolean {
        return this.stopped;
    }

    // null when the download does not run.
    get request(): ReadAheadDownloadRequest | null {
        return this.runningRequest?.summary ?? null;
    }

    // Bytes per second the running request loaded over the last SPEED_WINDOW_MS, null when the download does not run.
    get recentSpeed(): number | null {
        return this.runningRequest?.recentSpeed ?? null;
    }

    // Resolves when the server has answered the request at the new position, or the download failed.
    move(position: number): Promise<void> {
        if (this.stopped) {
            return Promise.resolve();
        }

        this.abort();

        const abortController = new AbortController();
        const answered = this.waitProgress();

        this.abortController = abortController;
        this.lastFailure = null;
        this.currentPosition = position;
        void this.run(position, abortController.signal);

        return answered;
    }

    // For good: a later move does not start it again.
    stop(): void {
        this.stopped = true;
        this.abort();
        this.abortController = null;
        this.runningRequest = null;
        this.notifyProgress();
    }

    waitProgress(): Promise<void> {
        return new Promise((resolve) => this.progressWaiters.push(resolve));
    }

    private abort(): void {
        if (this.abortController && this.runningRequest) {
            this.logEvent({ kind: "download-aborted", position: this.currentPosition, ...this.runningRequest.summary });
            this.abortController.abort();
        }
    }

    private async run(start: number, signal: AbortSignal): Promise<void> {
        let gap: number | null = start;

        while (gap !== null) {
            const request = new DownloadRequest();

            this.runningRequest = request;
            this.logEvent({ kind: "download-started", position: gap });

            const end = await this.downloadGap(gap, request, signal);

            if (signal.aborted) {
                return;
            }

            if (end === null) {
                this.logEvent({ kind: "download-failed", status: this.lastFailure?.status ?? null, ...request.summary });
            } else {
                this.logEvent({ kind: "download-finished", ...request.summary });
            }

            gap = end === null ? null : this.nextTarget();
        }

        this.abortController = null;
        this.runningRequest = null;
        this.notifyProgress();
    }

    private async downloadGap(start: number, request: DownloadRequest, signal: AbortSignal): Promise<number | null> {
        let position = start;

        this.currentPosition = position;

        try {
            const response = await fetch(this.url, {
                credentials: "same-origin",
                headers: { Range: `bytes=${position}-` },
                signal,
            });

            if (signal.aborted) {
                return null;
            }

            // The server states the file size only in Content-Range.
            const size = /\/(\d+)$/.exec(response.headers.get("Content-Range") ?? "");

            if (response.status !== 206 || !response.body || !size) {
                response.body?.cancel().catch(() => undefined);
                this.lastFailure = { status: response.status };

                return null;
            }

            this.knownFile = {
                size: Number(size[1]),
                contentType: response.headers.get("Content-Type") ?? "application/octet-stream",
            };
            this.notifyProgress();

            const reader = response.body.getReader();

            while (!this.loaded.isLoaded(position)) {
                const { done, value } = await reader.read();

                if (signal.aborted || done) {
                    break;
                }

                this.loaded.add(position, value);
                request.load(value.length);
                position += value.length;
                this.currentPosition = position;
                this.notifyProgress();
                this.onLoad();
            }

            reader.cancel().catch(() => undefined);
        } catch {
            if (!signal.aborted) {
                this.lastFailure = { status: null };
            }

            return null;
        }

        // A body that ends without a byte would be requested again forever.
        if (position === start && !signal.aborted) {
            this.lastFailure = { status: null };

            return null;
        }

        return position;
    }

    notifyProgress(): void {
        const waiters = this.progressWaiters;

        this.progressWaiters = [];

        for (const resolve of waiters) {
            resolve();
        }
    }
}
