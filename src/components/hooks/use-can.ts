import type { Permission } from "@/lib/role";
import { useAuthStore } from "@/components/stores/auth-store";

type VideoPermissions = { permissions: readonly Permission[] };

export function useCan(permission: Permission): boolean;
export function useCan(permission: Permission, video: VideoPermissions | null): boolean;
export function useCan(permission: Permission, video?: VideoPermissions | null): boolean {
    const grantedByAnyRole = useAuthStore((s) => s.permissions.includes(permission));

    // With a video the answer is about that video; without one it is whether any video or screen allows it.
    if (video === undefined) {
        return grantedByAnyRole;
    }

    return video !== null && video.permissions.includes(permission);
}
