import { useEffect } from 'react';

/**
 * The last focused element outside any dialog, menu or list: where focus returns when a dialog
 * closes.
 */
let lastOutside: HTMLElement | undefined;

const IGNORED =
  '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"], [role="option"], [data-radix-popper-content-wrapper]';

function note(el: Element | undefined) {
  if (el instanceof HTMLElement && !el.closest(IGNORED)) lastOutside = el;
}

/** A click on a trigger comes before its popover takes focus, so note the button too */
if (typeof document !== 'undefined') {
  document.addEventListener('focusin', (event) => {
    if (event.target instanceof Element) note(event.target);
  });
  document.addEventListener(
    'pointerdown',
    (event) => {
      if (event.target instanceof Element)
        note(event.target.closest('button, [role="combobox"]') ?? undefined);
    },
    true,
  );
}

/** Dialogs here have no trigger element, so Radix cannot return focus: put it back on close. */
export default function useReturnFocus() {
  useEffect(() => {
    const target = lastOutside;
    return () => {
      setTimeout(() => {
        if (target?.isConnected && !document.querySelector('[role="dialog"]')) target.focus();
      }, 0);
    };
  }, []);
}
