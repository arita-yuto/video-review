"use client";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api, setTokenSink, setTokenSource } from "@/api";
import type { Permission } from "@/lib/role";
import { LoginType } from "@/lib/auth-types";

interface AuthState {
    displayName: string | null;
    userId: string | null;
    email: string | null;
    permissions: Permission[];
    roles: { id: string; name: string }[];
    provider: LoginType | null;
    token: string | null;

    verifyAuth: () => Promise<string | null>;
    setAuth: (
        userId: string,
        email: string | null,
        permissions: Permission[],
        roles: { id: string; name: string }[],
        token: string,
        displayName: string,
        provider: LoginType,
    ) => void;
    setDisplayName: (name: string) => void;
    replaceToken: (token: string) => void;
    logout: () => void;
}

export const useAuthStore = create<AuthState>()(
    persist(
        (set, get) => ({
            displayName: null,
            userId: null,
            email: null,
            permissions: [],
            roles: [],
            provider: null,
            token: null,
            canUseIssueTracker: false,

            verifyAuth: async () => {
                const token = get().token;
                if (!token) return null;

                try {
                    const res = await api.auth.verify.$post({ json: { token } });
                    if (res.status === 200) {
                        const { decoded } = await res.json();
                        set({ permissions: decoded.permissions, roles: decoded.roles });

                        return decoded.id;
                    }
                } catch {
                    // No answer is not a rejected session, so the token stays.
                    return null;
                }

                get().logout();
                return null;
            },

            setAuth: (userId, email, permissions, roles, token, displayName, provider) => {
                set({ userId, email, permissions, roles, token, displayName, provider });
            },

            setDisplayName: (name) => {
                set({displayName: name})
            },

            replaceToken: (token) => {
                // A response that arrives after logout must not sign the browser back in.
                if (get().token) {
                    set({ token });
                }
            },

            logout: () => {
                void api.auth.logout.$post().catch(() => {});
                set({ userId: null, token: null, provider: null, permissions: [], roles: [] });
            },
        }),
        {
            name: "auth-store",
            version: 1,
            // Version 0 stored a single role; verifyAuth fills permissions and roles from the server.
            migrate: (persisted) => {
                const state: Record<string, unknown> = { ...(persisted as object), permissions: [], roles: [] };
                delete state.role;

                return state as unknown as AuthState;
            },
        },
    ),
);

setTokenSource(() => useAuthStore.getState().token);
setTokenSink((token) => useAuthStore.getState().replaceToken(token));
