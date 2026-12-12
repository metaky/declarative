import React, { useEffect, useRef } from 'react';

export interface ModalDialogProps {
  isOpen: boolean;
  onClose: () => void;
  labelledBy: string;
  describedBy?: string;
  role?: 'dialog' | 'alertdialog';
  initialFocusRef?: React.RefObject<HTMLElement | null>;
  returnFocusRef?: React.RefObject<HTMLElement | null>;
  backdropClassName?: string;
  dialogClassName?: string;
  panelClassName?: string;
  closeOnBackdropClick?: boolean;
  children: React.ReactNode;
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'area[href]',
  'button:not([disabled])',
  'input:not([disabled]):not([type="hidden"])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  'iframe',
  'object',
  'embed',
  '[contenteditable="true"]',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

let openModalCount = 0;
let previousBodyOverflow: string | null = null;
let previousHtmlOverflow: string | null = null;

type ScrollLockDocument = {
  body: { style: { overflow: string } };
  documentElement: { style: { overflow: string } };
};

export function __resetScrollLockForTests(): void {
  openModalCount = 0;
  previousBodyOverflow = null;
  previousHtmlOverflow = null;
}

export function lockBackgroundScroll(
  doc: ScrollLockDocument | undefined = typeof document === 'undefined' ? undefined : document
): () => void {
  if (!doc) {
    return () => {};
  }

  if (openModalCount === 0) {
    previousBodyOverflow = doc.body.style.overflow;
    previousHtmlOverflow = doc.documentElement.style.overflow;
    doc.body.style.overflow = 'hidden';
    doc.documentElement.style.overflow = 'hidden';
  }
  openModalCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    openModalCount = Math.max(0, openModalCount - 1);
    if (openModalCount === 0) {
      doc.body.style.overflow = previousBodyOverflow ?? '';
      doc.documentElement.style.overflow = previousHtmlOverflow ?? '';
      previousBodyOverflow = null;
      previousHtmlOverflow = null;
    }
  };
}

export interface DialogRectLike {
  left: number;
  right: number;
  top: number;
  bottom: number;
}

export function isPointOutsideRect(clientX: number, clientY: number, rect: DialogRectLike): boolean {
  return (
    clientX < rect.left ||
    clientX > rect.right ||
    clientY < rect.top ||
    clientY > rect.bottom
  );
}

export interface BackdropDismissCheck {
  closeOnBackdropClick: boolean;
  startedOnBackdrop: boolean;
  isTargetDialog: boolean;
  detail: number;
  clientX: number;
  clientY: number;
  rect: DialogRectLike;
}

export function shouldDismissOnBackdropClick({
  closeOnBackdropClick,
  startedOnBackdrop,
  isTargetDialog,
  detail,
  clientX,
  clientY,
  rect,
}: BackdropDismissCheck): boolean {
  if (!closeOnBackdropClick || !startedOnBackdrop || !isTargetDialog || detail === 0) {
    return false;
  }
  return isPointOutsideRect(clientX, clientY, rect);
}

function getFocusableElements(container: HTMLElement): HTMLElement[] {
  return Array.from(container.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter((element) => {
    if (element.hasAttribute('disabled') || element.getAttribute('aria-hidden') === 'true') {
      return false;
    }
    const style = window.getComputedStyle(element);
    if (style.display === 'none' || style.visibility === 'hidden') {
      return false;
    }
    return element.getClientRects().length > 0;
  });
}

export function canReceiveFocus(element: HTMLElement | null | undefined): element is HTMLElement {
  if (!element || !element.isConnected) return false;
  if (element.closest('dialog:not([open])')) return false;
  if (element.hasAttribute('disabled')) return false;
  return element.getClientRects().length > 0;
}

/**
 * Shared accessible modal wrapper backed by the native HTML `<dialog>` element.
 *
 * Uses `HTMLDialogElement.prototype.showModal()` for browser Top Layer placement,
 * native backdrop rendering, background inertness, and stacked `Escape` handling.
 * Safely falls back to the `open` attribute with fixed overlay positioning without
 * throwing on legacy browsers that do not implement `showModal()`.
 */
export const ModalDialog: React.FC<ModalDialogProps> = ({
  isOpen,
  onClose,
  labelledBy,
  describedBy,
  role,
  initialFocusRef,
  returnFocusRef,
  backdropClassName = 'backdrop:bg-gray-900/60 backdrop:backdrop-blur-sm',
  dialogClassName = 'w-[calc(100%-2rem)] max-w-lg',
  panelClassName = 'relative w-full bg-white rounded-3xl shadow-2xl',
  closeOnBackdropClick = true,
  children,
}) => {
  const dialogRef = useRef<HTMLDialogElement | null>(null);
  const onCloseRef = useRef(onClose);
  const initialFocusRefHolder = useRef(initialFocusRef);
  const returnFocusRefHolder = useRef(returnFocusRef);
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);
  const pointerDownOnBackdropRef = useRef(false);

  useEffect(() => {
    onCloseRef.current = onClose;
    initialFocusRefHolder.current = initialFocusRef;
    returnFocusRefHolder.current = returnFocusRef;
  }, [onClose, initialFocusRef, returnFocusRef]);

  useEffect(() => {
    if (!isOpen) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    pointerDownOnBackdropRef.current = false;
    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const releaseScrollLock = lockBackgroundScroll();
    const supportsShowModal = typeof dialog.showModal === 'function';
    let isUsingFallback = false;
    let isCleaningUp = false;

    if (supportsShowModal && dialog.isConnected) {
      if (!dialog.open) {
        try {
          dialog.showModal();
        } catch {
          isUsingFallback = true;
          dialog.setAttribute('open', '');
        }
      }
    } else {
      isUsingFallback = true;
      if (!dialog.hasAttribute('open')) {
        dialog.setAttribute('open', '');
      }
    }

    if (isUsingFallback) {
      dialog.setAttribute('aria-modal', 'true');
    } else {
      dialog.removeAttribute('aria-modal');
    }

    const focusTarget = initialFocusRefHolder.current?.current ?? dialog;
    if (focusTarget && typeof focusTarget.focus === 'function') {
      focusTarget.focus();
    }

    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };

    const handleClose = () => {
      if (!isCleaningUp) {
        onCloseRef.current();
      }
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && isUsingFallback) {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }

      if (event.key !== 'Tab') return;

      const focusables = getFocusableElements(dialog);
      if (focusables.length === 0) {
        event.preventDefault();
        dialog.focus();
        return;
      }

      const first = focusables[0];
      const last = focusables[focusables.length - 1];
      const active = document.activeElement;

      if (event.shiftKey) {
        if (active === first || active === dialog || !dialog.contains(active)) {
          event.preventDefault();
          last.focus();
        }
      } else if (active === last || !dialog.contains(active)) {
        event.preventDefault();
        first.focus();
      }
    };

    dialog.addEventListener('cancel', handleCancel);
    dialog.addEventListener('close', handleClose);
    dialog.addEventListener('keydown', handleKeyDown);

    return () => {
      isCleaningUp = true;
      pointerDownOnBackdropRef.current = false;
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('close', handleClose);
      dialog.removeEventListener('keydown', handleKeyDown);

      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }
      dialog.removeAttribute('aria-modal');

      releaseScrollLock();

      const explicitReturnTarget = returnFocusRefHolder.current?.current;
      const fallbackReturnTarget = previouslyFocusedRef.current;

      if (canReceiveFocus(explicitReturnTarget)) {
        explicitReturnTarget.focus();
      } else if (canReceiveFocus(fallbackReturnTarget)) {
        fallbackReturnTarget.focus();
      }
    };
  }, [isOpen]);

  if (!isOpen) {
    return null;
  }

  const handlePointerDown = (event: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!closeOnBackdropClick || !dialog || event.target !== dialog) {
      pointerDownOnBackdropRef.current = false;
      return;
    }

    pointerDownOnBackdropRef.current = isPointOutsideRect(
      event.clientX,
      event.clientY,
      dialog.getBoundingClientRect()
    );
  };

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    const startedOnBackdrop = pointerDownOnBackdropRef.current;
    pointerDownOnBackdropRef.current = false;

    const dialog = dialogRef.current;
    if (!dialog) return;

    if (
      shouldDismissOnBackdropClick({
        closeOnBackdropClick,
        startedOnBackdrop,
        isTargetDialog: event.target === dialog,
        detail: event.detail,
        clientX: event.clientX,
        clientY: event.clientY,
        rect: dialog.getBoundingClientRect(),
      })
    ) {
      onClose();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      role={role === 'alertdialog' ? 'alertdialog' : undefined}
      aria-labelledby={labelledBy}
      aria-describedby={describedBy}
      tabIndex={-1}
      onPointerDown={handlePointerDown}
      onClick={handleBackdropClick}
      className={`fixed inset-0 z-50 m-auto max-h-none p-0 bg-transparent border-0 overflow-visible rounded-3xl outline-none focus-visible:ring-2 focus-visible:ring-sky-500 focus-visible:ring-offset-2 animate-fade-in ${dialogClassName} ${backdropClassName}`}
    >
      <div className={panelClassName}>{children}</div>
    </dialog>
  );
};
