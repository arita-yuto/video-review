"use client";

import React, { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { Sidebar, SidebarContent, SidebarFooter, useSidebar } from "@/ui/sidebar"
import { AccountMenu } from "@/components/account/setting";
import VideoUploadDialog, { type UploadPreselect } from "@/components/review/browser/video-upload";
import VideoListPanelHeader from "@/components/review/browser/header";
import { VideoSearchDialog } from "@/components/review/browser/video-search";
import VideoThumbnailsPanel from "@/components/review/browser/video-thumbnails-panel";
import { BrowseTree } from "@/components/review/browser/video-tree/browse-tree";
import { OrganizeTree } from "@/components/review/browser/video-tree/organize-tree";
import { useOrganizing } from "@/components/review/browser/hooks/use-organizing";
import { useFolderList } from "@/components/review/browser/video-tree/use-folder-list";
import { useMarkContext } from "@/components/review/browser/marks/use-mark-context";
import { useVideoStore } from "@/components/stores/video-store";
import { useAuthStore } from "@/components/stores/auth-store";
import { useCan } from "@/components/hooks/use-can";
import { useCommentStore } from "@/components/review/stores/comment-store";
import { useVideoListStore } from "@/components/review/browser/stores/video-list-store";
import { useVideoSearchStore } from "@/components/stores/video-search-store";
import { useVideoDateFilterStore } from "@/components/stores/date-filter-store";
import { useDrawingStore } from "@/components/review/stores/drawing-store";
import DrawingToolPanel from "@/components/review/drawing-tool-panel";

export default function VideoListPanel() {
    const router = useRouter();
    const { userId } = useAuthStore();
    const canUseTeam = useCan("team:use");
    const loadUnread = useCommentStore((s) => s.loadUnread);
    const recordVisit = useVideoListStore((s) => s.recordVisit);
    const loadSeen = useVideoListStore((s) => s.loadSeen);
    const markSeen = useVideoListStore((s) => s.markSeen);
    const { videos, folders, reloadOnViewChange, reloadOnDataChange, selectedVideo, selectedRevision } = useVideoStore();
    const canUseTeamSelectedVideo = useCan("team:use", selectedVideo);
    const [searchDialogOpen, setSearchDialogOpen] = useState(false);
    const [uploadDialogOpen, setUploadDialogOpen] = useState(false);
    const [uploadPreselect, setUploadPreselect] = useState<UploadPreselect>();
    const [thumbnailsOpen, setThumbnailsOpen] = useState(false);
    const markContext = useMarkContext();
    const canvasEditing = useDrawingStore((s) => s.canvasEditing);
    const searching = useVideoSearchStore((s) => s.isFiltering());
    const dateFiltering = useVideoDateFilterStore((s) => s.mode !== "none");
    // Empty folders show while browsing; a filter lists only the folders of the videos it found.
    const folderList = useFolderList(videos, { filtering: searching || dateFiltering, emptyFolders: folders });
    const organizing = useOrganizing();

    const { isMobile, setOpenMobile } = useSidebar();

    // While the list is a sheet it covers the screen, so picking a video also closes it.
    const openVideo = (id: string) => {
        router.replace(`/video-review/review/${id}`);
        setOpenMobile(false);
    };

    const openUploadDialog = (preselect?: UploadPreselect) => {
        setUploadPreselect(preselect);
        setUploadDialogOpen(true);
    };

    useEffect(() => {
        recordVisit();
        void (async () => {
            await reloadOnViewChange();
        })();
    }, [])

    // Once per page load and signed-in user; reading a video afterwards updates it in place (markRead / markSeen).
    // Read marks need team:use on the server, so nothing is asked for without it.
    useEffect(() => {
        if (!userId || !canUseTeam) {
            return;
        }
        loadUnread().catch((reason) => console.error(reason));
        loadSeen().catch((reason) => console.error(reason));
    }, [userId, canUseTeam, loadUnread, loadSeen]);

    const selectedVideoId = selectedVideo?.id;
    const selectedRevisionNumber = selectedRevision?.revision;

    useEffect(() => {
        if (userId && canUseTeamSelectedVideo && selectedVideoId && selectedRevisionNumber) {
            markSeen(selectedVideoId, selectedRevisionNumber).catch((reason) => console.error(reason));
        }
    }, [userId, canUseTeamSelectedVideo, selectedVideoId, selectedRevisionNumber, markSeen]);

    return (
        <>
            <Sidebar>
                {/* While a drawing is being edited the sidebar shows the tool panel instead. The list
                    is hidden, not unmounted: its header refetches videos on mount, reloading the player. */}
                {canvasEditing && <DrawingToolPanel />}
                <div className={canvasEditing ? "hidden" : "contents"}>
                    <VideoListPanelHeader
                        onSearchDialogShow={() => setSearchDialogOpen(true)}
                        onUploadDialogShow={() => openUploadDialog()}
                        onThumbnailsToggle={() => setThumbnailsOpen((open) => !open)}
                        thumbnailsOpen={thumbnailsOpen}
                    />

                    <SidebarContent>
                        {organizing ? (
                            <OrganizeTree />
                        ) : (
                            <BrowseTree
                                folderList={folderList}
                                markContext={markContext}
                                selectedVideoId={selectedVideo?.id ?? null}
                                onSelectVideo={openVideo}
                                onUploadDialogShow={isMobile ? undefined : openUploadDialog}
                            />
                        )}
                    </SidebarContent>

                    {/* While the list is a sheet the account menu sits in its header instead. */}
                    {!isMobile && (
                        <SidebarFooter>
                            <AccountMenu />
                        </SidebarFooter>
                    )}
                </div>

                <VideoSearchDialog open={searchDialogOpen} onClose={() => setSearchDialogOpen(false)} />
                <VideoUploadDialog open={uploadDialogOpen} preselect={uploadPreselect} onClose={async (uploadedVideoId) => {
                    setUploadDialogOpen(false);
                    await reloadOnDataChange();

                    // A new revision of the open video: show it rather than the one that was playing.
                    const { selectedVideo: open, revisions, selectVideoRevision } = useVideoStore.getState();
                    if (uploadedVideoId && uploadedVideoId === open?.id && revisions[0]) {
                        selectVideoRevision(revisions[0]);
                    }

                    // A new folder can land in a closed section, so selecting the video reveals it.
                    if (uploadedVideoId) {
                        openVideo(uploadedVideoId);
                    }
                }} />
            </Sidebar>

            <VideoThumbnailsPanel
                // It shows the browsing list's open folders, which the mode does not.
                open={thumbnailsOpen && !organizing}
                videos={folderList.visible}
                markContext={markContext}
                selectedVideoId={selectedVideo?.id}
                onSelectVideo={openVideo}
                onClose={() => setThumbnailsOpen(false)}
            />
        </>
    );
}
