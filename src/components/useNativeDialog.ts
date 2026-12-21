import { useEffect, useRef, type RefObject } from "react";

/**
 * Opens a <dialog> as a native modal once, on mount, and reports a real close
 * (Esc, a close button, form method="dialog") through `onClose`.
 *
 * `dialog.close()` fires its "close" event later, as a queued task. Re-running the
 * open/close effect on every parent render (an inline `onClose` prop) used to close
 * the dialog and then hear that queued event as the user cancelling, so dialogs
 * vanished the moment anything re-rendered. Here the effect runs once, `onClose`
 * is read from a ref, and a close event that arrives while the dialog is open
 * again (React StrictMode mounts twice in development) is ignored as stale.
 */
export function useNativeDialog(
  dialogRef: RefObject<HTMLDialogElement | null>,
  onClose: () => void
): void {
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (!dialog) return;
    if (!dialog.open && typeof dialog.showModal === "function") {
      dialog.showModal();
    }
    const handleClose = () => {
      if (dialog.open) return;
      onCloseRef.current();
    };
    dialog.addEventListener("close", handleClose);
    return () => {
      dialog.removeEventListener("close", handleClose);
      if (dialog.open) dialog.close();
    };
  }, [dialogRef]);
}

/**
 * True while a native modal <dialog> (model download, Table editor, Flipbook) is open.
 * Keyboard shortcuts of the layers underneath check this, so Esc or an arrow key acts
 * on the dialog only instead of also closing or paging the view behind it.
 */
export function isNativeDialogOpen(): boolean {
  return typeof document !== "undefined" && document.querySelector("dialog[open]") !== null;
}
