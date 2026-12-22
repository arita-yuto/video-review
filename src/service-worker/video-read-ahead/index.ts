import { PREVIEW_PARAM } from "../../lib/url";
import type { WorkerService } from "../worker-service";
import { LoadedRanges } from "./loaded-ranges";
import { RangeDownload, type DownloadFailure } from "./range-download";
import { RangeResponse } from "./range-response";

type Video = {
    loaded: LoadedRanges;
    download: RangeDownload;
    // Requests whose response has not ended, in the order they arrived.
    openRequests: Request[];
};

type RequestRange = {
    start: number;
    end: number | null;
};

export class VideoReadAhead implements WorkerService {
    private readonly videos = new Map<string, Video>();

    constructor(private readonly origin: string) {}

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

    async respond(request: Request): Promise<Response> {
        const range = this.requestRange(request);

        if (!range) {
            return fetch(request);
        }

        const video = this.video(request.url);
        const { loaded, download } = video;

        // movesDownload does not look at the size, so a start beyond it is answered before the download moves.
        if (download.file && range.start >= download.file.size) {
            return this.unsatisfiableResponse(download.file.size);
        }

        const closeRequest = () => {
            video.openRequests = video.openRequests.filter((open) => open !== request);

            // The response that leads from now on may be waiting already.
            download.notifyProgress();
        };

        video.openRequests.push(request);

        if (this.needsDownloadAt(video, range.start)) {
            await download.move(range.start);
        }

        while (!download.file && !download.failure) {
            await download.waitProgress();
        }

        if (download.failure || !download.file) {
            closeRequest();

            return this.failureResponse(download.failure, request);
        }

        const file = download.file;

        if (range.start >= file.size) {
            closeRequest();

            return this.unsatisfiableResponse(file.size);
        }

        const end = Math.min(range.end ?? file.size - 1, file.size - 1);

        const leadDownload = (position: number) => {
            // Only the newest open response leads: two waiting responses would otherwise abort each other's download.
            if (video.openRequests.at(-1) === request && this.needsDownloadAt(video, position)) {
                void download.move(position);
            }
        };

        return new RangeResponse(loaded, download, leadDownload, closeRequest).build(file, range.start, end);
    }

    private needsDownloadAt({ loaded, download }: Video, position: number): boolean {
        if (download.isRunning) {
            return loaded.movesDownload(position, download.position);
        }

        return download.file === null || !loaded.isAllLoaded(download.file.size);
    }

    private video(url: string): Video {
        let video = this.videos.get(url);

        if (!video) {
            const loaded = new LoadedRanges();

            video = { loaded, download: new RangeDownload(url, loaded), openRequests: [] };
            this.videos.set(url, video);
        }

        return video;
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
