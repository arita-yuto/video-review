"use client"
import { RefObject, useEffect, useMemo, useRef, useState } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { api } from "@/api";
import { Video, VideoComment, VideoRevision } from "@/lib/db-types";
import { LoadingBadge } from "@/components/controls/loading-badge";
import { SeekBar } from "@/components/review/player/timeline/seek-bar";
import { PlayButton, VolumeControl, TimeDisplay, PlaybackRateSelect } from "@/components/review/player/control-panel/playback";
import { PlaybackStoreProvider } from "@/components/review/stores/playback-store";
import { usePlaybackKeys } from "@/components/review/hooks/use-playback-keys";
import { useDiffViewStore } from "@/components/review/diff/stores/diff-view-store";
import { useDiffSync } from "./use-diff-sync";
import { CommentSide, useRevisionComments } from "./comment-side";
import { DiffStage, ModeTabs, OverlaySlider, RevisionSelect } from "./stage";
import { DiffImage, DiffImageSwitch } from "./diff-image";

type Side = "left" | "right";

const MARKER: Record<Side, string> = { left: "bg-info", right: "bg-warning" };

// Revisions come newest first; without ?left/?right the newest is compared with the one before it.
const FALLBACK_INDEX: Record<Side, number> = { left: 1, right: 0 };

// The right side's audio plays and its clock drives both sides.
const PRIMARY: Side = "right";
const COMPARE: Side = PRIMARY === "right" ? "left" : "right";

export default function RevisionDiffView({ videoId }: { videoId: string }) {
    const t = useTranslations("revision-diff-view");
    const [video, setVideo] = useState<Video | null>(null);
    const [revisions, setRevisions] = useState<VideoRevision[] | null>(null);
    const [notFound, setNotFound] = useState(false);

    useEffect(() => {
        void (async () => {
            const [videoRes, revisionsRes] = await Promise.all([
                api.videos[":id"].$get({ param: { id: videoId } }),
                api.videos[":id"].revisions.$get({ param: { id: videoId } }),
            ]);
            if (videoRes.status !== 200 || revisionsRes.status !== 200) {
                setNotFound(true);
                return;
            }
            setVideo(await videoRes.json());
            setRevisions(await revisionsRes.json());
        })();
    }, [videoId]);

    if (notFound) {
        return (
            <div className="flex-1 flex items-center justify-center text-muted-foreground">
                {t("notFound")}
            </div>
        );
    }

    if (!video || !revisions) {
        return (
            <div className="flex-1 flex items-center justify-center">
                <LoadingBadge>{t("loading")}</LoadingBadge>
            </div>
        );
    }

    if (revisions.length < 2) {
        return (
            <div className="flex-1 flex items-center justify-center text-muted-foreground">
                {t("needsTwoRevisions")}
            </div>
        );
    }

    return (
        <PlaybackStoreProvider>
            <DiffWorkspace video={video} revisions={revisions} />
        </PlaybackStoreProvider>
    );
}

function useDiffSide(side: Side, revisions: VideoRevision[]) {
    const searchParams = useSearchParams();
    const revision = revisions.find((r) => String(r.revision) === searchParams.get(side))
        ?? revisions[FALLBACK_INDEX[side]];
    const comments = useRevisionComments(revision);
    const videoRef = useRef<HTMLVideoElement>(null);

    return { revision, comments, videoRef, markerClassName: MARKER[side] };
}

function DiffWorkspace({ video, revisions }: { video: Video, revisions: VideoRevision[] }) {
    const t = useTranslations("revision-diff-view");
    const router = useRouter();
    const pathname = usePathname();
    const searchParams = useSearchParams();
    const [selectedCommentId, setSelectedCommentId] = useState<string | null>(null);
    const [diffControls, setDiffControls] = useState<HTMLDivElement | null>(null);
    const showDiffImage = useDiffViewStore((s) => s.showDiffImage);

    const sides = { left: useDiffSide("left", revisions), right: useDiffSide("right", revisions) };
    const primaryRef = sides[PRIMARY].videoRef;
    useDiffSync(primaryRef, sides[COMPARE].videoRef);
    useStartAt(primaryRef, searchParams.get("t"));

    const markerSources = useMemo(
        () => [
            { comments: sides.left.comments, className: sides.left.markerClassName, compact: true },
            { comments: sides.right.comments, className: sides.right.markerClassName, compact: true, below: true },
        ],
        [sides.left.comments, sides.right.comments],
    );

    const withParams = (changes: Record<string, string | null>) => {
        const params = new URLSearchParams(searchParams);
        for (const [key, value] of Object.entries(changes)) {
            if (value === null) params.delete(key);
            else params.set(key, value);
        }
        return `${pathname}?${params}`;
    };
    const setRevision = (side: Side, revision: string) => router.replace(withParams({ [side]: revision, t: null }));
    // Written straight into history: a router.replace would be dropped by the navigation that follows.
    const rememberPosition = (time: number) => window.history.replaceState(null, "", withParams({ t: String(time) }));

    const seek = (time: number) => { if (primaryRef.current) primaryRef.current.currentTime = time; };
    const selectComment = (comment: VideoComment) => {
        setSelectedCommentId(comment.id);
        seek(comment.time);
    };
    usePlaybackKeys({ videoRef: primaryRef, revision: sides[PRIMARY].revision, comments: [...sides.left.comments, ...sides.right.comments], selectComment });

    const commentSide = (side: Side) => (
        <CommentSide
            revision={sides[side].revision}
            comments={sides[side].comments}
            markerClassName={sides[side].markerClassName}
            selectedId={selectedCommentId}
            onSelect={selectComment}
            onLeave={rememberPosition}
        />
    );
    const revisionSelect = (side: Side) => (
        <RevisionSelect
            label={t(side === "left" ? "leftRevision" : "rightRevision")}
            revisions={revisions}
            revision={sides[side].revision}
            onChange={(r) => setRevision(side, r)}
        />
    );

    return (
        <div className="flex flex-1 min-w-0 p-3 gap-3">
            {commentSide("left")}
            <div className="flex flex-col flex-1 min-w-0 gap-3">
                <h2 className="px-2 text-lg font-semibold text-primary tracking-wide truncate">{video.title}</h2>
                <div className="flex items-center justify-between gap-3">
                    {revisionSelect("left")}
                    <div className="flex items-center gap-4">
                        <ModeTabs />
                        <DiffImageSwitch />
                    </div>
                    {revisionSelect("right")}
                </div>
                <div className="flex flex-col flex-1 min-h-0 gap-3">
                    <DiffStage
                        left={sides.left.revision}
                        right={sides.right.revision}
                        leftRef={sides.left.videoRef}
                        rightRef={sides.right.videoRef}
                    />
                    {showDiffImage && (
                        <DiffImage
                            video={video}
                            primaryRef={primaryRef}
                            compareRef={sides[COMPARE].videoRef}
                            controlsSlot={diffControls}
                            fileName={`${video.title}_rev${sides.left.revision.revision}-rev${sides.right.revision.revision}`}
                        />
                    )}
                </div>
                <OverlaySlider />
                <div className="pt-2">
                    <SeekBar markerSources={markerSources} onMarkerClick={seek} />
                </div>
                <div className="flex items-center gap-3 bg-card rounded-lg px-3 py-2 border">
                    <PlayButton />
                    <VolumeControl />
                    <TimeDisplay />
                    <PlaybackRateSelect />
                    <div ref={setDiffControls} className="ml-auto flex items-center gap-4" />
                </div>
            </div>
            {commentSide("right")}
        </div>
    );
}

// ?t= starts the comparison at a position, e.g. when coming back from the review page.
function useStartAt(primaryRef: RefObject<HTMLVideoElement | null>, param: string | null) {
    useEffect(() => {
        const primary = primaryRef.current;
        const start = parseFloat(param ?? "");
        if (!primary || !Number.isFinite(start)) return;

        const seek = () => { primary.currentTime = start; };
        primary.addEventListener("loadedmetadata", seek, { once: true });
        return () => primary.removeEventListener("loadedmetadata", seek);
    }, []);
}
