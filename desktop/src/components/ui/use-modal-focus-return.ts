import { useRef } from "react";

// Controlled workspace modals open from several actions, without a Radix Trigger.
export function useModalFocusReturn({
  returnFocusTo,
  onOpenAutoFocus,
  onCloseAutoFocus,
}: {
  returnFocusTo?: HTMLElement;
  onOpenAutoFocus?: (event: Event) => void;
  onCloseAutoFocus?: (event: Event) => void;
}) {
  const opener = useRef<HTMLElement | null>(null);
  return {
    onOpenAutoFocus(event: Event) {
      opener.current = returnFocusTo ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      onOpenAutoFocus?.(event);
    },
    onCloseAutoFocus(event: Event) {
      onCloseAutoFocus?.(event);
      const target = opener.current;
      if (event.defaultPrevented || !target?.isConnected || !target.getClientRects().length) return;
      if (target.matches(':disabled, [aria-disabled="true"]') || target.closest("[hidden], [inert]")
        || getComputedStyle(target).visibility !== "visible") return;
      const otherModal = document.querySelector('[role="dialog"][data-state="open"]');
      if (otherModal && !otherModal.contains(target)) return;
      event.preventDefault();
      target.focus();
    },
  };
}
