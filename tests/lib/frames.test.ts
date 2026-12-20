import { describe, expect, it } from "vitest";
import { parseFrameRate, stepFrameTime } from "@/lib/frames";

describe("parseFrameRate", () => {
    it("reads a whole and a fractional rate", () => {
        expect(parseFrameRate({ avg_frame_rate: "25/1", r_frame_rate: "25/1" })).toBe(25);
        expect(parseFrameRate({ avg_frame_rate: "30000/1001", r_frame_rate: "30000/1001" })).toBeCloseTo(29.97, 2);
    });

    it("prefers the average rate over a timebase-like real rate", () => {
        expect(parseFrameRate({ avg_frame_rate: "2969/100", r_frame_rate: "90000/1" })).toBeCloseTo(29.69, 2);
    });

    it("falls back to the real rate when the average is 0/0", () => {
        expect(parseFrameRate({ avg_frame_rate: "0/0", r_frame_rate: "60/1" })).toBe(60);
    });

    it("gives no rate when neither is usable", () => {
        expect(parseFrameRate({ avg_frame_rate: "0/0", r_frame_rate: "90000/1" })).toBeNull();
        expect(parseFrameRate({})).toBeNull();
        expect(parseFrameRate(undefined)).toBeNull();
    });
});

describe("stepFrameTime", () => {
    const fps = 10;
    const duration = 3;

    it("steps forward from the start to the middle of the next frame", () => {
        expect(stepFrameTime(0, fps, duration, 1)).toBeCloseTo(0.15, 9);
    });

    it("steps back one frame", () => {
        expect(stepFrameTime(0.25, fps, duration, -1)).toBeCloseTo(0.15, 9);
    });

    it("stays on the first frame when stepping back from it", () => {
        expect(stepFrameTime(0.05, fps, duration, -1)).toBeCloseTo(0.05, 9);
    });

    it("stays on the last frame when stepping forward from it", () => {
        expect(stepFrameTime(2.95, fps, duration, 1)).toBeCloseTo(2.95, 9);
    });

    it("counts a time just short of a frame start as that frame", () => {
        // 0.3 can come back from the browser as 0.29999999999999993.
        expect(stepFrameTime(0.29999999999999993, fps, duration, 1)).toBeCloseTo(0.45, 9);
    });

    it("does not drift over many steps at 29.97 fps", () => {
        const ntsc = 30000 / 1001;
        let time = 0;
        for (let i = 0; i < 500; i++) {
            time = stepFrameTime(time, ntsc, 60, 1);
        }
        expect(Math.floor(time * ntsc)).toBe(500);
        for (let i = 0; i < 500; i++) {
            time = stepFrameTime(time, ntsc, 60, -1);
        }
        expect(Math.floor(time * ntsc)).toBe(0);
    });

    it("never goes past the end of a video whose length is not whole frames", () => {
        expect(stepFrameTime(2.04, fps, 2.04, 1)).toBeLessThanOrEqual(2.04);
    });
});
