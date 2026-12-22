import type { LoadedRanges } from "./loaded-ranges";

export type VideoFile = {
    size: number;
    contentType: string;
};

export type DownloadFailure = {
    // null when no status reached us: a network error or a body that broke off.
    status: number | null;
};

export class RangeDownload {
    private knownFile: VideoFile | null = null;
    private lastFailure: DownloadFailure | null = null;
    private currentPosition = 0;
    private abortController: AbortController | null = null;
    private progressWaiters: (() => void)[] = [];

    constructor(
        private readonly url: string,
        private readonly loaded: LoadedRanges,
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

    // Resolves when the server has answered the request at the new position, or the download failed.
    move(position: number): Promise<void> {
        this.abortController?.abort();

        const abortController = new AbortController();
        const answered = this.waitProgress();

        this.abortController = abortController;
        this.lastFailure = null;
        this.currentPosition = position;
        void this.run(position, abortController.signal);

        return answered;
    }

    waitProgress(): Promise<void> {
        return new Promise((resolve) => this.progressWaiters.push(resolve));
    }

    private async run(start: number, signal: AbortSignal): Promise<void> {
        let gap = this.knownFile ? this.loaded.nextGap(start, this.knownFile.size) : start;

        while (gap !== null) {
            const end = await this.downloadGap(gap, signal);

            if (signal.aborted) {
                return;
            }

            gap = end !== null && this.knownFile ? this.loaded.nextGap(end, this.knownFile.size) : null;
        }

        this.abortController = null;
        this.notifyProgress();
    }

    private async downloadGap(start: number, signal: AbortSignal): Promise<number | null> {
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
                position += value.length;
                this.currentPosition = position;
                this.notifyProgress();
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
