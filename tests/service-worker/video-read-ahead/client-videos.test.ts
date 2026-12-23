import { describe, expect, it } from "vitest";
import { ClientVideos } from "@/service-worker/video-read-ahead/client-videos";

const A = "https://app.test/api/v1/media/local/videos/a.mp4";
const B = "https://app.test/api/v1/media/local/videos/b.mp4";
const C = "https://app.test/api/v1/media/local/videos/c.mp4";

describe("ClientVideos", () => {
    it("keeps a video on a page's latest report however long ago it was requested", () => {
        const clientVideos = new ClientVideos();

        clientVideos.request("tab", A, 0);
        clientVideos.report("tab", [A]);

        expect(clientVideos.isKept(A, 3_600_000)).toBe(true);
    });

    it("lets go of a video that left the page's report once its last request is older than the grace period", () => {
        const clientVideos = new ClientVideos();

        clientVideos.request("tab", A, 0);
        clientVideos.report("tab", [A]);

        clientVideos.request("tab", B, 30_000);
        clientVideos.report("tab", [B]);

        expect(clientVideos.isKept(A, 30_000)).toBe(false);
        expect(clientVideos.isKept(B, 30_000)).toBe(true);
    });

    it("keeps a video just requested when a report built before the switch arrives after it", () => {
        const clientVideos = new ClientVideos();

        clientVideos.report("tab", [A]);
        clientVideos.request("tab", B, 30_000);
        clientVideos.report("tab", [A]);

        expect(clientVideos.isKept(B, 35_000)).toBe(true);
    });

    it("keeps the two latest videos of a page that never reports, and lets go of the one before them", () => {
        const clientVideos = new ClientVideos();

        clientVideos.request("old", A, 0);
        clientVideos.request("old", B, 1);

        expect(clientVideos.isKept(A, 3_600_000)).toBe(true);

        clientVideos.request("old", C, 3_600_000);

        expect(clientVideos.isKept(A, 3_600_000)).toBe(false);
        expect(clientVideos.isKept(B, 3_600_000)).toBe(true);
        expect(clientVideos.isKept(C, 3_600_000)).toBe(true);
    });
});
