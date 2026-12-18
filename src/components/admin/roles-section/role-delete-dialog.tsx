"use client";

import { useId, useState } from "react";
import { useTranslations } from "next-intl";
import { FormDialog } from "@/components/controls/form-dialog";
import type { ListedRole } from "@/components/admin/roles-section/role-row";
import { Label } from "@/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/ui/select";

export function RoleDeleteDialog({ role, destinationRoles, onSubmit, onClose }: {
    role: Pick<ListedRole, "name" | "userCount">;
    destinationRoles: { id: string; label: string }[];
    onSubmit: (destinationRoleId: string) => void;
    onClose: () => void;
}) {
    const t = useTranslations("admin-settings");
    const id = useId();

    const [destinationRoleId, setDestinationRoleId] = useState("");

    return (
        <FormDialog
            open
            onClose={onClose}
            title={t("roles.deleteLabel", { name: role.name })}
            onSubmit={() => onSubmit(destinationRoleId)}
            submitLabel={t("roles.delete")}
            cancelLabel={t("roles.cancel")}
            destructive
            submitDisabled={destinationRoleId === ""}
        >
            <p className="text-sm">{t("roles.holders", { count: role.userCount })}</p>

            <div className="grid gap-2">
                <Label htmlFor={`${id}-destination`}>{t("roles.destination")}</Label>
                <Select value={destinationRoleId} onValueChange={setDestinationRoleId}>
                    <SelectTrigger id={`${id}-destination`}>
                        <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                        {destinationRoles.map(destinationRole => (
                            <SelectItem key={destinationRole.id} value={destinationRole.id}>{destinationRole.label}</SelectItem>
                        ))}
                    </SelectContent>
                </Select>
            </div>
        </FormDialog>
    );
}
