import { useState, type ReactNode } from "react";
import { Plus } from "lucide-react";
import { useTranslations } from "next-intl";
import { ContextMenu, ContextMenuContent, ContextMenuItem } from "@/components/ui/context-menu";

type Props = {
    onSelect: () => void;
    // Holds the ContextMenuTrigger; `open` lets the row show which one the menu belongs to.
    children: (open: boolean) => ReactNode;
};

export function UploadContextMenu({ onSelect, children }: Props) {
    const t = useTranslations("video-upload");
    const [open, setOpen] = useState(false);

    return (
        <ContextMenu onOpenChange={setOpen}>
            {children(open)}

            <ContextMenuContent>
                <ContextMenuItem onSelect={onSelect}>
                    <Plus />
                    {t("title")}
                </ContextMenuItem>
            </ContextMenuContent>
        </ContextMenu>
    );
}
