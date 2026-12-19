import { Buffer } from "node:buffer";
import crypto from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import os from "node:os";
import path from "node:path";
import { pipeline } from "node:stream/promises";
import { Readable } from "stream";
import { setTimeout } from "node:timers/promises";
import { FileDriver } from "@/server/lib/storage/drivers";
import fs, { createReadStream } from "fs";
import { lookup } from "mime-types";

export class NextCloudDriver implements FileDriver {
    readonly davBaseURL: string;
    /** Nextcloud assembles chunked uploads under this collection, not under the files tree. */
    readonly davUploadsURL: string;
    readonly authHeader: string;
    readonly rootPath: string;

    constructor(baseURL: string, userName: string, password: string, rootPath: string = "video-review") {
        this.davBaseURL = `${baseURL}/remote.php/dav/files/${encodeURIComponent(userName)}`;
        this.davUploadsURL = `${baseURL}/remote.php/dav/uploads/${encodeURIComponent(userName)}`;
        const credentials = Buffer.from(`${userName}:${password}`).toString("base64");
        this.authHeader = `Basic ${credentials}`;
        this.rootPath = rootPath;
        this.createDirectory(rootPath).catch((err) => {
            console.error("Failed to ensure root dir:", err);
        });
    }

    type(): string {
        return "nextCloud";
    }
    
    async hasObject(path: string): Promise<boolean> {
        const res = await fetch(this.pathUnderRoot(path), {
            method: "GET",
            headers: this.getHeaders(),
        });
        return res.status === 200;
    }

    async objectSize(storageKey: string): Promise<number | null> {
        const res = await fetch(this.pathUnderRoot(storageKey), {
            method: "HEAD",
            headers: this.getHeaders(),
        });

        if (res.status === 404) {
            return null;
        }

        const contentLength = res.headers.get("Content-Length");

        if (res.status !== 200 || contentLength === null) {
            throw new Error(`Nextcloud objectSize failed: ${res.status}`);
        }

        return Number(contentLength);
    }

    async directUploadFromBuffer(storageKey: string, src: Readable, contentType: string, cacheControl?: string): Promise<void> {
        const pathWithRoot = `${this.rootPath}/${storageKey}`;
        const pathSegments = pathWithRoot.split("/");
        for (let i = 0; i < pathSegments.length - 1; i++) {
            const dirPath = pathSegments.slice(0, i + 1).join("/");
            await this.createDirectory(dirPath);
        }

        const url = this.pathUnderRoot(storageKey);
        const chunks: Buffer[] = [];
        for await (const chunk of src) {
            chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
        }
        const buffer = Buffer.concat(chunks);
        const res = await fetch(url, {
            method: "PUT",
            headers: this.getHeaders(),
            body: buffer,
        });

        if (!res.ok) {
            throw new Error(`PUT failed: ${res.status}`);
        }
    }

    async directUploadFromFile(storageKey: string, src: string): Promise<void> {
        await this.directUploadFromBuffer(
            storageKey,
            createReadStream(src),
            lookup(src) || "application/octet-stream");

        if (fs.existsSync(src)) {
            fs.rmSync(src);
        }
    }

    async uploadURL(session_id: string, storageKey: string, contentType: string): Promise<string> {
        if (contentType === "image/png") {
            return `/api/v1/drawing/upload/transfer?session_id=${session_id}`
        }
        // "video/mp4"
        return "/api/v1/videos/upload/tus";
    }

    async fallbackURL(storageKey: string): Promise<string> {
        return `/api/v1/media/nextcloud/${storageKey}`;
    }

    async directReadStream(storageKey: string) {
        const res = await fetch(this.pathUnderRoot(storageKey), {
            headers: this.getHeaders(),
        });

        if (!res.body) throw new Error("empty body");
        return Readable.fromWeb(res.body as any);
    }

    async withInPlaceSource<T>(storageKey: string, downloadBelowBytes: number, work: (input: string) => Promise<T>): Promise<T> {
        let size: number | null;
        try {
            size = await this.objectSize(storageKey);
        } catch (err) {
            // Some proxies answer HEAD without a size; a download needs none.
            console.warn("Nextcloud size check failed, downloading instead", err);
            return this.withDownloadedCopy(storageKey, work);
        }
        if (size !== null && size < downloadBelowBytes) {
            return this.withDownloadedCopy(storageKey, work);
        }
        return this.withRelay(storageKey, work);
    }

    private async withDownloadedCopy<T>(storageKey: string, work: (input: string) => Promise<T>): Promise<T> {
        const dir = await fs.promises.mkdtemp(path.join(os.tmpdir(), "nextcloud-probe-"));
        try {
            const copy = path.join(dir, path.basename(storageKey));
            await pipeline(await this.directReadStream(storageKey), fs.createWriteStream(copy));
            return await work(copy);
        } finally {
            await fs.promises.rm(dir, { recursive: true, force: true });
        }
    }

    // ffprobe could only take the credentials on its command line, which other users on the host can read with ps.
    // A loopback relay adds them instead; it serves this one object and lives only as long as work.
    // The secret keeps out local clients that can reach the port but cannot read ffprobe's command line,
    // such as another service tricked into fetching a localhost URL.
    private async withRelay<T>(storageKey: string, work: (input: string) => Promise<T>): Promise<T> {
        const target = this.pathUnderRoot(storageKey);
        const secret = crypto.randomUUID();
        const relay = http.createServer(async (req, res) => {
            if (!req.url?.startsWith(`/${secret}/`)) {
                res.writeHead(404).end();
                return;
            }
            try {
                const upstream = await fetch(target, {
                    method: req.method === "HEAD" ? "HEAD" : "GET",
                    headers: this.getHeaders(req.headers.range ? { Range: req.headers.range } : {}),
                });
                const headers: Record<string, string> = {};
                for (const name of ["content-length", "content-range", "accept-ranges", "content-type"]) {
                    const value = upstream.headers.get(name);
                    if (value) {
                        headers[name] = value;
                    }
                }
                res.writeHead(upstream.status, headers);
                if (!upstream.body || req.method === "HEAD") {
                    res.end();
                    return;
                }
                // ffprobe drops the connection when it seeks; the pipeline then cancels the upstream read.
                await pipeline(Readable.fromWeb(upstream.body as any), res).catch(() => {});
            } catch (err) {
                console.error("Nextcloud probe relay failed", err);
                if (!res.headersSent) {
                    res.writeHead(502);
                }
                res.end();
            }
        });

        await new Promise<void>((resolve, reject) => {
            relay.once("error", reject);
            relay.listen(0, "127.0.0.1", resolve);
        });

        try {
            const { port } = relay.address() as AddressInfo;
            return await work(`http://127.0.0.1:${port}/${secret}/${encodeURIComponent(storageKey.split("/").pop() ?? "")}`);
        } finally {
            relay.closeAllConnections();
            await new Promise((resolve) => relay.close(resolve));
        }
    }

    async deleteObject(path: string): Promise<boolean> {
        const url = this.pathUnderRoot(path);

        const res = await fetch(url, {
            method: "DELETE",
            headers: this.getHeaders(),
        });

        if (res.status === 204) {
            return true;
        }

        if (res.status === 404) {
            return true;
        }

        console.error("NextCloud delete failed", res.status, await res.text());
        return false;
    }

    async download(storageKey: string): Promise<Readable | string> {
        return await this.directReadStream(storageKey)
    }

    async createDirectory(path: string): Promise<void> {
        const url = `${this.davBaseURL}/${encodeURI(path)}`;
        const attempts = 20;
        let status = 0;

        for (let attempt = 0; attempt < attempts; attempt++) {
            const res = await fetch(url, {
                method: "MKCOL",
                headers: this.getHeaders(),
            });
            status = res.status;

            // 201: created
            // 405: already exists
            if (status === 201 || status === 405) {
                return;
            }

            // Nextcloud answers 423 or 403 while another request is creating the same directory.
            if (status !== 423 && status !== 403) {
                break;
            }

            if (await this.directoryExists(url)) {
                return;
            }

            await setTimeout(100);
        }

        throw new Error(
            `Failed to ensure root dir (${path}): ${status}`
        );
    }

    private async directoryExists(url: string): Promise<boolean> {
        const res = await fetch(url, {
            method: "PROPFIND",
            headers: this.getHeaders({ Depth: "0" }),
        });

        return res.status === 207;
    }

    getHeaders(extraHeaders: Record<string, string> = {}): Record<string, string> {
        return {
            "Authorization": this.authHeader,
            ...extraHeaders
        };
    }

    /**
     * The storage key comes from a video title, so it can hold spaces, "%" or non-ASCII. It is
     * escaped here, once, rather than at each call site; the base URL is already escaped.
     */
    pathUnderRoot(path: string): string {
        return `${this.davBaseURL}/${encodeURI(`${this.rootPath}/${path}`)}`;
    }
}
