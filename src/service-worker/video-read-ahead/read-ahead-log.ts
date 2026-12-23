import type { ReadAheadLogEntry, ReadAheadLogEvent } from "../../lib/url";

export type LogVideoEvent = (event: ReadAheadLogEvent) => void;

const KEPT_ENTRIES = 500;

export class ReadAheadLog {
    readonly instanceId = Math.random().toString(36).slice(2, 8);
    readonly startTime = Date.now();
    // Entry n is at n % KEPT_ENTRIES, so the newest takes the place of the oldest.
    private readonly entries: ReadAheadLogEntry[] = [];
    private nextSequence = 0;

    constructor() {
        this.add(null, { kind: "worker-started", instanceId: this.instanceId, startTime: this.startTime });
    }

    add(videoUrl: string | null, event: ReadAheadLogEvent): void {
        const sequence = this.nextSequence;

        this.entries[sequence % KEPT_ENTRIES] = { sequence, time: Date.now() - this.startTime, videoUrl, event };
        this.nextSequence = sequence + 1;
    }

    entriesAfter(sequence: number): ReadAheadLogEntry[] {
        const entries: ReadAheadLogEntry[] = [];
        const oldest = Math.max(0, this.nextSequence - KEPT_ENTRIES);

        for (let next = Math.max(oldest, sequence + 1); next < this.nextSequence; next++) {
            entries.push(this.entries[next % KEPT_ENTRIES]);
        }

        return entries;
    }
}
