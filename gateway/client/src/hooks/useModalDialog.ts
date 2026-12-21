import { useLayoutEffect, useRef } from 'react';

/**
 * Open a `<dialog>` as a modal while the component is on the page, with the focus on the
 * safe answer. The parent removes the component to close the dialog, and the browser then
 * puts the focus back on the control that opened it. Used by "Before you leave the easy way".
 *
 * @complexity O(1)
 */
export function useModalDialog() {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const safeAnswerRef = useRef<HTMLButtonElement>(null);

  // A layout effect closes the dialog before React removes it, so the browser puts the focus
  // back. An effect that runs later would lose the focus.
  useLayoutEffect(() => {
    const dialog = dialogRef.current;

    if (!dialog) return;

    dialog.showModal();
    safeAnswerRef.current?.focus();

    return () => dialog.close();
  }, []);

  return { dialogRef, safeAnswerRef };
}
