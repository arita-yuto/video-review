import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { CreateBucketCommand, DeleteBucketCommand, DeleteObjectCommand, ListObjectsV2Command, S3Client } from "@aws-sdk/client-s3";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { Readable } from "node:stream";
import { buffer } from "node:stream/consumers";

import type { FileDriver } from "@/server/lib/storage/drivers";
import { LocalDriver } from "@/server/lib/storage/drivers/local";
import { NextCloudDriver } from "@/server/lib/storage/drivers/nextcloud";
import { S3Driver } from "@/server/lib/storage/drivers/s3";

import { storageTargetIsUp } from "./storage-target-is-up";

// The s3 and nextcloud blocks run against the services in compose.yml (profiles s3 and nextcloud).
const S3_ENDPOINT = process.env.S3_TEST_ENDPOINT ?? "http://127.0.0.1:4566";
const NEXTCLOUD_URL = process.env.NEXTCLOUD_TEST_URL ?? "http://127.0.0.1:8080";

const s3IsUp = await storageTargetIsUp("MiniStack", `${S3_ENDPOINT}/_ministack/health`);
const nextcloudIsUp = await storageTargetIsUp("Nextcloud", `${NEXTCLOUD_URL}/status.php`);

const payload = Buffer.from(Array.from({ length: 900_000 }, (_, i) => i % 251));

type StorageTarget = {
    driver: FileDriver;
    remove: () => Promise<void>;
};

function keepsStoredBytesIntact(openTarget: () => Promise<StorageTarget>) {
    let target: StorageTarget;
    let sourceDirectory: string;

    beforeAll(async () => {
        sourceDirectory = fs.mkdtempSync(path.join(os.tmpdir(), "video-review-driver-source-"));
        target = await openTarget();
    }, 60_000);

    afterAll(async () => {
        fs.rmSync(sourceDirectory, { recursive: true, force: true });
        await target?.remove();
    }, 60_000);

    it("reads back exactly the bytes uploaded from a stream", async () => {
        const storageKey = "videos/projectA/scene01/from-stream.mp4";

        await target.driver.directUploadFromBuffer(storageKey, Readable.from(payload), "video/mp4");

        expect(await target.driver.hasObject(storageKey)).toBe(true);
        expect(await target.driver.objectSize(storageKey)).toBe(payload.length);

        const stored = await buffer(await target.driver.directReadStream(storageKey));
        expect(stored.equals(payload)).toBe(true);
    }, 60_000);

    it("reads back exactly the bytes uploaded from a file", async () => {
        const storageKey = "videos/projectA/scene01/from-file.mp4";
        const sourceFile = path.join(sourceDirectory, "source.mp4");
        fs.writeFileSync(sourceFile, payload);

        await target.driver.directUploadFromFile(storageKey, sourceFile);

        const stored = await buffer(await target.driver.directReadStream(storageKey));
        expect(stored.equals(payload)).toBe(true);
    }, 60_000);

    it("no longer has an object after deleting it", async () => {
        const storageKey = "videos/projectA/scene01/deleted.mp4";
        await target.driver.directUploadFromBuffer(storageKey, Readable.from(payload), "video/mp4");
        expect(await target.driver.hasObject(storageKey)).toBe(true);

        await target.driver.deleteObject(storageKey);

        expect(await target.driver.hasObject(storageKey)).toBe(false);
    }, 60_000);

    it("hands ffprobe a path or URL that reads back the stored bytes", async () => {
        const storageKey = "videos/projectA/scene01/probed.mp4";
        await target.driver.directUploadFromBuffer(storageKey, Readable.from(payload), "video/mp4");

        const stored = await target.driver.withInPlaceSource(storageKey, 30 * 1024 * 1024, async (input) => {
            return /^https?:/.test(input) ? Buffer.from(await (await fetch(input)).arrayBuffer()) : fs.readFileSync(input);
        });
        expect(stored.equals(payload)).toBe(true);
    }, 60_000);
}

describe("LocalDriver in a temporary directory", () => {
    it("fails to probe a file that is not there", async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "video-review-driver-local-"));
        try {
            await expect(new LocalDriver(directory).withInPlaceSource("videos/missing.mp4", 30 * 1024 * 1024, async () => {})).rejects.toThrow("file is missing");
        } finally {
            fs.rmSync(directory, { recursive: true, force: true });
        }
    });

    keepsStoredBytesIntact(async () => {
        const directory = fs.mkdtempSync(path.join(os.tmpdir(), "video-review-driver-local-"));

        return {
            driver: new LocalDriver(directory),
            remove: async () => {
                fs.rmSync(directory, { recursive: true, force: true });
            },
        };
    });
});

describe.skipIf(!s3IsUp)("S3Driver against MiniStack", () => {
    let driver: S3Driver;

    keepsStoredBytesIntact(async () => {
        // S3Driver takes credentials from the environment; MiniStack accepts any value.
        vi.stubEnv("AWS_ACCESS_KEY_ID", "test");
        vi.stubEnv("AWS_SECRET_ACCESS_KEY", "test");

        // MiniStack answers 301 when the bucket's region differs from the one the driver signs with.
        const region = "us-east-1";
        const bucket = `video-review-test-${randomUUID().slice(0, 8)}`;
        const client = new S3Client({ endpoint: S3_ENDPOINT, forcePathStyle: true, region });
        await client.send(new CreateBucketCommand({ Bucket: bucket }));
        driver = new S3Driver(S3_ENDPOINT, region, bucket);

        return {
            driver,
            remove: async () => {
                const listed = await client.send(new ListObjectsV2Command({ Bucket: bucket }));

                for (const object of listed.Contents ?? []) {
                    await client.send(new DeleteObjectCommand({ Bucket: bucket, Key: object.Key }));
                }

                await client.send(new DeleteBucketCommand({ Bucket: bucket }));
                vi.unstubAllEnvs();
            },
        };
    });

    it("stores and serves a video through the presigned URLs the browser and the CLI use", async () => {
        const storageKey = "videos/projectA/scene01/presigned.mp4";

        const uploadURL = await driver.uploadURL("session", storageKey, "video/mp4");
        const uploaded = await fetch(uploadURL, {
            method: "PUT",
            headers: { "Content-Type": "video/mp4" },
            body: payload,
        });
        expect(uploaded.ok).toBe(true);

        const served = await fetch(await driver.fallbackURL(storageKey));
        const stored = Buffer.from(await served.arrayBuffer());
        expect(stored.equals(payload)).toBe(true);
    }, 60_000);

    it("serves byte ranges at the probe URL, so ffprobe reads only the parts it needs", async () => {
        const storageKey = "videos/projectA/scene01/ranged.mp4";
        await driver.directUploadFromBuffer(storageKey, Readable.from(payload), "video/mp4");

        const res = await driver.withInPlaceSource(storageKey, 30 * 1024 * 1024, (input) => fetch(input, { headers: { Range: "bytes=100-199" } }));

        expect(res.status).toBe(206);
        expect(Buffer.from(await res.arrayBuffer()).equals(payload.subarray(100, 200))).toBe(true);
    }, 60_000);

    it("fails an upload the bucket did not take", async () => {
        const missingBucket = new S3Driver(S3_ENDPOINT, "us-east-1", `video-review-missing-${randomUUID().slice(0, 8)}`);

        await expect(missingBucket.directUploadFromBuffer("avatars/user.png", Readable.from(payload), "image/png")).rejects.toThrow();
    }, 60_000);
});

describe.skipIf(!nextcloudIsUp)("NextCloudDriver against a real Nextcloud", () => {
    let driver: NextCloudDriver;

    keepsStoredBytesIntact(async () => {
        driver = new NextCloudDriver(NEXTCLOUD_URL, "admin", "admin", `video-review-test-${randomUUID().slice(0, 8)}`);

        return {
            driver,
            remove: async () => {
                await driver.deleteObject("");
            },
        };
    });

    it("relays a file of 30 MB or more instead of downloading it, and serves its byte ranges", async () => {
        const storageKey = "videos/projectB/scene02/large.mp4";
        const large = Buffer.alloc(30 * 1024 * 1024, 7);
        large.write("tail", large.length - 4);
        await driver.directUploadFromBuffer(storageKey, Readable.from(large), "video/mp4");

        const { input, tail } = await driver.withInPlaceSource(storageKey, 30 * 1024 * 1024, async (input) => {
            const res = await fetch(input, { headers: { Range: `bytes=${large.length - 4}-` } });
            return { input, tail: await res.text() };
        });

        expect(input).toMatch(/^http:\/\/127\.0\.0\.1:\d+\//);
        expect(tail).toBe("tail");
    }, 120_000);

    it("stores every upload when several create the same new directory at once", async () => {
        const storageKeys = Array.from({ length: 4 }, (_, index) => `videos/projectB/scene02/at-once-${index}.mp4`);

        await Promise.all(storageKeys.map((storageKey) => driver.directUploadFromBuffer(storageKey, Readable.from(payload), "video/mp4")));

        for (const storageKey of storageKeys) {
            expect(await driver.objectSize(storageKey)).toBe(payload.length);
        }
    }, 60_000);
});
