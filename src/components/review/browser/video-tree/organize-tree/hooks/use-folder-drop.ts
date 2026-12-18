import { useState } from "react";
import { useTranslations } from "next-intl";
import { useDragDrop } from "@/components/review/browser/video-tree/organize-tree/hooks/use-drag-drop";
import { planMove, TOP, useMovers, type MoveRequest, type MoveSource } from "@/components/review/browser/video-tree/organize-tree/hooks/operations/movers";
import type { OrganizeDialogProps } from "@/components/review/browser/video-tree/organize-tree/organize-dialog";

type Options = {
    // Opens a folder and the folders above it, so a closed one can be dropped into.
    reveal: (path: string) => void;
    // Called with the folder the moved videos and folders ended up in.
    onMoved: (folderKey: string) => void;
};

// Items and folder headers are dragged onto folder headers, the Top node, or an item, which stands for the folder it is in, as in Finder.
export function useFolderDrop({ reveal, onMoved }: Options) {
    const t = useTranslations("video-list-panel.organize.move");
    const { move } = useMovers();
    // Why the last move was refused, until the dialog is closed.
    const [refusal, setRefusal] = useState<string | null>(null);

    const drag = useDragDrop<MoveSource[]>({
        accepts: (sources, path) => planMove(sources, path) !== null,
        onDrop: (sources, path) => {
            const request: MoveRequest = planMove(sources, path)!;

            void move(request).then((refused) => {
                if (refused) {
                    setRefusal(refused);
                    return;
                }

                onMoved(path);
            });
        },
        onLinger: reveal,
    });

    const moveDialog: OrganizeDialogProps | null = refusal === null
        ? null
        : { title: t("title"), message: refusal, onClose: () => setRefusal(null) };

    // Props for the Top node, which only takes folders.
    const dropOnTop = () => ({
        ...drag.dropOn(TOP),
        "data-drop-target": drag.target === TOP,
    });

    return { ...drag, dropOnTop, moveDialog };
}
