type Piece = {
    start: number;
    bytes: Uint8Array;
};

type LoadedRange = {
    start: number;
    end: number;
    pieces: Piece[];
};

// end is exclusive.
export type ByteRange = {
    start: number;
    end: number;
};

function lastStartIndex(sortedByStart: { start: number }[], position: number): number {
    let low = 0;
    let high = sortedByStart.length;

    while (low < high) {
        const middle = (low + high) >>> 1;

        if (sortedByStart[middle].start <= position) {
            low = middle + 1;
        } else {
            high = middle;
        }
    }

    return low - 1;
}

export class LoadedRanges {
    // Sorted by start, and no two ranges touch.
    private readonly ranges: LoadedRange[] = [];

    add(position: number, bytes: Uint8Array): void {
        const end = position + bytes.length;
        let cursor = position;

        while (cursor < end) {
            const index = lastStartIndex(this.ranges, cursor);
            const range: LoadedRange | undefined = this.ranges[index];

            if (range && cursor < range.end) {
                cursor = range.end;
                continue;
            }

            const next: LoadedRange | undefined = this.ranges[index + 1];
            const gapEnd = next ? Math.min(end, next.start) : end;

            this.fill(index + 1, { start: cursor, bytes: bytes.subarray(cursor - position, gapEnd - position) });
            cursor = gapEnd;
        }
    }

    clear(): void {
        this.ranges.length = 0;
    }

    byteRanges(): ByteRange[] {
        return this.ranges.map(({ start, end }) => ({ start, end }));
    }

    isLoaded(position: number): boolean {
        return this.rangeAt(position) !== null;
    }

    read(position: number): Uint8Array | null {
        const range = this.rangeAt(position);

        if (!range) {
            return null;
        }

        const piece = range.pieces[lastStartIndex(range.pieces, position)];

        return piece.bytes.subarray(position - piece.start);
    }

    // A copy across pieces, unlike read; null unless every one of the bytes is loaded.
    readExact(position: number, length: number): Uint8Array | null {
        const range = this.rangeAt(position);

        if (!range || range.end < position + length) {
            return null;
        }

        const bytes = new Uint8Array(length);
        let copied = 0;

        for (let index = lastStartIndex(range.pieces, position); copied < length; index++) {
            const piece = range.pieces[index];
            const pieceOffset = position + copied - piece.start;
            const part = piece.bytes.subarray(pieceOffset, pieceOffset + length - copied);

            bytes.set(part, copied);
            copied += part.length;
        }

        return bytes;
    }

    nextGap(position: number, size: number): number | null {
        return this.forwardGap(position, size) ?? this.forwardGap(0, size);
    }

    isAllLoaded(size: number): boolean {
        return this.forwardGap(0, size) === null;
    }

    movesDownload(requestPosition: number, downloadPosition: number): boolean {
        // A request this close ahead is reached sooner by the running download than by a new one.
        const NEAR_BYTES = 2 * 1024 * 1024;
        const near = downloadPosition <= requestPosition && requestPosition <= downloadPosition + NEAR_BYTES;

        return !near && !this.isLoaded(requestPosition);
    }

    private rangeAt(position: number): LoadedRange | null {
        const range: LoadedRange | undefined = this.ranges[lastStartIndex(this.ranges, position)];

        if (!range || position >= range.end) {
            return null;
        }

        return range;
    }

    private forwardGap(position: number, size: number): number | null {
        const gap = this.rangeAt(position)?.end ?? position;

        if (gap >= size) {
            return null;
        }

        return gap;
    }

    private fill(index: number, piece: Piece): void {
        const end = piece.start + piece.bytes.length;
        const previous: LoadedRange | undefined = this.ranges[index - 1];
        const next: LoadedRange | undefined = this.ranges[index];
        const touchesPrevious = previous !== undefined && previous.end === piece.start;
        const touchesNext = next !== undefined && next.start === end;

        if (touchesPrevious && touchesNext) {
            previous.pieces = previous.pieces.concat([piece], next.pieces);
            previous.end = next.end;
            this.ranges.splice(index, 1);
        } else if (touchesPrevious) {
            previous.pieces.push(piece);
            previous.end = end;
        } else if (touchesNext) {
            next.pieces.unshift(piece);
            next.start = piece.start;
        } else {
            this.ranges.splice(index, 0, { start: piece.start, end, pieces: [piece] });
        }
    }
}
