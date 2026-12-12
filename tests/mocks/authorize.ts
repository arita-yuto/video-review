import { vi } from "vitest";
import { hasPermission } from "@/lib/role";
import { ServerError } from "@/server/lib/server-error";
import { authorize, roleOf, type AuthIdentity } from "@/server/lib/token";

// Spreads the real token module but forces the login gate to pass, so a route
// test drives the handler rather than the auth check.
export function withAuthorizePass(actual: typeof import("@/server/lib/token")) {
    return {
        ...actual,
        authorize: vi.fn(async () => ({ type: "api-token" as const, role: "admin" as const })),
    };
}

// Makes the mocked authorize judge like the real one for this caller, however many routers on the path call it.
export function authorizeAs(caller: AuthIdentity | null) {
    vi.mocked(authorize).mockImplementation(async (_req, permission) => {
        if (!caller) {
            throw new ServerError("unauthorized", 401);
        }
        if (!hasPermission(roleOf(caller), permission)) {
            throw new ServerError("forbidden", 403);
        }
        return caller;
    });
}
