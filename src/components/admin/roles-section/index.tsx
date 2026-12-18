"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { toast } from "sonner";
import { api, readError } from "@/api";
import { AdminSection } from "@/components/admin/admin-section";
import { AccessFoldersDialog, type FolderAccess } from "@/components/admin/roles-section/access-folders-dialog";
import { buildFolderTree } from "@/components/admin/roles-section/folder-tree";
import { RoleDeleteDialog } from "@/components/admin/roles-section/role-delete-dialog";
import { PermissionCheckboxes } from "@/components/admin/roles-section/permission-checkboxes";
import { RoleRow, type ListedRole, type RoleChanges } from "@/components/admin/roles-section/role-row";
import { Button } from "@/ui/button";
import { Checkbox } from "@/ui/checkbox";
import { Spinner } from "@/ui/spinner";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/ui/table";
import { PERMISSIONS, ROLES } from "@/lib/role";

type ServerRole = Omit<ListedRole, "key" | "id" | "permissions"> & { id: string; permissions: string[] };

export function RolesSection() {
    const t = useTranslations("admin-settings");

    const [builtInRoles, setBuiltInRoles] = useState<ListedRole[]>([]);
    const [roles, setRoles] = useState<ListedRole[]>([]);
    const [folderEditedRoleKey, setFolderEditedRoleKey] = useState<string | null>(null);
    const [deletedRoleKey, setDeletedRoleKey] = useState<string | null>(null);
    const [folderKeys, setFolderKeys] = useState<string[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);
    const addedRowCount = useRef(0);
    const folderTree = useMemo(() => buildFolderTree(folderKeys), [folderKeys]);
    const folderEditedRole = roles.find(role => role.key === folderEditedRoleKey);
    const deletedRole = roles.find(role => role.key === deletedRoleKey);

    useEffect(() => {
        let cancelled = false;

        void (async () => {
            try {
                const [rolesRes, foldersRes] = await Promise.all([api.admin.roles.$get(), api.videos.folders.$get()]);
                if (rolesRes.status !== 200) {
                    throw new Error(await readError(rolesRes));
                }

                if (foldersRes.status !== 200) {
                    throw new Error(await readError(foldersRes));
                }

                const loaded = (await rolesRes.json()).roles;
                const keys = await foldersRes.json();
                if (cancelled) {
                    return;
                }

                setBuiltInRoles(loaded.filter(role => role.builtIn).map(role => listedRole(role.id, role)));
                setRoles(loaded.filter(role => !role.builtIn).map(role => listedRole(role.id, role)));
                setFolderKeys(keys);
            } catch (e) {
                if (!cancelled) {
                    setError(e instanceof Error ? e.message : String(e));
                }
            } finally {
                if (!cancelled) {
                    setLoading(false);
                }
            }
        })();

        return () => { cancelled = true; };
    }, []);

    function builtInName(role: ListedRole): string {
        const known = ROLES.find(name => name === role.name);

        return known ? t(`roles.builtIn.${known}`) : role.name;
    }

    function builtInFolders(role: ListedRole): string {
        return role.allFolders ? t("roles.allFolders") : t("roles.guestFolders");
    }

    function addRole() {
        addedRowCount.current += 1;
        setRoles(roles => [...roles, { key: `new-${addedRowCount.current}`, id: null, name: "", permissions: ["videos:review"], allFolders: true, folders: [], exactFolders: [], userCount: 0 }]);
    }

    async function createRole(role: ListedRole) {
        setRoles(roles => roles.map(other => other.key === role.key ? { ...other, creating: true } : other));

        try {
            const res = await api.admin.roles.$post({
                json: { name: role.name, permissions: role.permissions, allFolders: role.allFolders, folders: role.folders, exactFolders: role.exactFolders },
            });
            if (res.status !== 200) {
                throw new Error(await readError(res));
            }

            const created = listedRole(role.key, await res.json());
            setRoles(roles => roles.map(other => other.key === role.key ? created : other));
        } catch (e) {
            setRoles(roles => roles.filter(other => other.key !== role.key));
            toast.error(e instanceof Error ? e.message : String(e));
        }
    }

    async function changeRole(role: ListedRole, changes: RoleChanges) {
        // Optimistic so a checkbox does not snap back while the request is in flight.
        setRoles(roles => roles.map(other => other.key === role.key ? { ...other, ...changes } : other));

        // Naming a new row creates it; its other changes stay in the row until then.
        if (role.id === null) {
            if (changes.name !== undefined) {
                await createRole({ ...role, ...changes });
            }

            return;
        }

        try {
            const res = await api.admin.roles[":id"].$patch({ param: { id: role.id }, json: changes });
            if (res.status !== 200) {
                throw new Error(await readError(res));
            }

            const saved = listedRole(role.key, await res.json());
            setRoles(roles => roles.map(other => other.key === role.key ? saved : other));
        } catch (e) {
            setRoles(roles => roles.map(other => other.key === role.key ? role : other));
            toast.error(e instanceof Error ? e.message : String(e));
        }
    }

    function destinationRoles(role: ListedRole) {
        const builtIn = builtInRoles.filter(other => other.name === "viewer");
        const custom = roles.filter(other => other.key !== role.key && !other.creating);

        return [...builtIn, ...custom].flatMap(other => other.id === null ? [] : [{ id: other.id, label: builtInName(other) }]);
    }

    async function reloadUserCounts() {
        const res = await api.admin.roles.$get();
        if (res.status !== 200) {
            return;
        }

        const loadedRoles = (await res.json()).roles;
        const loadedUserCount = (role: ListedRole) => loadedRoles.find(other => other.id === role.id)?.userCount ?? role.userCount;

        setRoles(roles => roles.map(role => ({ ...role, userCount: loadedUserCount(role) })));
    }

    async function deleteRole(role: ListedRole, destinationRoleId?: string) {
        if (role.id === null) {
            setRoles(roles => roles.filter(other => other.key !== role.key));
            return;
        }

        if (role.userCount > 0 && destinationRoleId === undefined) {
            setDeletedRoleKey(role.key);
            return;
        }

        try {
            const res = await api.admin.roles[":id"].$delete({ param: { id: role.id }, query: { destinationRoleId } });
            if (res.status !== 200) {
                throw new Error(await readError(res));
            }

            setRoles(roles => roles.filter(other => other.key !== role.key));

            if (destinationRoleId !== undefined) {
                await reloadUserCounts();
            }
        } catch (e) {
            toast.error(e instanceof Error ? e.message : String(e));
        }
    }

    function submitDelete(role: ListedRole, destinationRoleId: string) {
        setDeletedRoleKey(null);
        void deleteRole(role, destinationRoleId);
    }

    function submitFolders(role: ListedRole, access: FolderAccess) {
        setFolderEditedRoleKey(null);
        void changeRole(role, access);
    }

    if (loading) {
        return (
            <AdminSection title={t("sections.roles")}>
                <div className="flex flex-1 items-center justify-center">
                    <Spinner />
                </div>
            </AdminSection>
        );
    }

    return (
        <AdminSection title={t("sections.roles")}>
            <div className="min-h-0 flex-1 space-y-2 overflow-y-auto">
                <Table>
                    <TableHeader>
                        <TableRow>
                            <TableHead>{t("roles.columns.name")}</TableHead>
                            <TableHead>
                                <div className="flex items-center gap-3">
                                    {t("roles.columns.permissions")}

                                    {/* Every role holds videos:review, so it is shown once here and not in each row. */}
                                    <div title={t("roles.permissions.review.covers")} className="flex items-center gap-1.5 font-normal">
                                        {/* Read-only and not disabled, so the box keeps its full colour. */}
                                        <Checkbox checked aria-readonly tabIndex={-1} aria-label={t("roles.permissions.review.label")} className="pointer-events-none" />
                                        {t("roles.permissions.review.label")} +
                                    </div>
                                </div>
                            </TableHead>
                            <TableHead divider>{t("roles.columns.accessFolders")}</TableHead>
                            <TableHead divider>
                                <span className="sr-only">{t("roles.columns.actions")}</span>
                            </TableHead>
                        </TableRow>
                    </TableHeader>
                    <TableBody>
                        {builtInRoles.map(role => (
                            <TableRow key={role.key} aria-label={builtInName(role)}>
                                <TableCell>
                                    {/* px-3 is the inner padding of the name input, so the names of every row start on one line. */}
                                    <div className="px-3">{builtInName(role)}</div>
                                </TableCell>
                                <TableCell>
                                    <PermissionCheckboxes permissions={role.permissions} />
                                </TableCell>
                                <TableCell divider className="w-full max-w-0">
                                    {/* pl-11 is the width of the edit button plus its gap, so the folders of every row start on one line. */}
                                    <div className="pl-11 wrap-anywhere whitespace-normal">{builtInFolders(role)}</div>
                                </TableCell>
                                <TableCell divider />
                            </TableRow>
                        ))}

                        {roles.map(role => (
                            <RoleRow
                                key={role.key}
                                role={role}
                                otherNames={[...builtInRoles, ...roles].filter(other => other.key !== role.key).map(other => other.name)}
                                onChange={(changes) => void changeRole(role, changes)}
                                onEditFolders={() => setFolderEditedRoleKey(role.key)}
                                onDelete={() => void deleteRole(role)}
                            />
                        ))}
                    </TableBody>
                </Table>

                <Button type="button" variant="outline" size="icon-sm" aria-label={t("roles.newRole")} onClick={addRole}>
                    <Plus />
                </Button>
            </div>

            {error && <p className="shrink-0 text-sm text-destructive">{error}</p>}

            {folderEditedRole && (
                <AccessFoldersDialog
                    access={folderEditedRole}
                    folderTree={folderTree}
                    onSubmit={(access) => submitFolders(folderEditedRole, access)}
                    onClose={() => setFolderEditedRoleKey(null)}
                />
            )}

            {deletedRole && (
                <RoleDeleteDialog
                    role={deletedRole}
                    destinationRoles={destinationRoles(deletedRole)}
                    onSubmit={(destinationRoleId) => submitDelete(deletedRole, destinationRoleId)}
                    onClose={() => setDeletedRoleKey(null)}
                />
            )}
        </AdminSection>
    );
}

function listedRole(key: string, role: ServerRole): ListedRole {
    return {
        key,
        id: role.id,
        name: role.name,
        permissions: PERMISSIONS.filter(permission => role.permissions.includes(permission)),
        allFolders: role.allFolders,
        folders: role.folders,
        exactFolders: role.exactFolders,
        userCount: role.userCount,
    };
}
