import { afterEach, describe, expect, it, onTestFinished, vi } from "vitest";
import { VIDEOS_ON_SCREEN } from "@/lib/url";
import { VideoReadAhead } from "@/service-worker/video-read-ahead";

const MIB = 1024 * 1024;
const SIZE = 16 * MIB;
const ORIGIN = "https://app.test";
const VIDEO_URL = `${ORIGIN}/api/v1/media/local/videos/a.mp4`;
const HANG_TIMEOUT_MS = 2000;

const source = Buffer.alloc(SIZE);

for (let i = 0; i < SIZE; i++) {
    source[i] = (i * 31 + (i >> 8)) & 0xff;
}

type Server = {
    status: number;
    hangAfterBytes: number | null;
    ranges: string[];
    sentBytes: number;
};

function startServer(): Server {
    const server: Server = { status: 206, hangAfterBytes: null, ranges: [], sentBytes: 0 };

    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
        const range = new Headers(init.headers).get("Range") ?? "";
        const signal = init.signal ?? new AbortController().signal;
        const start = Number(/^bytes=(\d+)-$/.exec(range)?.[1]);
        let position = start;

        server.ranges.push(range);

        if (server.status !== 206) {
            return new Response(null, { status: server.status });
        }

        const body = new ReadableStream<Uint8Array>(
            {
                async pull(controller) {
                    if (server.hangAfterBytes !== null && position - start >= server.hangAfterBytes && !signal.aborted) {
                        await new Promise((resolve) => signal.addEventListener("abort", resolve, { once: true }));
                    }

                    if (signal.aborted) {
                        controller.error(new DOMException("aborted", "AbortError"));
                    } else if (position >= SIZE) {
                        controller.close();
                    } else {
                        const chunk = new Uint8Array(source.subarray(position, Math.min(position + MIB, SIZE)));

                        position += chunk.length;
                        server.sentBytes += chunk.length;
                        controller.enqueue(chunk);
                    }
                },
            },
            { highWaterMark: 0 },
        );

        return new Response(body, {
            status: 206,
            headers: { "Content-Range": `bytes ${start}-${SIZE - 1}/${SIZE}`, "Content-Type": "video/mp4" },
        });
    });

    return server;
}

function rangeRequest(range: string, videoUrl = VIDEO_URL): Request {
    return new Request(videoUrl, { headers: { Range: range } });
}

async function open(
    readAhead: VideoReadAhead,
    range: string,
    videoUrl = VIDEO_URL,
    clientId = "",
): Promise<ReadableStreamDefaultReader<Uint8Array>> {
    const response = await readAhead.respond(rangeRequest(range, videoUrl), clientId);

    expect(response.status).toBe(206);

    return response.body!.getReader();
}

// Reads until at least byteCount bytes have arrived, or the response ends.
async function read(reader: ReadableStreamDefaultReader<Uint8Array>, byteCount: number): Promise<Buffer> {
    const parts: Uint8Array[] = [];
    let length = 0;

    while (length < byteCount) {
        const { done, value } = await reader.read();

        if (done) {
            break;
        }

        parts.push(value);
        length += value.length;
    }

    return Buffer.concat(parts);
}

function expectSourceBytes(bytes: Buffer, start: number, length: number): void {
    expect(bytes.length).toBe(length);
    expect(bytes.equals(source.subarray(start, start + length))).toBe(true);
}

// Leaves the timers the fake server's streams run on real.
function useFakeTime(): void {
    vi.useFakeTimers({ toFake: ["Date", "setTimeout", "clearTimeout"] });
    onTestFinished(() => {
        vi.useRealTimers();
    });
}

describe("VideoReadAhead", () => {
    afterEach(() => {
        vi.unstubAllGlobals();
    });

    it("answers a range from loaded bytes with exactly those bytes and the matching Content-Range, without asking the server again", async () => {
        const server = startServer();
        const readAhead = new VideoReadAhead(ORIGIN);

        const whole = await read(await open(readAhead, "bytes=0-"), SIZE);

        expect(whole.length).toBe(SIZE);

        const fetchCount = server.ranges.length;
        const response = await readAhead.respond(rangeRequest("bytes=1500000-2600000"));
        const bytes = Buffer.from(await response.arrayBuffer());

        expect(response.status).toBe(206);
        expect(response.headers.get("Content-Range")).toBe(`bytes 1500000-2600000/${SIZE}`);
        expectSourceBytes(bytes, 1500000, 1100001);
        expect(server.ranges.length).toBe(fetchCount);
    });

    it("keeps a response moving when it plays from loaded bytes into a gap the download has left", { timeout: HANG_TIMEOUT_MS }, async () => {
        const server = startServer();
        const readAhead = new VideoReadAhead(ORIGIN);

        server.hangAfterBytes = 4 * MIB;

        const fromStart = await open(readAhead, "bytes=0-");

        await read(fromStart, 3 * MIB);
        await fromStart.cancel();

        const afterSeek = await open(readAhead, `bytes=${8 * MIB}-`);

        await read(afterSeek, 1);
        await afterSeek.cancel();

        const intoGap = await open(readAhead, `bytes=${3 * MIB}-`);
        const bytes = await read(intoGap, 2 * MIB);

        await intoGap.cancel();

        expect(bytes.length).toBeGreaterThanOrEqual(2 * MIB);
        expectSourceBytes(bytes, 3 * MIB, bytes.length);
    });

    it("lets an earlier response read on after a short later request has finished", { timeout: HANG_TIMEOUT_MS }, async () => {
        const server = startServer();
        const readAhead = new VideoReadAhead(ORIGIN);

        server.hangAfterBytes = 4 * MIB;

        const earlier = await open(readAhead, "bytes=0-");
        const firstPart = await read(earlier, 2 * MIB);

        const later = await open(readAhead, `bytes=${10 * MIB}-${11 * MIB - 1}`);

        expectSourceBytes(await read(later, SIZE), 10 * MIB, MIB);

        const secondPart = await read(earlier, 5 * MIB - firstPart.length);
        const bytes = Buffer.concat([firstPart, secondPart]);

        await earlier.cancel();

        expect(bytes.length).toBeGreaterThanOrEqual(5 * MIB);
        expectSourceBytes(bytes, 0, bytes.length);
    });

    it("loads every byte once after a seek, and the whole file reads back right", { timeout: HANG_TIMEOUT_MS }, async () => {
        const server = startServer();
        const readAhead = new VideoReadAhead(ORIGIN);

        const fromStart = await open(readAhead, "bytes=0-");

        await read(fromStart, 2 * MIB);
        await fromStart.cancel();

        const afterSeek = await open(readAhead, `bytes=${10 * MIB}-`);

        await read(afterSeek, 4 * MIB);
        await afterSeek.cancel();

        const whole = await read(await open(readAhead, "bytes=0-"), SIZE);

        expectSourceBytes(whole, 0, SIZE);
        expect(server.sentBytes).toBeLessThan(SIZE + 4 * MIB);
    });

    it("gives the player the server's refusal, and loads again once the server answers", { timeout: HANG_TIMEOUT_MS }, async () => {
        const server = startServer();
        const readAhead = new VideoReadAhead(ORIGIN);

        server.status = 404;

        const refused = await readAhead.respond(rangeRequest("bytes=0-"));

        expect(refused.status).toBe(404);

        server.status = 206;

        const reader = await open(readAhead, "bytes=0-");
        const bytes = await read(reader, 1);

        await reader.cancel();

        expect(bytes.length).toBeGreaterThan(0);
        expectSourceBytes(bytes, 0, bytes.length);
    });

    it("takes only the player's range requests for a local .mp4", () => {
        const readAhead = new VideoReadAhead(ORIGIN);
        const range = { headers: { Range: "bytes=0-" } };

        expect(readAhead.handles(new Request(VIDEO_URL, range))).toBe(true);

        expect(readAhead.handles(new Request(`${VIDEO_URL}?preview`, range))).toBe(false);
        expect(readAhead.handles(new Request(VIDEO_URL))).toBe(false);
        expect(readAhead.handles(new Request("https://other.test/api/v1/media/local/videos/a.mp4", range))).toBe(false);
        expect(readAhead.handles(new Request(`${ORIGIN}/api/v1/media/local/videos/a.jpg`, range))).toBe(false);
    });

    it("ends the open response of a video that left the screen with an error, and loads it from the server again when it is reopened", { timeout: HANG_TIMEOUT_MS }, async () => {
        useFakeTime();

        const server = startServer();
        const readAhead = new VideoReadAhead(ORIGIN);

        server.hangAfterBytes = 4 * MIB;

        const opened = await open(readAhead, "bytes=0-", VIDEO_URL, "tab");

        await read(opened, MIB);
        await readAhead.receive({ type: VIDEOS_ON_SCREEN, videoUrls: [VIDEO_URL] }, "tab");

        vi.advanceTimersByTime(30_000);
        await readAhead.receive({ type: VIDEOS_ON_SCREEN, videoUrls: [] }, "tab");

        await expect(read(opened, SIZE)).rejects.toThrow();

        const fetchCount = server.ranges.length;
        const reopened = await open(readAhead, "bytes=0-", VIDEO_URL, "tab");
        const bytes = await read(reopened, MIB);

        await reopened.cancel();

        expect(server.ranges.length).toBeGreaterThan(fetchCount);
        expect(bytes.length).toBeGreaterThanOrEqual(MIB);
        expectSourceBytes(bytes, 0, bytes.length);
    });

    it("drops a closed tab's video on the next message from another tab, and keeps the sender's", { timeout: HANG_TIMEOUT_MS }, async () => {
        useFakeTime();

        const server = startServer();
        const mineUrl = VIDEO_URL;
        const otherUrl = `${ORIGIN}/api/v1/media/local/videos/b.mp4`;
        let liveClientIds = ["tab1", "tab2"];
        const readAhead = new VideoReadAhead(ORIGIN, async () => [...liveClientIds]);

        server.hangAfterBytes = 4 * MIB;

        const mine = await open(readAhead, "bytes=0-", mineUrl, "tab1");
        const other = await open(readAhead, "bytes=0-", otherUrl, "tab2");
        const mineFirstPart = await read(mine, MIB);

        await read(other, MIB);
        await readAhead.receive({ type: VIDEOS_ON_SCREEN, videoUrls: [mineUrl] }, "tab1");
        await readAhead.receive({ type: VIDEOS_ON_SCREEN, videoUrls: [otherUrl] }, "tab2");

        liveClientIds = ["tab1"];
        vi.advanceTimersByTime(30_000);
        await readAhead.receive({ type: VIDEOS_ON_SCREEN, videoUrls: [mineUrl] }, "tab1");

        await expect(read(other, SIZE)).rejects.toThrow();

        const mineSecondPart = await read(mine, MIB);

        await mine.cancel();

        expect(mineSecondPart.length).toBeGreaterThanOrEqual(MIB);
        expectSourceBytes(mineSecondPart, mineFirstPart.length, mineSecondPart.length);
    });
});
