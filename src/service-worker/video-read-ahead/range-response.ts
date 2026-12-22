import type { LoadedRanges } from "./loaded-ranges";
import type { RangeDownload, VideoFile } from "./range-download";

export class RangeResponse {
    constructor(
        private readonly loaded: LoadedRanges,
        private readonly download: RangeDownload,
        private readonly onWait: (position: number) => void,
        private readonly onEnd: () => void,
    ) {}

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

        // Not a "bytes" stream: that one detaches the buffers LoadedRanges keeps.
        return new ReadableStream<Uint8Array>({
            async pull(controller) {
                while (!cancelled) {
                    const bytes = loaded.read(position);

                    if (bytes) {
                        const rest = end + 1 - position;
                        const part = bytes.length > rest ? bytes.subarray(0, rest) : bytes;

                        controller.enqueue(part);
                        position += part.length;

                        if (position > end) {
                            controller.close();
                            onEnd();
                        }

                        return;
                    }

                    if (download.failure) {
                        controller.error(new TypeError("the download failed"));
                        onEnd();

                        return;
                    }

                    onWait(position);
                    await download.waitProgress();
                }
            },

            cancel() {
                cancelled = true;
                onEnd();
            },
        });
    }
}
