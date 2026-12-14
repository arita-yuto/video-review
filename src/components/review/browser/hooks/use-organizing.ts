import { useSidebar } from "@/ui/sidebar";
import { useCan } from "@/components/hooks/use-can";
import { useVideoListStore } from "@/components/review/browser/stores/video-list-store";

// Needs videos:manage, and only while the list is a column; a sheet has no room to organize in.
// The flag outlives a sign-out in the same tab, so the permission is read alongside it.
export function useOrganizing(): boolean {
    const organizing = useVideoListStore((s) => s.organizing);
    const canManageVideos = useCan("videos:manage");
    const { isMobile } = useSidebar();

    return organizing && canManageVideos && !isMobile;
}
