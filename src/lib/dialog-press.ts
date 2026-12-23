// Telling a deliberate dismissal from a mouse selecting text. Dialogs close on
// a click on their backdrop and on a swipe; a mouse dragging over a field's text
// draws the same strokes, and when it is let go outside the dialog the browser
// sends the click to the backdrop — closing it and losing what was typed.

const FIELD = 'input, textarea, select, [contenteditable]';

export type DismissPress = {
  down: (e: PointerEvent) => void;
  // Whether the stroke now ending may count as a swipe-to-dismiss.
  mayDismiss: (e: PointerEvent) => boolean;
  // Whether a click is a tap on the backdrop itself, begun there too.
  onBackdrop: (e: MouseEvent, backdrop: EventTarget | null | undefined) => boolean;
};

export function createDismissPress(): DismissPress {
  let from: EventTarget | null = null;
  return {
    down(e) {
      from = e.target;
    },
    mayDismiss(e) {
      if (e.pointerType !== 'mouse') return true;
      if (from instanceof Element && from.closest(FIELD)) return false;
      const sel = window.getSelection();
      return !sel || sel.isCollapsed;
    },
    onBackdrop(e, backdrop) {
      const began = from;
      from = null;
      return e.target === backdrop && (began === null || began === backdrop);
    },
  };
}
