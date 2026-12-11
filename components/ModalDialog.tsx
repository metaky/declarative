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

function lockBackgroundScroll(): () => void {
  if (typeof document === 'undefined') {
    return () => {};
  }

  if (openModalCount === 0) {
    previousBodyOverflow = document.body.style.overflow;
    previousHtmlOverflow = document.documentElement.style.overflow;
    document.body.style.overflow = 'hidden';
    document.documentElement.style.overflow = 'hidden';
  }
  openModalCount += 1;

  let released = false;
  return () => {
    if (released) return;
    released = true;
    openModalCount = Math.max(0, openModalCount - 1);
    if (openModalCount === 0) {
      document.body.style.overflow = previousBodyOverflow ?? '';
      document.documentElement.style.overflow = previousHtmlOverflow ?? '';
      previousBodyOverflow = null;
      previousHtmlOverflow = null;
    }
  };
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

function canReceiveFocus(element: HTMLElement | null | undefined): element is HTMLElement {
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
 * Safely falls back to the `open` attribute without throwing on legacy browsers
 * that do not implement `showModal()`.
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
  const previouslyFocusedRef = useRef<HTMLElement | null>(null);

  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  useEffect(() => {
    if (!isOpen) return;
    const dialog = dialogRef.current;
    if (!dialog) return;

    previouslyFocusedRef.current =
      document.activeElement instanceof HTMLElement ? document.activeElement : null;

    const releaseScrollLock = lockBackgroundScroll();
    const supportsShowModal = typeof dialog.showModal === 'function';

    if (supportsShowModal) {
      if (!dialog.open) {
        dialog.showModal();
      }
    } else if (!dialog.hasAttribute('open')) {
      dialog.setAttribute('open', '');
    }

    const focusTarget = initialFocusRef?.current ?? dialog;
    if (focusTarget && typeof focusTarget.focus === 'function') {
      focusTarget.focus();
    }

    const handleCancel = (event: Event) => {
      event.preventDefault();
      onCloseRef.current();
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !supportsShowModal) {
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
    dialog.addEventListener('keydown', handleKeyDown);

    return () => {
      dialog.removeEventListener('cancel', handleCancel);
      dialog.removeEventListener('keydown', handleKeyDown);

      if (typeof dialog.close === 'function' && dialog.open) {
        dialog.close();
      } else {
        dialog.removeAttribute('open');
      }

      releaseScrollLock();

      const explicitReturnTarget = returnFocusRef?.current;
      const fallbackReturnTarget = previouslyFocusedRef.current;

      if (canReceiveFocus(explicitReturnTarget)) {
        explicitReturnTarget.focus();
      } else if (canReceiveFocus(fallbackReturnTarget)) {
        fallbackReturnTarget.focus();
      }
    };
  }, [isOpen, initialFocusRef, returnFocusRef]);

  if (!isOpen) {
    return null;
  }

  const handleBackdropClick = (event: React.MouseEvent<HTMLDialogElement>) => {
    if (!closeOnBackdropClick) return;
    const dialog = dialogRef.current;
    if (!dialog || event.target !== dialog) return;

    const rect = dialog.getBoundingClientRect();
    const isClickInsideDialog =
      event.clientX >= rect.left &&
      event.clientX <= rect.right &&
      event.clientY >= rect.top &&
      event.clientY <= rect.bottom;

    if (!isClickInsideDialog) {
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
      onClick={handleBackdropClick}
      className={`m-auto p-0 bg-transparent border-0 overflow-visible outline-none animate-fade-in ${dialogClassName} ${backdropClassName}`}
    >
      <div className={panelClassName}>{children}</div>
    </dialog>
  );
};
