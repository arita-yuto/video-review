import type { ByteRange } from "./loaded-ranges";

// Returns exactly length bytes from position, or null while they are not all loaded.
export type ReadBytes = (position: number, length: number) => Uint8Array | null;

export type MoovSearch =
    | { state: "found"; range: ByteRange }
    | { state: "unloaded"; position: number }
    | { state: "absent" };

// start is the box's first header byte, end is exclusive.
type Box = {
    type: string;
    start: number;
    payloadStart: number;
    end: number;
};

type Table = {
    firstEntry: number;
    count: number;
};

function viewOf(bytes: Uint8Array): DataView {
    return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function readUint64(view: DataView, offset: number): number {
    return view.getUint32(offset) * 2 ** 32 + view.getUint32(offset + 4);
}

function readType(view: DataView, offset: number): string {
    return String.fromCharCode(view.getUint8(offset), view.getUint8(offset + 1), view.getUint8(offset + 2), view.getUint8(offset + 3));
}

// start is the position that viewOffset stands for, and limit is where the enclosing box or the file ends.
function readBox(view: DataView, viewOffset: number, start: number, limit: number): Box | null {
    const LARGE_SIZE = 1;
    const UNTIL_LIMIT = 0;
    const size = view.getUint32(viewOffset);
    let payloadStart = start + 8;
    let end = start + size;

    if (size === LARGE_SIZE) {
        payloadStart = start + 16;
        end = start + readUint64(view, viewOffset + 8);
    } else if (size === UNTIL_LIMIT) {
        end = limit;
    }

    if (!Number.isSafeInteger(end) || end < payloadStart || end > limit) {
        return null;
    }

    return { type: readType(view, viewOffset + 4), start, payloadStart, end };
}

export function locateMoov(readBytes: ReadBytes, size: number): MoovSearch {
    const MAX_BOXES = 1024;
    const MAX_MOOV_BYTES = 64 * 1024 * 1024;
    let position = 0;

    for (let count = 0; count < MAX_BOXES && position + 8 <= size; count++) {
        const bytes = readBytes(position, Math.min(16, size - position));

        if (!bytes) {
            return { state: "unloaded", position };
        }

        const header = viewOf(bytes);
        const largeSizeCut = bytes.length < 16 && header.getUint32(0) === 1;
        const box = largeSizeCut ? null : readBox(header, 0, position, size);

        if (!box) {
            return { state: "absent" };
        }

        if (box.type === "moov") {
            if (box.end - box.start > MAX_MOOV_BYTES) {
                return { state: "absent" };
            }

            return { state: "found", range: { start: box.start, end: box.end } };
        }

        position = box.end;
    }

    return { state: "absent" };
}

function childBoxes(view: DataView, parent: Box): Box[] | null {
    const children: Box[] = [];
    let offset = parent.payloadStart;

    while (offset + 8 <= parent.end) {
        const child = readBox(view, offset, offset, parent.end);

        if (!child) {
            return null;
        }

        children.push(child);
        offset = child.end;
    }

    return children;
}

function descendant(view: DataView, box: Box, path: string[]): Box | null {
    let current: Box | null = box;

    for (const type of path) {
        current = childBoxes(view, current)?.find((child) => child.type === type) ?? null;

        if (!current) {
            return null;
        }
    }

    return current;
}

function readTable(view: DataView, box: Box | null, countOffset: number, entryBytes: number): Table | null {
    if (!box) {
        return null;
    }

    const count = view.getUint32(box.payloadStart + countOffset);
    const firstEntry = box.payloadStart + countOffset + 4;

    if (firstEntry + count * entryBytes > box.end) {
        return null;
    }

    return { firstEntry, count };
}

function lastIndexAtOrBefore(sorted: Float64Array, length: number, value: number): number {
    let low = 0;
    let high = length;

    while (low < high) {
        const middle = (low + high) >>> 1;

        if (sorted[middle] <= value) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }

    return low - 1;
}

export class Mp4Index {
    // Sorted, one entry per kept sample, then a last entry for the end of the last sample at duration.
    private constructor(
        private readonly times: Float64Array,
        private readonly positions: Float64Array,
        readonly duration: number,
    ) {}

    // Takes the whole moov box, header included; null when the samples' times and positions cannot be read from it.
    // Edit lists (elst) are not applied.
    static parse(moov: Uint8Array): Mp4Index | null {
        try {
            return Mp4Index.build(viewOf(moov));
        } catch (error) {
            // DataView throws RangeError when a box ends before a field it declares.
            if (error instanceof RangeError) {
                return null;
            }

            throw error;
        }
    }

    timeAt(position: number): number {
        const index = lastIndexAtOrBefore(this.positions, this.positions.length, position);

        if (index < 0) {
            return 0;
        }

        return this.times[index];
    }

    byteAt(timeSeconds: number): number {
        const index = lastIndexAtOrBefore(this.times, this.times.length - 1, timeSeconds);

        return this.positions[Math.max(index, 0)];
    }

    private static build(view: DataView): Mp4Index | null {
        const MAX_SAMPLES = 10_000_000;
        const MAX_ENTRIES = 16384;
        const moov = readBox(view, 0, 0, view.byteLength);
        const moovChildren = moov && moov.type === "moov" ? childBoxes(view, moov) : null;

        // mvex marks a fragmented file, whose samples are listed outside moov.
        if (!moovChildren || moovChildren.some((box) => box.type === "mvex")) {
            return null;
        }

        const tracks = moovChildren.filter((box) => box.type === "trak");
        const track = tracks.find((trak) => Mp4Index.handler(view, trak) === "vide") ?? tracks[0];
        const mdhd = track ? descendant(view, track, ["mdia", "mdhd"]) : null;
        const stbl = track ? descendant(view, track, ["mdia", "minf", "stbl"]) : null;
        const stblChildren = stbl ? childBoxes(view, stbl) : null;

        if (!mdhd || !stblChildren) {
            return null;
        }

        const tableBox = (type: string) => stblChildren.find((box) => box.type === type) ?? null;
        const stsz = tableBox("stsz");
        const stco = tableBox("stco");
        const durations = readTable(view, tableBox("stts"), 4, 8);
        const chunkRuns = readTable(view, tableBox("stsc"), 4, 12);
        const chunks = stco ? readTable(view, stco, 4, 4) : readTable(view, tableBox("co64"), 4, 8);
        const constantSize = stsz ? view.getUint32(stsz.payloadStart + 4) : 0;
        const sizes = readTable(view, stsz, 8, constantSize === 0 ? 4 : 0);
        const longTimes = view.getUint8(mdhd.payloadStart) === 1;
        const timescale = view.getUint32(mdhd.payloadStart + (longTimes ? 20 : 12));

        if (!durations || !chunkRuns || !chunks || !sizes || sizes.count === 0 || sizes.count > MAX_SAMPLES || timescale === 0) {
            return null;
        }

        // The samples that stts covers and the time they span, in timescale units.
        let timedSamples = 0;
        let timedUnits = 0;

        for (let index = 0; index < durations.count; index++) {
            timedSamples += view.getUint32(durations.firstEntry + index * 8);
            timedUnits += view.getUint32(durations.firstEntry + index * 8) * view.getUint32(durations.firstEntry + index * 8 + 4);
        }

        const UNKNOWN_DURATION = longTimes ? 2 ** 64 : 2 ** 32 - 1;
        const statedUnits = longTimes ? readUint64(view, mdhd.payloadStart + 24) : view.getUint32(mdhd.payloadStart + 16);
        const durationUnits = Math.max(timedUnits, statedUnits >= UNKNOWN_DURATION ? 0 : statedUnits);

        if (timedSamples < sizes.count || durationUnits === 0 || !Number.isSafeInteger(durationUnits)) {
            return null;
        }

        // Each sample's time and position in chunk order, keeping at most MAX_ENTRIES evenly spread over the duration.
        const times = new Float64Array(MAX_ENTRIES + 2);
        const positions = new Float64Array(MAX_ENTRIES + 2);
        const keepUnits = durationUnits / MAX_ENTRIES;
        let entryCount = 0;
        let keptUnits = 0;
        let sample = 0;
        let units = 0;
        let position = 0;
        let previousPosition = -1;
        let durationIndex = 0;
        let durationSamplesLeft = view.getUint32(durations.firstEntry);
        let chunkRun = -1;

        for (let chunk = 0; chunk < chunks.count && sample < sizes.count; chunk++) {
            while (chunkRun + 1 < chunkRuns.count && view.getUint32(chunkRuns.firstEntry + (chunkRun + 1) * 12) <= chunk + 1) {
                chunkRun++;
            }

            if (chunkRun < 0) {
                return null;
            }

            const chunkSamples = view.getUint32(chunkRuns.firstEntry + chunkRun * 12 + 4);
            position = stco ? view.getUint32(chunks.firstEntry + chunk * 4) : readUint64(view, chunks.firstEntry + chunk * 8);

            for (let index = 0; index < chunkSamples && sample < sizes.count; index++) {
                // Both searches need time and position to rise together.
                if (position <= previousPosition || !Number.isSafeInteger(position)) {
                    return null;
                }

                if (entryCount === 0 || units - keptUnits >= keepUnits) {
                    times[entryCount] = units / timescale;
                    positions[entryCount] = position;
                    keptUnits = units;
                    entryCount++;
                }

                while (durationSamplesLeft === 0) {
                    durationIndex++;
                    durationSamplesLeft = view.getUint32(durations.firstEntry + durationIndex * 8);
                }

                previousPosition = position;
                position += constantSize === 0 ? view.getUint32(sizes.firstEntry + sample * 4) : constantSize;
                units += view.getUint32(durations.firstEntry + durationIndex * 8 + 4);
                durationSamplesLeft--;
                sample++;
            }
        }

        if (sample < sizes.count) {
            return null;
        }

        times[entryCount] = durationUnits / timescale;
        positions[entryCount] = position;

        return new Mp4Index(times.slice(0, entryCount + 1), positions.slice(0, entryCount + 1), durationUnits / timescale);
    }

    private static handler(view: DataView, trak: Box): string | null {
        const hdlr = descendant(view, trak, ["mdia", "hdlr"]);

        if (!hdlr) {
            return null;
        }

        return readType(view, hdlr.payloadStart + 8);
    }
}
