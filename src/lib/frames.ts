// ffprobe can report the stream's timebase (e.g. 90000/1) as its rate, so anything above
// MAX_FPS is rejected. avg_frame_rate is tried first because r_frame_rate is the one that does this.
export function parseFrameRate(stream: { avg_frame_rate?: string; r_frame_rate?: string } | undefined): number | null {
    const MAX_FPS = 240;
    for (const rate of [stream?.avg_frame_rate, stream?.r_frame_rate]) {
        const [num, den] = String(rate).split("/").map(Number);
        const fps = num / den;
        if (fps > 0 && fps <= MAX_FPS) {
            return fps;
        }
    }
    return null;
}

export function stepFrameTime(time: number, fps: number, duration: number, step: number): number {
    // Slack for float error just below a frame start.
    const frame = Math.floor(time * fps + 0.001) + step;
    const lastFrame = Math.ceil(duration * fps) - 1;
    // Mid-frame, so browser rounding can't land on a neighbour.
    const target = (Math.min(Math.max(frame, 0), lastFrame) + 0.5) / fps;
    return Math.min(target, duration);
}
