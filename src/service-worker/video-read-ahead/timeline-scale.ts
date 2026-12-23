import type { TimelineRange } from "../../lib/url";
import type { ByteRange } from "./loaded-ranges";
import type { Mp4Index } from "./mp4-index";

export type TimelineScale = {
    timelineRanges(byteRanges: ByteRange[], size: number): TimelineRange[];
};

// Takes a byte's share of the file as its share of the timeline, which holds only as far as the bitrate is even.
export class ByteShareScale implements TimelineScale {
    timelineRanges(byteRanges: ByteRange[], size: number): TimelineRange[] {
        if (size <= 0) {
            return [];
        }

        return byteRanges.map(({ start, end }) => ({ start: start / size, end: end / size }));
    }
}

export class Mp4IndexScale implements TimelineScale {
    constructor(private readonly index: Mp4Index) {}

    timelineRanges(byteRanges: ByteRange[]): TimelineRange[] {
        const { duration } = this.index;

        return byteRanges.map(({ start, end }) => ({ start: this.index.timeAt(start) / duration, end: this.index.timeAt(end) / duration }));
    }
}
