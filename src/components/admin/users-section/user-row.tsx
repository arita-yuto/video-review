"use client";

import { useState } from "react";
import { useTranslations } from "next-intl";
import { useLocale } from "@/app/locale-provider";
import { TableCell, TableRow } from "@/ui/table";
import { Switch } from "@/ui/switch";
import { KeyRound } from "lucide-react";
import { IconAction } from "@/components/admin/icon-action";
import { ResetPasswordDialog } from "@/components/admin/users-section/reset-password-dialog";
import { RoleSelect, type RoleOption } from "@/components/admin/users-section/role-select";
import type { User } from "@/lib/db-types";
export type ListedUser = Omit<User, "role"> & { roles: { id: string; name: string }[] };

export function UserRow({ user, roleOptions, roleLabel, isSelf, justAdded, onRolesChange, onActiveChange }: {
    user: ListedUser;
    roleOptions: RoleOption[];
    roleLabel: (role: { name: string }) => string;
    isSelf: boolean;
    justAdded: boolean;
    onRolesChange: (roleIds: string[]) => void;
    onActiveChange: (active: boolean) => void;
}) {
    const t = useTranslations("admin-settings");
    const { locale } = useLocale();
    const [resettingPassword, setResettingPassword] = useState(false);

    return (
        <TableRow data-state={justAdded ? "selected" : undefined}>
            <TableCell>{user.displayName}</TableCell>
            <TableCell>
                {user.email ?? <span className="text-muted-foreground">-</span>}
            </TableCell>
            <TableCell>
                <RoleSelect
                    options={roleOptions}
                    heldLabels={user.roles.map(roleLabel)}
                    value={user.roles.map(role => role.id)}
                    label={t("users.rolesLabel", { name: user.displayName })}
                    // Never let an admin demote themselves, so at least one admin always remains.
                    disabled={isSelf}
                    onChange={onRolesChange}
                />
            </TableCell>
            <TableCell>
                <Switch
                    checked={user.active}
                    onCheckedChange={onActiveChange}
                    disabled={isSelf}
                    aria-label={t("users.activeLabel", { name: user.displayName })}
                />
            </TableCell>
            <TableCell>{new Date(user.createdAt).toLocaleDateString(locale)}</TableCell>
            <TableCell className="text-right">
                {!isSelf && (
                    <IconAction
                        icon={KeyRound}
                        tooltip={t("users.resetPassword.open")}
                        label={t("users.resetPassword.label", { name: user.displayName })}
                        onClick={() => setResettingPassword(true)}
                    />
                )}
                {resettingPassword && <ResetPasswordDialog user={user} onClose={() => setResettingPassword(false)} />}
            </TableCell>
        </TableRow>
    );
}
