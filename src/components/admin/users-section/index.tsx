"use client";

import { useEffect, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { api, readError } from "@/api";
import { useAuthStore } from "@/components/stores/auth-store";
import { AdminSection } from "@/components/admin/admin-section";
import { UserRow, type ListedUser } from "@/components/admin/users-section/user-row";
import { ROLES } from "@/lib/role";
import { CsvActions } from "@/components/controls/csv-actions";
import { SidebarSearchInput } from "@/components/controls/sidebar-search-input";
import { CreateUserForm } from "@/components/admin/users-section/create-user-form";
import { Table, TableBody, TableHead, TableHeader, TableRow } from "@/ui/table";
import { Spinner } from "@/ui/spinner";

const HIGHLIGHT_MS = 2500;

export function UsersSection() {
    const t = useTranslations("admin-settings");
    const { userId: selfId } = useAuthStore();

    const [users, setUsers] = useState<ListedUser[]>([]);
    const [assignableRoles, setAssignableRoles] = useState<{ id: string; name: string; builtIn: boolean }[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const [justAddedId, setJustAddedId] = useState<string | null>(null);
    const [filter, setFilter] = useState("");
    const listRef = useRef<HTMLDivElement>(null);

    async function loadUsers(): Promise<ListedUser[]> {
        const res = await api.admin.users.$get();
        if (res.status !== 200) {
            throw new Error(await readError(res));
        }
        return (await res.json()).users;
    }

    async function loadAssignableRoles() {
        const res = await api.admin.roles.$get();
        if (res.status !== 200) {
            throw new Error(await readError(res));
        }

        // The guest role comes from logging in as a guest, never from assignment.
        return (await res.json()).roles
            .filter(role => !(role.builtIn && role.name === "guest"))
            .map(({ id, name, builtIn }) => ({ id, name, builtIn }));
    }

    function roleLabel(role: { name: string }): string {
        const known = ROLES.find(name => name === role.name);

        return known ? t(`roles.builtIn.${known}`) : role.name;
    }

    useEffect(() => {
        let cancelled = false;

        void (async () => {
            try {
                const [rows, roles] = await Promise.all([loadUsers(), loadAssignableRoles()]);
                if (!cancelled) {
                    setUsers(rows);
                    setAssignableRoles(roles);
                }
            } catch (e) {
                if (!cancelled) setError(`${t("users.loadFailed")}: ${e instanceof Error ? e.message : String(e)}`);
            } finally {
                if (!cancelled) setLoading(false);
            }
        })();

        return () => { cancelled = true; };
    }, []);

    async function onRolesChange(user: ListedUser, roleIds: string[]) {
        const previous = user.roles;

        // Optimistic so a checkbox does not snap back while the request is in flight.
        const roles = assignableRoles.filter(role => roleIds.includes(role.id));
        setUsers(rows => rows.map(r => r.id === user.id ? { ...r, roles } : r));

        try {
            const res = await api.admin["role-update"].$patch({ json: { userId: user.id, roleIds } });
            if (res.status !== 200) {
                throw new Error(await readError(res));
            }

            const saved = (await res.json()).roles;
            setUsers(rows => rows.map(r => r.id === user.id ? { ...r, roles: saved } : r));
        } catch (e) {
            setUsers(rows => rows.map(r => r.id === user.id ? { ...r, roles: previous } : r));
            toast.error(e instanceof Error ? e.message : String(e));
        }
    }

    async function onActiveChange(user: ListedUser, active: boolean) {
        setError(null);
        setUsers(rows => rows.map(r => r.id === user.id ? { ...r, active } : r));

        try {
            const res = await api.admin["user-active"].$patch({ json: { userId: user.id, active } });
            if (res.status !== 200) {
                throw new Error(await readError(res));
            }
        } catch (e) {
            setUsers(rows => rows.map(r => r.id === user.id ? { ...r, active: !active } : r));
            setError(`${t("users.activeFailed")}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    async function onImported() {
        setError(null);
        try {
            setUsers(await loadUsers());
        } catch (e) {
            setError(`${t("users.loadFailed")}: ${e instanceof Error ? e.message : String(e)}`);
        }
    }

    async function onCreated(createdEmail: string) {
        // The create route returns no row, so refetch to pick up the server-assigned id and date.
        setError(null);
        let rows: ListedUser[];
        try {
            rows = await loadUsers();
        } catch (e) {
            setError(`${t("users.loadFailed")}: ${e instanceof Error ? e.message : String(e)}`);
            return;
        }
        setUsers(rows);

        // Reveal the new user: scroll the list down to it and highlight it briefly.
        const added = rows.find(r => r.email === createdEmail);
        if (!added) return;

        setJustAddedId(added.id);
        requestAnimationFrame(() => {
            const el = listRef.current;
            if (el) el.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
        });
        window.setTimeout(() => setJustAddedId(id => (id === added.id ? null : id)), HIGHLIGHT_MS);
    }

    const roleOptions = assignableRoles.map(role => ({
        id: role.id,
        label: roleLabel(role),
        // The built-in admin role covers every other role.
        exclusive: role.builtIn && role.name === "admin",
    }));

    return (
        <AdminSection title={t("sections.users")}>
            <div className="flex shrink-0 items-center gap-2">
                <div className="flex-1">
                    <SidebarSearchInput value={filter} onChange={setFilter} placeholder={t("users.filterPlaceholder")} />
                </div>
                <CsvActions
                    kind="users"
                    exportCsv={() => api.admin.users.export.$get()}
                    importCsv={(csv) => api.admin.users.import.$post({ json: { csv } })}
                    onImported={() => void onImported()}
                />
            </div>

            {loading ? (
                <div className="flex flex-1 items-center justify-center">
                    <Spinner />
                </div>
            ) : (
                <div ref={listRef} className="flex-1 min-h-0 overflow-y-auto">
                    <Table>
                        <TableHeader>
                            <TableRow>
                                <TableHead>{t("users.columns.displayName")}</TableHead>
                                <TableHead>{t("users.columns.email")}</TableHead>
                                <TableHead>{t("users.columns.role")}</TableHead>
                                <TableHead>{t("users.columns.active")}</TableHead>
                                <TableHead>{t("users.columns.createdAt")}</TableHead>
                                <TableHead>
                                    <span className="sr-only">{t("users.columns.actions")}</span>
                                </TableHead>
                            </TableRow>
                        </TableHeader>
                        <TableBody>
                            {users.filter(user => matches(user, filter)).map(user => (
                                <UserRow
                                    key={user.id}
                                    user={user}
                                    isSelf={user.id === selfId}
                                    justAdded={user.id === justAddedId}
                                    roleOptions={roleOptions}
                                    roleLabel={roleLabel}
                                    onRolesChange={(roleIds) => void onRolesChange(user, roleIds)}
                                    onActiveChange={(active) => onActiveChange(user, active)}
                                />
                            ))}
                        </TableBody>
                    </Table>
                </div>
            )}

            {error && <p className="shrink-0 text-sm text-destructive">{error}</p>}

            <CreateUserForm onCreated={onCreated} />
        </AdminSection>
    );
}

// Every user is already loaded, so the list is narrowed in the browser.
function matches(user: ListedUser, filter: string): boolean {
    const needle = filter.trim().toLowerCase();
    return needle === "" || [user.displayName, user.email ?? ""].some(v => v.toLowerCase().includes(needle));
}
