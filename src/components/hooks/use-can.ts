import type { Permission } from "@/lib/role";
import { useAuthStore } from "@/components/stores/auth-store";

// The permissions are the union over every role, so a video outside a role's folders can still be refused by the server.
export function useCan(permission: Permission): boolean {
    return useAuthStore((s) => s.permissions.includes(permission));
}
