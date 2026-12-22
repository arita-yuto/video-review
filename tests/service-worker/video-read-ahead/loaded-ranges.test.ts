import { describe, expect, it } from "vitest";
import { LoadedRanges } from "@/service-worker/video-read-ahead/loaded-ranges";

const source = Uint8Array.from({ length: 100 }, (_, i) => i);

function addSlice(loaded: LoadedRanges, start: number, end: number): void {
    loaded.add(start, source.slice(start, end));
}

function readToEnd(loaded: LoadedRanges, position: number): number[] {
    const values: number[] = [];
    let cursor = position;

    while (true) {
        const bytes = loaded.read(cursor);

        if (bytes === null || bytes.length === 0) {
            break;
        }

        values.push(...bytes);
        cursor += bytes.length;
    }

    return values;
}

describe("LoadedRanges", () => {
    it("reads back the bytes added at each position, across separately added parts", () => {
        const loaded = new LoadedRanges();

        addSlice(loaded, 20, 30);
        addSlice(loaded, 0, 10);
        addSlice(loaded, 10, 20);

        expect(readToEnd(loaded, 3)).toEqual([...source.slice(3, 30)]);
        expect(loaded.read(30)).toBeNull();
    });

    it("keeps reads correct when an add overlaps bytes already loaded", () => {
        const loaded = new LoadedRanges();

        addSlice(loaded, 0, 10);
        addSlice(loaded, 20, 30);
        addSlice(loaded, 50, 60);
        addSlice(loaded, 25, 55);
        addSlice(loaded, 5, 25);

        expect(readToEnd(loaded, 0)).toEqual([...source.slice(0, 60)]);
    });

    it("treats ranges that come to touch as one when looking for the next gap", () => {
        const loaded = new LoadedRanges();

        addSlice(loaded, 0, 10);
        addSlice(loaded, 20, 30);
        addSlice(loaded, 10, 20);

        expect(loaded.nextGap(0, 100)).toBe(30);
        expect(loaded.nextGap(5, 100)).toBe(30);
    });

    it("wraps to the first gap at the start once everything after the position is loaded, and reports nothing only when the whole file is loaded", () => {
        const loaded = new LoadedRanges();

        addSlice(loaded, 40, 100);

        expect(loaded.nextGap(50, 100)).toBe(0);
        expect(loaded.isAllLoaded(100)).toBe(false);

        addSlice(loaded, 0, 10);

        expect(loaded.nextGap(50, 100)).toBe(10);

        addSlice(loaded, 10, 40);

        expect(loaded.nextGap(50, 100)).toBeNull();
        expect(loaded.isAllLoaded(100)).toBe(true);
    });

    it("moves the download only for a request that is not loaded and that it will not reach soon", () => {
        const loaded = new LoadedRanges();

        expect(loaded.movesDownload(1000, 1000)).toBe(false);
        expect(loaded.movesDownload(1001, 1000)).toBe(false);
        expect(loaded.movesDownload(999, 1000)).toBe(true);
        expect(loaded.movesDownload(1000 + 100 * 1024 * 1024, 1000)).toBe(true);

        addSlice(loaded, 0, 10);

        expect(loaded.movesDownload(5, 1000)).toBe(false);
    });
});
