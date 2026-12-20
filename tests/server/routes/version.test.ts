import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/lib/env", async (importOriginal) => {
    const actual = await importOriginal<typeof import("@/server/lib/env")>();
    return { ...actual, env: { ...actual.env, BUILD_VERSION: "v0.13.0" } };
});

describe("GET /version", () => {
    it("returns the build's version without a token", async () => {
        const { api } = await import("@/server");

        const res = await api("/version");

        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ version: "v0.13.0" });
    });
});
