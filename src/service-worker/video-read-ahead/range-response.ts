import type { LoadedRanges } from "./loaded-ranges";
import type { RangeDownload, VideoFile } from "./range-download";
import type { LogVideoEvent } from "./read-ahead-log";

type ResponseOutcome = "complete" | "cancelled" | "errored";

// A response that follows the download waits a moment for every piece, which the log leaves out.
const LONG_WAIT_MS = 200;

export class RangeResponse {
    private currentPosition = 0;
    private deliveredBytes = 0;
    private waitStartTime: number | null = null;
    private waitTimer: ReturnType<typeof setTimeout> | null = null;
    private isWaitLogged = false;

    constructor(
        private readonly loaded: LoadedRanges,
        private readonly download: RangeDownload,
        private readonly onWait: () => void,
        private readonly onEnd: () => void,
        private readonly logEvent: LogVideoEvent = () => undefined,
        private readonly requestId = 0,
    ) {}

    get position(): number {
        return this.currentPosition;
    }

    get waitTime(): number {
        return this.waitStartTime === null ? 0 : Date.now() - this.waitStartTime;
    }

    // start and end are both inclusive, as in a Range header.
    build(file: VideoFile, start: number, end: number): Response {
        return new Response(this.body(start, end), {
            status: 206,
            headers: {
                "Content-Type": file.contentType,
                "Content-Range": `bytes ${start}-${end}/${file.size}`,
                "Content-Length": String(end - start + 1),
                "Accept-Ranges": "bytes",
            },
        });
    }

    private body(start: number, end: number): ReadableStream<Uint8Array> {
        const { loaded, download, onWait, onEnd } = this;
        let position = start;
        let cancelled = false;

        this.currentPosition = start;

        // Not a "bytes" stream: that one detaches the buffers LoadedRanges keeps.
        return new ReadableStream<Uint8Array>({
            pull: async (controller) => {
                while (!cancelled) {
                    const bytes = loaded.read(position);

                    if (bytes) {
                        const rest = end + 1 - position;
                        const part = bytes.length > rest ? bytes.subarray(0, rest) : bytes;

                        this.logWaitEnd();
                        controller.enqueue(part);
                        position += part.length;
                        this.currentPosition = position;
                        this.deliveredBytes += part.length;

                        if (position > end) {
                            controller.close();
                            this.logEnd("complete");
                            onEnd();
                        }

                        return;
                    }

                    // A stopped download ends the response with an error: closing would pass for a complete body.
                    if (download.failure || download.isStopped) {
                        controller.error(new TypeError("the download failed"));
                        this.logEnd("errored");
                        onEnd();

                        return;
                    }

                    this.logWaitStart();
                    onWait();
                    await download.waitProgress();
                }
            },

            cancel: () => {
                cancelled = true;
                this.logEnd("cancelled");
                onEnd();
            },
        });
    }

    private logWaitStart(): void {
        if (this.waitStartTime === null) {
            this.waitStartTime = Date.now();
            this.waitTimer ??= setTimeout(() => this.logLongWait(), LONG_WAIT_MS);
        }
    }

    private logLongWait(): void {
        this.waitTimer = null;

        if (this.waitStartTime === null) {
            return;
        }

        if (this.waitTime < LONG_WAIT_MS) {
            this.waitTimer = setTimeout(() => this.logLongWait(), LONG_WAIT_MS - this.waitTime);

            return;
        }

        this.isWaitLogged = true;
        this.logEvent({ kind: "response-wait-started", request: this.requestId, position: this.currentPosition, waitTime: this.waitTime });
    }

    private logWaitEnd(): void {
        if (this.isWaitLogged) {
            this.logEvent({ kind: "response-wait-ended", request: this.requestId, position: this.currentPosition, waitTime: this.waitTime });
        }

        this.isWaitLogged = false;
        this.waitStartTime = null;
    }

    private logEnd(outcome: ResponseOutcome): void {
        this.logWaitEnd();
        this.logEvent({ kind: "response-ended", request: this.requestId, outcome, deliveredBytes: this.deliveredBytes });

        if (this.waitTimer !== null) {
            clearTimeout(this.waitTimer);
        }
    }
}
