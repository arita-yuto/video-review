import { useEffect, useRef, type ReactNode } from "react";
import { VideoWithRevision } from "@/lib/db-types";
import { normalizedFolderKey } from "@/lib/folder-path";
import { SidebarMenuItem } from "@/components/ui/sidebar";
import { ContextMenuTrigger } from "@/components/ui/context-menu";
import { useCan } from "@/components/hooks/use-can";
import type { UploadPreselect } from "@/components/review/browser/video-upload";
import { VideoDetailHoverCard } from "@/components/review/browser/thumbnail-cell/detail-card";
import { VideoItemButton } from "@/components/review/browser/video-tree/nodes/item/video-item";
import { VideoSummary } from "@/components/review/browser/video-tree/browse-tree/browse-item/video-summary";
import { UploadContextMenu } from "@/components/review/browser/video-tree/browse-tree/upload-context-menu";

type Props = {
    video: VideoWithRevision;
    selected: boolean;
    marks: ReactNode;
    onSelect: (videoId: string) => void;
    // Absent where the list offers no upload menu.
    onUploadDialogShow?: (preselect: UploadPreselect) => void;
};

export function BrowseItem({ video, selected, marks, onSelect, onUploadDialogShow }: Props) {
    const ref = useRef<HTMLButtonElement>(null);
    // A top-level video has no folder for the upload dialog to preselect.
    const uploadable = useCan("videos:manage", video) && !!onUploadDialogShow && !!normalizedFolderKey(video.folderKey);
    const select = () => onSelect(video.id);

    // Also runs on mount, so opening the folder that holds the open video scrolls to it.
    useEffect(() => {
        if (selected) {
            ref.current?.scrollIntoView({ block: "nearest" });
        }
    }, [selected]);

    return (
        <SidebarMenuItem>
            <UploadContextMenu onSelect={() => onUploadDialogShow?.({ folderKey: video.folderKey, videoId: video.id })}>
                {(menuOpen) => (
                    <VideoDetailHoverCard video={video} onSelect={select}>
                        {/* Inside the hover card, so a right-click on the card keeps the browser's menu. */}
                        <ContextMenuTrigger asChild disabled={!uploadable}>
                            <VideoItemButton
                                ref={ref}
                                video={video}
                                isActive={selected}
                                aria-current={selected || undefined}
                                data-selected={menuOpen}
                                onClick={select}
                                // HoverCardTrigger preventDefaults touchstart, which cancels the synthesized click.
                                onPointerUp={(e) => {
                                    if (e.pointerType === "touch") {
                                        select();
                                    }
                                }}
                                // A clicked item keeps focus; opening the card on focus would leave it covering the player after switching windows or tabbing down the list.
                                onFocus={(e) => e.preventDefault()}
                                // Clears the stacked sticky headers when scrolled into view.
                                // The folder's FolderSection sets the margin; top-level items have no headers above them.
                                className="scroll-mt-(--item-scroll-margin)"
                            >
                                <VideoSummary video={video} />

                                {marks}
                            </VideoItemButton>
                        </ContextMenuTrigger>
                    </VideoDetailHoverCard>
                )}
            </UploadContextMenu>
        </SidebarMenuItem>
    );
}
