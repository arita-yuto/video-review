
export function adjacentByTime<T extends { time: number }>(items: readonly T[], time: number, step: 1 | -1): T | null {
    // Comments closer together than this share a moment, so a jump moves past all of them at once.
    const SAME_MOMENT_S = 0.005;

    let best: T | null = null;
    let earliest = Infinity;
    let latest = -Infinity;
    for (const item of items) {
        earliest = Math.min(earliest, item.time);
        latest = Math.max(latest, item.time);
        const ahead = step === 1 ? item.time > time + SAME_MOMENT_S : item.time < time - SAME_MOMENT_S;
        if (ahead && (best === null || (step === 1 ? item.time < best.time : item.time > best.time))) {
            best = item;
        }
    }
    if (best === null && items.length > 0 && latest - earliest <= SAME_MOMENT_S) {
        return items[0];
    }
    return best;
}
