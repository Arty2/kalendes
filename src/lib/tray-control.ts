// Keyboard reach into the events tray. StatusBar owns the tray's DOM and its
// open state, and registers how to act on them; App's shortcut handler only asks.
//
// Select: Ctrl/⌘+A over the open tray selects the tray's text alone, not the
// whole page. A browser assistant asked about a page works from the selected
// text when there is one (Edge's "Ask Copilot" on a selection, its sidebar
// with text selected), and sites have no other way to point it at a part of
// the page.

export type TrayControls = {
  // True when the tray was open and took the selection; false leaves the
  // browser's own select-all.
  select: () => boolean;
  // Open or close the tray; false when it can't (a locked kiosk).
  toggle: () => boolean;
};

let controls: TrayControls | null = null;

export function registerTrayControls(c: TrayControls): () => void {
  controls = c;
  return () => {
    if (controls === c) controls = null;
  };
}

export function selectTray(): boolean {
  return controls?.select() ?? false;
}

export function toggleTray(): boolean {
  return controls?.toggle() ?? false;
}

// Whether a selection still lies within `root` (both ends), so the tray can
// leave its selecting state once the selection moves elsewhere or collapses.
export function selectionWithin(sel: Selection | null, root: Node | null | undefined): boolean {
  if (!sel || !root || sel.isCollapsed || sel.rangeCount === 0) return false;
  return root.contains(sel.anchorNode) && root.contains(sel.focusNode);
}
