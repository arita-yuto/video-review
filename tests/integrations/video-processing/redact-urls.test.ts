import { describe, expect, it } from "vitest";
import { redactUrls } from "../../../integrations/video-processing/core";

describe("redactUrls", () => {
    it("cuts the signature out of a presigned URL and keeps the object's address", () => {
        const stderr = "http://minio:9000/bucket/videos/a/rev_001.mp4?X-Amz-Algorithm=AWS4-HMAC-SHA256&X-Amz-Signature=abc123: Server returned 404 Not Found";

        expect(redactUrls(stderr)).toBe("http://minio:9000/bucket/videos/a/rev_001.mp4?[redacted]: Server returned 404 Not Found");
    });

    it("cuts the secret out of a relay URL and keeps the file name", () => {
        const stderr = "Error opening input file http://127.0.0.1:41234/0b6c1d2e-3f40-4a5b-8c6d-7e8f9a0b1c2d/clip.mp4.";

        expect(redactUrls(stderr)).toBe("Error opening input file http://127.0.0.1:41234/[redacted]/clip.mp4.");
    });

    it("redacts every URL in a multi-line error and leaves the rest alone", () => {
        const stderr = [
            "[http @ 0x1] HTTP error 403 Forbidden",
            "https://s3.example.com/b/k.mp4?X-Amz-Signature=one: Invalid data found",
            "/tmp/video-source-1.mp4: No such file or directory",
            "https://s3.example.com/b/k.mp4?X-Amz-Signature=two: Server returned 403",
        ].join("\n");

        const redacted = redactUrls(stderr);

        expect(redacted).not.toContain("X-Amz-Signature");
        expect(redacted).toContain("[http @ 0x1] HTTP error 403 Forbidden");
        expect(redacted).toContain("/tmp/video-source-1.mp4: No such file or directory");
    });
});
