"use client";

import { Component, useEffect, useRef, useState, type ReactNode } from "react";
import { Badge } from "@/ui/badge";
import { Button } from "@/ui/button";
import { Card, CardContent, CardFooter } from "@/ui/card";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/ui/collapsible";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/ui/table";
import { Textarea } from "@/ui/textarea";
import {
    ASK_READ_AHEAD_STATE,
    CLEAR_READ_AHEAD,
    READ_AHEAD_STATE,
    type AskReadAheadStateMessage,
    type ClearReadAheadMessage,
    type ReadAheadLogEntry,
    type ReadAheadScale,
    type ReadAheadStateMessage,
    type ReadAheadVideoState,
} from "@/lib/url";

type Playback = {
    currentTime: number;
    duration: number;
};

// time is Date.now() at the event.
type PageLogEvent = {
    time: number;
    videoUrl: string | null;
    kind: string;
    fields: string[];
};

type RecordPageEvent = (videoUrl: string | null, kind: string, fields: string[]) => void;

// waitStartTime is a performance.now() while the player waits.
type PlayerWaits = {
    count: number;
    totalTime: number;
    waitStartTime: number | null;
};

type TimedLine = {
    time: number;
    text: string;
};

type WorkerState = {
    instanceId: string;
    runTime: number;
    videos: ReadAheadVideoState[];
    playbackByVideoUrl: Record<string, Playback>;
};

const SCALE_TEXT: Record<ReadAheadScale, string> = {
    "mp4-index": "exact (MP4 index)",
    "byte-share": "approximate (byte share)",
    "no-readable-index": "approximate (no readable index)",
};

const BYTES_PER_MEGABYTE = 1024 * 1024;

// "-" for anything but a finite number, which a service worker of another version can send.
function fixed(value: unknown, digits: number, scale = 1): string {
    if (typeof value !== "number" || !Number.isFinite(value)) {
        return "-";
    }

    return (value * scale).toFixed(digits);
}

function megabytes(bytes: number): string {
    return fixed(bytes, 1, 1 / BYTES_PER_MEGABYTE);
}

function share(value: number): string {
    return `${fixed(value, 1, 100)}%`;
}

function speedText(bytesPerSecond: number | null): string {
    return `${fixed(bytesPerSecond, 2, 1 / BYTES_PER_MEGABYTE)} MB/s (${fixed(bytesPerSecond, 2, 8 / 1_000_000)} Mbit/s)`;
}

function videoName(videoUrl: string): string {
    return decodeURIComponent(new URL(videoUrl).pathname).split("/").slice(-2).join("/");
}

function loadedText({ loadedBytes, fileSize }: ReadAheadVideoState): string {
    if (fileSize === null || fileSize === 0) {
        return `${megabytes(loadedBytes)} / ? MB`;
    }

    return `${megabytes(loadedBytes)} / ${megabytes(fileSize)} MB (${Math.floor((loadedBytes / fileSize) * 100)}%)`;
}

function shareText(bytes: number, fileSize: number | null): string {
    if (fileSize === null || fileSize === 0) {
        return `${megabytes(bytes)} MB`;
    }

    return `${megabytes(bytes)} MB (${share(bytes / fileSize)})`;
}

function secondsText(bytes: number, secondsPerByte: number | null): string {
    if (secondsPerByte === null) {
        return `${megabytes(bytes)} MB`;
    }

    return `${megabytes(bytes)} MB (approximately ${fixed(bytes * secondsPerByte, 1)} s)`;
}

function seconds(value: number): string {
    return `${fixed(value, 2)}s`;
}

function videoNumbers(video: ReadAheadVideoState, playback: Playback | undefined): [string, string][] {
    const { fileSize, requestPosition, responsePosition, downloadPosition, downloadTarget, downloadRequest, downloadSpeed, index } = video;
    const hasTimeline = playback !== undefined && playback.duration > 0 && Number.isFinite(playback.duration);
    let playbackText = "-";
    let estimateText = "-";
    let mismatchText = "-";
    let exactPlaybackText = "-";
    let scaleDifferenceText = "-";
    let requestTimeText = "-";
    let downloadTimeText = "-";
    let playerTimeText = "-";
    let targetText = "all loaded";
    let targetTimeText = "-";
    let loadedAheadTimeText = "-";
    let secondsPerByte: number | null = null;
    let waitText = "none waits";
    let duration: number | null = null;
    let playbackSpeed: number | null = null;
    let playbackSpeedText = "-";
    let downloadSpeedText = "-";
    let requestSpeedText = "-";
    let firstByteText = "-";

    if (video.responseWaitTime > 0) {
        waitText = `one has waited ${fixed(video.responseWaitTime, 2, 1 / 1000)} s`;
    }

    if (hasTimeline) {
        playbackText = `${fixed(playback.currentTime, 2)} s (${share(playback.currentTime / playback.duration)})`;
        duration = playback.duration;
    }

    if (index) {
        duration = index.duration;
    }

    if (fileSize !== null && duration !== null && duration > 0) {
        playbackSpeed = fileSize / duration;
        playbackSpeedText = speedText(playbackSpeed);
    }

    if (downloadRequest) {
        downloadSpeedText = speedText(downloadSpeed);
        requestSpeedText = speedText(downloadRequest.averageSpeed);
        firstByteText = `no byte yet, ${fixed(downloadRequest.runTime, 2, 1 / 1000)} s since the request`;
    }

    if (downloadRequest && typeof downloadRequest.firstByteTime === "number") {
        firstByteText = `${fixed(downloadRequest.firstByteTime, 2, 1 / 1000)} s`;
    }

    if (downloadRequest && typeof downloadSpeed === "number" && playbackSpeed !== null) {
        downloadSpeedText += downloadSpeed >= playbackSpeed ? ", faster than playback" : ", slower than playback";
    }

    if (hasTimeline && fileSize !== null && fileSize > 0) {
        const estimate = (playback.currentTime / playback.duration) * fileSize;

        estimateText = `${megabytes(estimate)} MB`;
        mismatchText = shareText(requestPosition - estimate, fileSize);
        secondsPerByte = playback.duration / fileSize;
    }

    if (downloadTarget !== null) {
        targetText = shareText(downloadTarget, fileSize);
    }

    if (index) {
        playerTimeText = `${fixed(index.playerTime, 2)} s`;
        requestTimeText = `${fixed(index.requestTime, 2)} s`;
        downloadTimeText = `${fixed(index.downloadTime, 2)} s`;
        loadedAheadTimeText = `${fixed(index.loadedAheadTime, 2)} s`;
    }

    if (index && index.downloadTargetTime !== null) {
        targetTimeText = `${fixed(index.downloadTargetTime, 2)} s`;
    }

    if (index && hasTimeline) {
        requestTimeText = `${fixed(index.requestTime, 2)} s (playback at ${fixed(playback.currentTime, 2)} s)`;
    }

    if (index?.playback) {
        exactPlaybackText = shareText(index.playback.position, fileSize);
    }

    if (index?.playback && hasTimeline && fileSize !== null && fileSize > 0) {
        const byteShare = index.playback.position / fileSize;
        const timeShare = index.playback.time / playback.duration;

        scaleDifferenceText = `${share(byteShare - timeShare)} of the bar`;
    }

    return [
        ["Time and byte scale", SCALE_TEXT[video.scale]],
        ["Playback position", playbackText],
        ["Playback position as byte, exact", exactPlaybackText],
        ["Playback position as byte, approximate", estimateText],
        ["Byte share - time share at playback position", scaleDifferenceText],
        ["Player position", shareText(video.playerPosition, fileSize)],
        ["Player position as time, exact", playerTimeText],
        ["Download target", targetText],
        ["Download target as time, exact", targetTimeText],
        ["Download on target", video.isDownloadOnTarget ? "yes" : "no"],
        ["Request position", shareText(requestPosition, fileSize)],
        ["Request position as time, exact", requestTimeText],
        ["Request position - playback byte, approximate", mismatchText],
        ["Download position", `${megabytes(downloadPosition)} MB, ${video.isDownloadRunning ? "running" : "not running"}`],
        ["Download position as time, exact", downloadTimeText],
        ["Download speed", downloadSpeedText],
        ["Download speed since this request started", requestSpeedText],
        ["Time to first byte of this request", firstByteText],
        ["Playback needs", playbackSpeedText],
        ["Request position to download, approximate", secondsText(downloadPosition - requestPosition, secondsPerByte)],
        ["Loaded from request position, exact", loadedAheadTimeText],
        ["Loaded from request position, approximate", secondsText(video.loadedAheadBytes, secondsPerByte)],
        ["Response position", responsePosition === null ? "-" : `${megabytes(responsePosition)} MB`],
        ["Open responses", `${video.openResponseCount}, ${waitText}`],
        ["Loaded ranges", String(video.loadedRangeCount)],
        ["Loaded", loadedText(video)],
        ["On screen", video.isOnScreen ? "yes" : "no"],
    ];
}

type ReadAheadStatus = {
    text: string;
    variant: "success" | "warning" | "destructive" | "secondary";
};

// Bytes per second the video plays at, null while its size or duration is unknown.
function playbackSpeed({ fileSize, index }: ReadAheadVideoState, playback: Playback | undefined): number | null {
    const duration = index?.duration ?? playback?.duration ?? 0;

    if (fileSize === null || !Number.isFinite(duration) || duration <= 0) {
        return null;
    }

    return fileSize / duration;
}

function runningStatus(video: ReadAheadVideoState, playback: Playback | undefined): ReadAheadStatus {
    const { downloadSpeed } = video;
    const neededSpeed = playbackSpeed(video, playback);

    if (downloadSpeed === null) {
        return { text: "先読み: 動いています", variant: "success" };
    }

    const megabytesPerSecond = downloadSpeed / BYTES_PER_MEGABYTE;
    const speed = `毎秒 ${megabytesPerSecond.toFixed(megabytesPerSecond < 10 ? 1 : 0)}MB`;

    if (neededSpeed !== null && downloadSpeed < neededSpeed) {
        return { text: `先読み: 動いています（${speed}、再生より遅い）`, variant: "warning" };
    }

    return { text: `先読み: 動いています（${speed}）`, variant: "success" };
}

// playerUrl is the absolute URL of the video the player shows, null when it shows none.
function readAheadStatus(controlled: boolean, isAnswerOverdue: boolean, worker: WorkerState | null, playerUrl: string | null): ReadAheadStatus {
    if (!controlled) {
        return { text: "先読み: 動いていません", variant: "destructive" };
    }

    if (worker === null && isAnswerOverdue) {
        return { text: "先読み: 読み込み直してください", variant: "warning" };
    }

    if (worker === null) {
        return { text: "先読み: 確認中", variant: "secondary" };
    }

    if (playerUrl === null) {
        return { text: "先読み: 動画なし", variant: "secondary" };
    }

    const video = worker.videos.find(({ videoUrl }) => videoUrl === playerUrl);

    if (!video) {
        return { text: "先読み: この動画には使われていません", variant: "warning" };
    }

    if (video.downloadTarget === null) {
        return { text: "先読み: 全部読み込み済み", variant: "success" };
    }

    if (video.isDownloadRunning) {
        return runningStatus(video, worker.playbackByVideoUrl[playerUrl]);
    }

    return { text: "先読み: 止まっています", variant: "warning" };
}

function logFieldText(name: string, value: unknown): string {
    const BYTE_FIELDS = ["start", "end", "position", "playerPosition", "target", "downloadPosition", "deliveredBytes", "loadedBytes"];
    const TIME_FIELDS = ["waitTime", "runTime", "firstByteTime"];

    if (value === null) {
        return `${name}=none`;
    }

    if (Array.isArray(value)) {
        return `${name}=${value.map(videoName).join(",")}`;
    }

    if (name === "clientId" && typeof value === "string") {
        return `${name}=${value.slice(0, 8)}`;
    }

    if (typeof value !== "number") {
        return `${name}=${value}`;
    }

    if (BYTE_FIELDS.includes(name)) {
        return `${name}=${megabytes(value)}MB`;
    }

    if (TIME_FIELDS.includes(name)) {
        return `${name}=${seconds(value / 1000)}`;
    }

    if (name === "averageSpeed") {
        return `${name}=${fixed(value, 2, 1 / BYTES_PER_MEGABYTE)}MB/s`;
    }

    if (name === "startTime") {
        return `${name}=${new Date(value).toISOString()}`;
    }

    return `${name}=${value}`;
}

// time is milliseconds since the service worker started, null when no worker has answered.
function lineText(source: string, time: number | null, videoUrl: string | null, kind: string, fields: string[]): string {
    const timeText = time === null ? "-" : seconds(time / 1000);

    return [source, timeText, videoUrl === null ? "-" : videoName(videoUrl), kind, ...fields].join(" ");
}

function logLine({ sequence, time, videoUrl, event }: ReadAheadLogEntry): string {
    const { kind, ...data } = event;
    const fields = Object.entries(data).map(([name, value]) => logFieldText(name, value));

    return lineText(`#${sequence}`, time, videoUrl, kind, fields);
}

// Returns the function that stops recording.
function recordPlayerEvents(video: HTMLVideoElement, waits: PlayerWaits, recordPageEvent: RecordPageEvent): () => void {
    let seekStartTime: number | null = null;

    const record = (kind: string, fields: string[] = []) => {
        recordPageEvent(video.src || null, kind, [`currentTime=${seconds(video.currentTime)}`, ...fields]);
    };

    const endWait = (kind: string) => {
        if (waits.waitStartTime === null) {
            return;
        }

        const waitTime = performance.now() - waits.waitStartTime;

        waits.totalTime += waitTime;
        waits.waitStartTime = null;
        record(kind, [`waitTime=${seconds(waitTime / 1000)}`]);
    };

    const listeners: [keyof HTMLMediaElementEventMap, () => void][] = [
        ["waiting", () => {
            if (waits.waitStartTime === null) {
                waits.waitStartTime = performance.now();
                waits.count++;
            }

            record("player-waiting", [`readyState=${video.readyState}`]);
        }],
        ["playing", () => endWait("player-playing")],
        ["canplay", () => endWait("player-canplay")],
        ["seeking", () => {
            seekStartTime = performance.now();
            record("player-seeking");
        }],
        ["seeked", () => {
            const seekTime = seekStartTime === null ? null : performance.now() - seekStartTime;

            seekStartTime = null;
            record("player-seeked", seekTime === null ? [] : [`seekTime=${seconds(seekTime / 1000)}`]);
        }],
        ["stalled", () => record("player-stalled", [`readyState=${video.readyState}`])],
        ["error", () => record("player-error", [`code=${video.error?.code ?? "none"}`, `message=${video.error?.message || "none"}`])],
        ["pause", () => record("player-pause")],
        ["play", () => record("player-play")],
    ];

    for (const [type, listener] of listeners) {
        video.addEventListener(type, listener);
    }

    record("player-attached", [`readyState=${video.readyState}`, `paused=${video.paused}`]);

    return () => {
        for (const [type, listener] of listeners) {
            video.removeEventListener(type, listener);
        }

        // No event of this element ends the wait any more.
        if (waits.waitStartTime !== null) {
            waits.totalTime += performance.now() - waits.waitStartTime;
            waits.waitStartTime = null;
        }
    };
}

type VideoTableProps = {
    videos: ReadAheadVideoState[];
    playbackByVideoUrl: Record<string, Playback>;
    clear: (videoUrl: string) => void;
};

function VideoTable({ videos, playbackByVideoUrl, clear }: VideoTableProps) {
    const totalLoadedBytes = videos.reduce((total, video) => total + video.loadedBytes, 0);
    const videoColumns = videos.map((video) => ({ video, numbers: videoNumbers(video, playbackByVideoUrl[video.videoUrl]) }));

    return (
        <>
            {videos.length === 0 && <div className="text-muted-foreground">The service worker holds no video</div>}

            {videoColumns.length > 0 && (
                <Table className="text-xs">
                    <TableHeader>
                        <TableRow>
                            <TableHead />

                            {videoColumns.map(({ video }) => (
                                <TableHead key={video.videoUrl} title={video.videoUrl}>
                                    <div className="flex items-center gap-2">
                                        <span>{videoName(video.videoUrl)}</span>
                                        <Button variant="outline" size="sm" onClick={() => clear(video.videoUrl)}>Clear</Button>
                                    </div>
                                </TableHead>
                            ))}
                        </TableRow>
                    </TableHeader>

                    <TableBody>
                        {videoColumns[0].numbers.map(([label], row) => (
                            <TableRow key={label}>
                                <TableCell>{label}</TableCell>

                                {videoColumns.map(({ video, numbers }) => (
                                    <TableCell key={video.videoUrl}>{numbers[row][1]}</TableCell>
                                ))}
                            </TableRow>
                        ))}
                    </TableBody>
                </Table>
            )}

            <div>Total loaded: {megabytes(totalLoadedBytes)} MB</div>
        </>
    );
}

type VideoTableBoundaryState = {
    message: string | null;
};

class VideoTableBoundary extends Component<{ children: ReactNode }, VideoTableBoundaryState> {
    state: VideoTableBoundaryState = { message: null };

    static getDerivedStateFromError(error: unknown): VideoTableBoundaryState {
        return { message: error instanceof Error ? error.message : String(error) };
    }

    render() {
        if (this.state.message !== null) {
            return <div className="text-destructive">Read-ahead debug failed: {this.state.message}</div>;
        }

        return this.props.children;
    }
}

export function ReadAheadDebug() {
    const SHOWN_LOG_LINES = 200;
    const [open, setOpen] = useState(false);
    const [controlled, setControlled] = useState(false);
    const [isAnswerOverdue, setIsAnswerOverdue] = useState(false);
    const [worker, setWorker] = useState<WorkerState | null>(null);
    const [firstInstanceId, setFirstInstanceId] = useState<string | null>(null);
    const [logLines, setLogLines] = useState<string[]>([]);
    const [copiedLineCount, setCopiedLineCount] = useState<number | null>(null);
    const [uncopiedLog, setUncopiedLog] = useState<string | null>(null);
    const [unregistered, setUnregistered] = useState(false);
    const knownInstanceId = useRef<string | null>(null);
    const logSequence = useRef(-1);
    const workerStartTime = useRef<number | null>(null);
    const pageEvents = useRef<PageLogEvent[]>([]);
    const playerWaits = useRef<PlayerWaits>({ count: 0, totalTime: 0, waitStartTime: null });
    const [sourceUrl, setSourceUrl] = useState<string | null>(null);

    // Read from the element: this panel is mounted outside the review screen's playback store.
    useEffect(() => {
        const readSourceUrl = () => {
            const player = document.querySelector<HTMLVideoElement>('[data-slot="video-stage"] video');

            setSourceUrl(player?.getAttribute("src") || null);
        };

        readSourceUrl();
        document.addEventListener("loadstart", readSourceUrl, true);
        document.addEventListener("emptied", readSourceUrl, true);

        return () => {
            document.removeEventListener("loadstart", readSourceUrl, true);
            document.removeEventListener("emptied", readSourceUrl, true);
        };
    }, []);

    const logWaitSummary = () => {
        const { count, totalTime, waitStartTime } = playerWaits.current;
        const openWaitTime = waitStartTime === null ? 0 : performance.now() - waitStartTime;

        const fields = [
            `waits=${count}`,
            `waitTime=${seconds((totalTime + openWaitTime) / 1000)}`,
            `waiting=${waitStartTime === null ? "no" : "yes"}`,
        ];

        pageEvents.current.push({ time: Date.now(), videoUrl: null, kind: "player-wait-summary", fields });
    };

    const clearLog = () => {
        const { waitStartTime } = playerWaits.current;

        pageEvents.current = [];
        playerWaits.current.count = waitStartTime === null ? 0 : 1;
        playerWaits.current.totalTime = 0;

        if (waitStartTime !== null) {
            playerWaits.current.waitStartTime = performance.now();
        }

        setLogLines([]);
        setCopiedLineCount(null);
        setUncopiedLog(null);
    };

    const clear = (videoUrl: string | null) => {
        const message: ClearReadAheadMessage = { type: CLEAR_READ_AHEAD, videoUrl };

        navigator.serviceWorker?.controller?.postMessage(message);

        // A cleared video's open response ends with an error, which the element does not recover from by itself.
        for (const video of document.querySelectorAll("video")) {
            if (videoUrl !== null && video.currentSrc !== videoUrl) {
                continue;
            }

            const { currentTime, paused } = video;

            video.addEventListener("loadedmetadata", () => {
                video.currentTime = currentTime;

                if (!paused) {
                    void video.play();
                }
            }, { once: true });
            video.load();
        }
    };

    const stop = async () => {
        const registration = await navigator.serviceWorker?.getRegistration();

        await registration?.unregister();
        setUnregistered(true);
    };

    const copyLog = async () => {
        const text = logLines.join("\n");
        const copied = (await navigator.clipboard?.writeText(text).then(() => true, () => false)) ?? false;

        setCopiedLineCount(copied ? logLines.length : null);
        setUncopiedLog(copied ? null : text);
    };

    useEffect(() => {
        const ASK_INTERVAL_MS = 500;
        const ANSWER_TIMEOUT_MS = 2000;
        const KEPT_LOG_LINES = 5000;
        let answerTime = 0;
        let controlStartTime: number | null = null;

        if (!("serviceWorker" in navigator)) {
            return;
        }

        const appendLines = (newLines: string[]) => {
            if (newLines.length === 0) {
                return;
            }

            setLogLines((lines) => [...lines, ...newLines].slice(-KEPT_LOG_LINES));

            // The dev server copies a browser warning to its own output, where a console.log does not arrive.
            for (const line of newLines) {
                console.warn(`[read-ahead] ${line}`);
            }
        };

        // Page events wait here until the worker has answered past their time, so they are appended in time order.
        const takePageLines = (untilTime: number): TimedLine[] => {
            const startTime = workerStartTime.current;
            const taken = pageEvents.current.filter(({ time }) => time <= untilTime);

            pageEvents.current = pageEvents.current.filter(({ time }) => time > untilTime);

            return taken.map(({ time, videoUrl, kind, fields }) => ({
                time,
                text: lineText("page", startTime === null ? null : time - startTime, videoUrl, kind, fields),
            }));
        };

        const askState = () => {
            const controller = navigator.serviceWorker.controller;
            const playbackTimes: Record<string, number> = {};

            for (const { currentSrc, currentTime } of document.querySelectorAll("video")) {
                playbackTimes[currentSrc] = currentTime;
            }

            const message: AskReadAheadStateMessage = { type: ASK_READ_AHEAD_STATE, logAfter: logSequence.current, playbackTimes };

            setControlled(controller !== null);

            if (controller === null) {
                controlStartTime = null;
            } else {
                controlStartTime ??= Date.now();
            }

            setIsAnswerOverdue(controlStartTime !== null && Date.now() - Math.max(answerTime, controlStartTime) > ANSWER_TIMEOUT_MS);

            if (Date.now() - answerTime > ANSWER_TIMEOUT_MS) {
                setWorker(null);
                appendLines(takePageLines(Date.now()).map(({ text }) => text));
            }

            controller?.postMessage(message);
        };

        const receiveLogEntries = (logEntries: ReadAheadLogEntry[], startTime: number, runTime: number) => {
            // Two answers can overlap when the second question left before the first answer came.
            const newEntries = logEntries.filter(({ sequence }) => sequence > logSequence.current);
            const workerLines = newEntries.map((entry) => ({ time: startTime + entry.time, text: logLine(entry) }));
            const lines = [...workerLines, ...takePageLines(startTime + runTime)].sort((a, b) => a.time - b.time);

            logSequence.current = newEntries.at(-1)?.sequence ?? logSequence.current;
            appendLines(lines.map(({ text }) => text));
        };

        const receiveState = (event: MessageEvent) => {
            const { type, instanceId, startTime, runTime, videos, logEntries } = (event.data ?? {}) as Partial<ReadAheadStateMessage>;
            const playbackByVideoUrl: Record<string, Playback> = {};

            if (
                type !== READ_AHEAD_STATE ||
                instanceId === undefined ||
                startTime === undefined ||
                runTime === undefined ||
                videos === undefined ||
                logEntries === undefined
            ) {
                return;
            }

            for (const { currentSrc, currentTime, duration } of document.querySelectorAll("video")) {
                playbackByVideoUrl[currentSrc] = { currentTime, duration };
            }

            answerTime = Date.now();
            workerStartTime.current = startTime;
            setWorker({ instanceId, runTime, videos, playbackByVideoUrl });
            setFirstInstanceId((first) => first ?? instanceId);

            // Another worker numbers its log from 0 again, and chose these entries by the previous worker's sequence.
            if (knownInstanceId.current !== null && knownInstanceId.current !== instanceId) {
                knownInstanceId.current = instanceId;
                logSequence.current = -1;

                return;
            }

            knownInstanceId.current = instanceId;
            receiveLogEntries(logEntries, startTime, runTime);
        };

        const asking = window.setInterval(askState, ASK_INTERVAL_MS);

        navigator.serviceWorker.addEventListener("message", receiveState);
        askState();

        return () => {
            window.clearInterval(asking);
            navigator.serviceWorker.removeEventListener("message", receiveState);
            appendLines(takePageLines(Date.now()).map(({ text }) => text));
        };
    }, []);

    useEffect(() => {
        if (sourceUrl === null) {
            return;
        }

        // src rather than currentSrc, which still names the previous video right after a switch.
        const playerUrl = new URL(sourceUrl, document.baseURI).href;
        const player = [...document.querySelectorAll("video")].find((video) => video.src === playerUrl);

        const recordPageEvent: RecordPageEvent = (videoUrl, kind, fields) => {
            pageEvents.current.push({ time: Date.now(), videoUrl, kind, fields });
        };

        if (!player) {
            recordPageEvent(playerUrl, "player-missing", []);

            return;
        }

        return recordPlayerEvents(player, playerWaits.current, recordPageEvent);
    }, [sourceUrl]);

    const shownLog = logLines.slice(-SHOWN_LOG_LINES).reverse().join("\n");
    const playerUrl = sourceUrl === null ? null : new URL(sourceUrl, document.baseURI).href;
    const status = readAheadStatus(controlled, isAnswerOverdue, worker, playerUrl);

    return (
        <Collapsible open={open} onOpenChange={setOpen} className="fixed top-2 left-1/2 -translate-x-1/2 z-50 flex max-h-3/4 flex-col-reverse items-center">
            <CollapsibleContent className="mt-2 flex min-h-0 flex-col">
                <Card className="min-h-0 w-2xl max-w-screen-gutter overflow-y-auto text-xs">
                    <CardContent>
                        <div className="flex flex-col gap-2">
                            <Badge variant={status.variant}>{status.text}</Badge>

                            <div>Service worker controls this page: {controlled ? "yes" : "no"}</div>

                            {worker === null && <div className="text-muted-foreground">No answer from the service worker</div>}

                            {worker !== null && (
                                <div className="flex items-center gap-2">
                                    <span>Worker {worker.instanceId}, started {fixed(worker.runTime, 0, 1 / 1000)} s ago</span>

                                    {worker.instanceId !== firstInstanceId && <Badge variant="destructive">worker replaced</Badge>}
                                </div>
                            )}

                            {worker !== null && (
                                // Keyed so that another worker's state is rendered again after a failure.
                                <VideoTableBoundary key={worker.instanceId}>
                                    <VideoTable videos={worker.videos} playbackByVideoUrl={worker.playbackByVideoUrl} clear={clear} />
                                </VideoTableBoundary>
                            )}

                            {unregistered && <div>Service worker unregistered. It serves this page until a reload, and the reload registers it again.</div>}

                            <div className="flex items-center gap-2">
                                <span>Log, newest first ({Math.min(logLines.length, SHOWN_LOG_LINES)} of {logLines.length} lines)</span>
                                <Button variant="outline" size="sm" onClick={() => void copyLog()}>Copy log</Button>
                                <Button variant="outline" size="sm" onClick={logWaitSummary}>Log player waits</Button>
                                <Button variant="outline" size="sm" onClick={clearLog}>Clear log</Button>

                                {copiedLineCount !== null && <span className="text-muted-foreground">Copied {copiedLineCount} lines</span>}
                            </div>

                            {uncopiedLog !== null && (
                                <Textarea
                                    readOnly
                                    autoFocus
                                    value={uncopiedLog}
                                    className="max-h-32 font-mono text-xs"
                                    onFocus={(event) => event.target.select()}
                                />
                            )}

                            <pre className="font-mono whitespace-pre-wrap break-all">{shownLog}</pre>
                        </div>
                    </CardContent>

                    <CardFooter>
                        <div className="flex gap-2">
                            <Button variant="outline" size="sm" onClick={() => clear(null)}>Clear all</Button>
                            <Button variant="outline" size="sm" onClick={() => void stop()}>Stop read-ahead</Button>
                        </div>
                    </CardFooter>
                </Card>
            </CollapsibleContent>

            <CollapsibleTrigger asChild>
                <Button variant="outline" size="sm">
                    <Badge variant={status.variant}>{status.text}</Badge>
                </Button>
            </CollapsibleTrigger>
        </Collapsible>
    );
}
