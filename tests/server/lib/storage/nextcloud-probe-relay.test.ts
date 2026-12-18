import fs from "node:fs";
import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { NextCloudDriver } from "@/server/lib/storage/drivers/nextcloud";

const payload = Buffer.from(Array.from({ length: 10_000 }, (_, i) => i % 251));
const AUTH = `Basic ${Buffer.from("probe-user:probe-secret").toString("base64")}`;
const DOWNLOAD_BELOW_BYTES = 30 * 1024 * 1024;

// Stands in for Nextcloud's WebDAV: refuses requests without the credentials and serves byte ranges.
// HEAD reports reportedSize rather than the payload's, so a test picks which side of the threshold it is on;
// null makes the size check fail.
let nextcloud: http.Server;
let baseURL: string;
let reportedSize: number | null = DOWNLOAD_BELOW_BYTES;
const requestedPaths: string[] = [];

beforeAll(async () => {
    nextcloud = http.createServer((req, res) => {
        if (req.headers.authorization !== AUTH) {
            res.writeHead(401).end();
            return;
        }
        if (req.method === "HEAD") {
            res.writeHead(reportedSize === null ? 503 : 200, reportedSize === null ? {} : { "Content-Length": reportedSize }).end();
            return;
        }
        if (req.method !== "GET") {
            res.writeHead(201).end();
            return;
        }
        requestedPaths.push(req.url ?? "");
        const range = /^bytes=(\d+)-(\d*)$/.exec(req.headers.range ?? "");
        if (!range) {
            res.writeHead(200, { "Content-Length": payload.length, "Accept-Ranges": "bytes" }).end(payload);
            return;
        }
        const start = Number(range[1]);
        const end = range[2] ? Number(range[2]) : payload.length - 1;
        res.writeHead(206, {
            "Content-Length": end - start + 1,
            "Content-Range": `bytes ${start}-${end}/${payload.length}`,
            "Accept-Ranges": "bytes",
        }).end(payload.subarray(start, end + 1));
    });
    await new Promise<void>((resolve) => nextcloud.listen(0, "127.0.0.1", resolve));
    baseURL = `http://127.0.0.1:${(nextcloud.address() as AddressInfo).port}`;
});

afterAll(async () => {
    await new Promise((resolve) => nextcloud.close(resolve));
});

function driver() {
    return new NextCloudDriver(baseURL, "probe-user", "probe-secret", "root");
}

describe("NextCloudDriver probe relay", () => {
    beforeEach(() => {
        reportedSize = DOWNLOAD_BELOW_BYTES;
    });

    it("serves byte ranges of the stored object, with the credentials added by the relay", async () => {
        const res = await driver().withInPlaceSource("videos/a b/clip.mp4", DOWNLOAD_BELOW_BYTES, (input) => fetch(input, { headers: { Range: "bytes=100-199" } }));

        expect(res.status).toBe(206);
        expect(res.headers.get("content-range")).toBe(`bytes 100-199/${payload.length}`);
        expect(Buffer.from(await res.arrayBuffer()).equals(payload.subarray(100, 200))).toBe(true);
        expect(requestedPaths.at(-1)).toBe("/remote.php/dav/files/probe-user/root/videos/a%20b/clip.mp4");
    });

    it("hands ffprobe a loopback URL without the credentials", async () => {
        const input = await driver().withInPlaceSource("videos/clip.mp4", DOWNLOAD_BELOW_BYTES, async (input) => input);

        expect(input).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
        expect(input).not.toContain("probe-secret");
        expect(input).not.toContain("probe-user");
    });

    it("refuses a request without its secret, and never passes it on to Nextcloud", async () => {
        const before = requestedPaths.length;
        const res = await driver().withInPlaceSource("videos/clip.mp4", DOWNLOAD_BELOW_BYTES, (input) => fetch(new URL("/clip.mp4", input)));

        expect(res.status).toBe(404);
        expect(requestedPaths.length).toBe(before);
    });

    it("gives each relay its own secret", async () => {
        const first = await driver().withInPlaceSource("videos/clip.mp4", DOWNLOAD_BELOW_BYTES, async (input) => new URL(input).pathname);
        const second = await driver().withInPlaceSource("videos/clip.mp4", DOWNLOAD_BELOW_BYTES, async (input) => new URL(input).pathname);

        expect(first).toMatch(/^\/[0-9a-f-]{36}\/clip\.mp4$/);
        expect(first).not.toBe(second);
    });

    it("stops listening once the work settles, also when it fails", async () => {
        const input = await driver().withInPlaceSource("videos/clip.mp4", DOWNLOAD_BELOW_BYTES, async (input) => input);
        await expect(fetch(input)).rejects.toThrow();

        let failedInput = "";
        await expect(driver().withInPlaceSource("videos/clip.mp4", DOWNLOAD_BELOW_BYTES, async (input) => {
            failedInput = input;
            throw new Error("ffprobe failed");
        })).rejects.toThrow("ffprobe failed");
        await expect(fetch(failedInput)).rejects.toThrow();
    });
});

describe("NextCloudDriver probe of a small file", () => {
    beforeEach(() => {
        reportedSize = DOWNLOAD_BELOW_BYTES - 1;
    });

    it("downloads a file below the threshold rather than relaying it", async () => {
        const { input, stored } = await driver().withInPlaceSource("videos/small.mp4", DOWNLOAD_BELOW_BYTES, async (input) => ({ input, stored: fs.readFileSync(input) }));

        expect(input).not.toMatch(/^http/);
        expect(input.endsWith("small.mp4")).toBe(true);
        expect(stored.equals(payload)).toBe(true);
    });

    it("removes the downloaded copy once the work settles, also when it fails", async () => {
        const input = await driver().withInPlaceSource("videos/small.mp4", DOWNLOAD_BELOW_BYTES, async (input) => input);
        expect(fs.existsSync(input)).toBe(false);

        let failedInput = "";
        await expect(driver().withInPlaceSource("videos/small.mp4", DOWNLOAD_BELOW_BYTES, async (input) => {
            failedInput = input;
            throw new Error("ffprobe failed");
        })).rejects.toThrow("ffprobe failed");
        expect(fs.existsSync(failedInput)).toBe(false);
    });
});

describe("NextCloudDriver probe when the size check fails", () => {
    beforeEach(() => {
        reportedSize = null;
    });

    it("downloads the file, as before the size check existed", async () => {
        const { input, stored } = await driver().withInPlaceSource("videos/unsized.mp4", DOWNLOAD_BELOW_BYTES, async (input) => ({ input, stored: fs.readFileSync(input) }));

        expect(input).not.toMatch(/^http/);
        expect(stored.equals(payload)).toBe(true);
    });
});
