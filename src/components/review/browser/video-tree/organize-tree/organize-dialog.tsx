import { useTranslations } from "next-intl";
import { CircleAlert, TriangleAlert } from "lucide-react";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/ui/dialog";
import { Button } from "@/ui/button";

export type OrganizeDialogProps = {
    title: string;
    message: string;
    onClose: () => void;
    // Given with its button's label when the dialog waits for a yes, such as before a folder is deleted.
    confirm?: { label: string; onConfirm: () => void };
};

// What organize mode has to say in a dialog: why a move or a delete was refused, or a question before deleting.
export function OrganizeDialog({ title, message, onClose, confirm }: OrganizeDialogProps) {
    const t = useTranslations("video-list-panel.organize.dialog");

    return (
        <Dialog
            open
            onOpenChange={(open) => {
                if (!open) {
                    onClose();
                }
            }}
        >
            <DialogContent className="sm:max-w-md">
                <DialogHeader>
                    <div className="flex items-center gap-2">
                        {confirm ? <TriangleAlert className="size-5 text-destructive" /> : <CircleAlert className="size-5 text-info" />}
                        <DialogTitle>{title}</DialogTitle>
                    </div>
                    <DialogDescription>{message}</DialogDescription>
                </DialogHeader>

                <DialogFooter>
                    {confirm ? (
                        <>
                            <Button variant="outline" onClick={onClose}>{t("cancel")}</Button>
                            <Button variant="destructive" onClick={confirm.onConfirm}>{confirm.label}</Button>
                        </>
                    ) : (
                        <Button onClick={onClose}>{t("close")}</Button>
                    )}
                </DialogFooter>
            </DialogContent>
        </Dialog>
    );
}
