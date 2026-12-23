// @vitest-environment happy-dom
import { describe, it, expect, vi } from 'vitest';
import { handleShortcut, isLetter } from './keyboard';

function key(key: string, init: KeyboardEventInit = {}): KeyboardEvent {
  return new KeyboardEvent('keydown', { key, cancelable: true, ...init });
}

describe('handleShortcut', () => {
  it('plain Enter triggers onEnter (open focused), not onSelect', () => {
    const onEnter = vi.fn();
    const onSelect = vi.fn();
    handleShortcut(key('Enter'), { onEnter, onSelect });
    expect(onEnter).toHaveBeenCalledOnce();
    expect(onSelect).not.toHaveBeenCalled();
  });

  it('Shift+Enter triggers onSelect (select), not onEnter', () => {
    const onEnter = vi.fn();
    const onSelect = vi.fn();
    const e = key('Enter', { shiftKey: true });
    const handled = handleShortcut(e, { onEnter, onSelect });
    expect(onSelect).toHaveBeenCalledOnce();
    expect(onEnter).not.toHaveBeenCalled();
    expect(handled).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });

  it('Ctrl/⌘+Enter no longer selects or opens', () => {
    const onEnter = vi.fn();
    const onSelect = vi.fn();
    handleShortcut(key('Enter', { ctrlKey: true }), { onEnter, onSelect });
    expect(onSelect).not.toHaveBeenCalled();
    expect(onEnter).not.toHaveBeenCalled();
  });

  it('Ctrl/⌘+A triggers onSelectAll, but not in a field, and a refusal keeps the browser\'s', () => {
    const onSelectAll = vi.fn();
    const ev = key('a', { ctrlKey: true });
    expect(handleShortcut(ev, { onSelectAll })).toBe(true);
    expect(ev.defaultPrevented).toBe(true);
    handleShortcut(key('α', { metaKey: true, code: 'KeyA' }), { onSelectAll });
    expect(onSelectAll).toHaveBeenCalledTimes(2);
    const input = document.createElement('input');
    const inField = new KeyboardEvent('keydown', { key: 'a', ctrlKey: true, cancelable: true });
    Object.defineProperty(inField, 'target', { value: input });
    handleShortcut(inField, { onSelectAll });
    expect(onSelectAll).toHaveBeenCalledTimes(2);
    const refused = key('a', { ctrlKey: true });
    expect(handleShortcut(refused, { onSelectAll: () => false })).toBe(false);
    expect(refused.defaultPrevented).toBe(false);
  });

  it('Ctrl/⌘+B triggers onToggleTray, not Ctrl/⌘+J, not with Shift or in a field', () => {
    const onToggleTray = vi.fn();
    handleShortcut(key('b', { ctrlKey: true }), { onToggleTray });
    handleShortcut(key('b', { metaKey: true }), { onToggleTray });
    handleShortcut(key('β', { ctrlKey: true, code: 'KeyB' }), { onToggleTray });
    expect(onToggleTray).toHaveBeenCalledTimes(3);
    const browsers = key('j', { ctrlKey: true });
    handleShortcut(browsers, { onToggleTray });
    expect(browsers.defaultPrevented).toBe(false);
    handleShortcut(key('b', { ctrlKey: true, shiftKey: true }), { onToggleTray });
    handleShortcut(key('b'), { onToggleTray });
    const inField = new KeyboardEvent('keydown', { key: 'b', ctrlKey: true, cancelable: true });
    Object.defineProperty(inField, 'target', { value: document.createElement('textarea') });
    handleShortcut(inField, { onToggleTray });
    expect(onToggleTray).toHaveBeenCalledTimes(3);
  });

  it('Ctrl/⌘+Z triggers onUndo, on a Latin or a Greek layout, but not in a field', () => {
    const onUndo = vi.fn();
    handleShortcut(key('z', { ctrlKey: true }), { onUndo });
    handleShortcut(key('ζ', { metaKey: true, code: 'KeyZ' }), { onUndo });
    expect(onUndo).toHaveBeenCalledTimes(2);
    const input = document.createElement('input');
    const inField = new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, cancelable: true });
    input.dispatchEvent(inField);
    Object.defineProperty(inField, 'target', { value: input });
    handleShortcut(inField, { onUndo });
    handleShortcut(key('z', { ctrlKey: true, shiftKey: true }), { onUndo });
    expect(onUndo).toHaveBeenCalledTimes(2);
  });

  it('Ctrl+/ triggers onSearch', () => {
    const onSearch = vi.fn();
    handleShortcut(key('/', { ctrlKey: true }), { onSearch });
    expect(onSearch).toHaveBeenCalledOnce();
  });

  it('Cmd+, triggers onSettings', () => {
    const onSettings = vi.fn();
    handleShortcut(key(',', { metaKey: true }), { onSettings });
    expect(onSettings).toHaveBeenCalledOnce();
  });

  it('arrows trigger event/row handlers', () => {
    const handlers = {
      onPrevEvent: vi.fn(),
      onNextEvent: vi.fn(),
      onPrevRow: vi.fn(),
      onNextRow: vi.fn(),
    };
    handleShortcut(key('ArrowLeft'), handlers);
    handleShortcut(key('ArrowRight'), handlers);
    handleShortcut(key('ArrowUp'), handlers);
    handleShortcut(key('ArrowDown'), handlers);
    expect(handlers.onPrevEvent).toHaveBeenCalledOnce();
    expect(handlers.onNextEvent).toHaveBeenCalledOnce();
    expect(handlers.onPrevRow).toHaveBeenCalledOnce();
    expect(handlers.onNextRow).toHaveBeenCalledOnce();
  });

  it('Escape triggers onEscape even when focus is in an input', () => {
    const onEscape = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    input.focus();
    const e = key('Escape');
    Object.defineProperty(e, 'target', { value: input });
    handleShortcut(e, { onEscape });
    expect(onEscape).toHaveBeenCalledOnce();
    input.remove();
  });

  it('ignores plain Enter when focus is in an input', () => {
    const onEnter = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = key('Enter');
    Object.defineProperty(e, 'target', { value: input });
    handleShortcut(e, { onEnter });
    expect(onEnter).not.toHaveBeenCalled();
    input.remove();
  });

  it('Ctrl+/ still works inside an input', () => {
    const onSearch = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = key('/', { ctrlKey: true });
    Object.defineProperty(e, 'target', { value: input });
    handleShortcut(e, { onSearch });
    expect(onSearch).toHaveBeenCalledOnce();
    input.remove();
  });

  it('Space triggers onSpace and preventDefaults', () => {
    const onSpace = vi.fn();
    const e = key(' ');
    const handled = handleShortcut(e, { onSpace });
    expect(onSpace).toHaveBeenCalledOnce();
    expect(handled).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });

  it('Shift+Space triggers onCycleMarker, not onSpace', () => {
    const onCycleMarker = vi.fn();
    const onSpace = vi.fn();
    const e = key(' ', { shiftKey: true });
    const handled = handleShortcut(e, { onCycleMarker, onSpace });
    expect(onCycleMarker).toHaveBeenCalledOnce();
    expect(onSpace).not.toHaveBeenCalled();
    expect(handled).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });

  it('plain Space does not trigger onCycleMarker', () => {
    const onCycleMarker = vi.fn();
    const onSpace = vi.fn();
    handleShortcut(key(' '), { onCycleMarker, onSpace });
    expect(onCycleMarker).not.toHaveBeenCalled();
    expect(onSpace).toHaveBeenCalledOnce();
  });

  it('Space is ignored when focus is in an input', () => {
    const onSpace = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = key(' ');
    Object.defineProperty(e, 'target', { value: input });
    handleShortcut(e, { onSpace });
    expect(onSpace).not.toHaveBeenCalled();
    input.remove();
  });

  it('held Space (auto-repeat) is swallowed without re-firing onSpace', () => {
    const onSpace = vi.fn();
    const e = key(' ', { repeat: true });
    const handled = handleShortcut(e, { onSpace });
    expect(onSpace).not.toHaveBeenCalled();
    expect(handled).toBe(true);
    expect(e.defaultPrevented).toBe(true);
  });

  it('bare Google-Calendar keys route to their handlers', () => {
    const handlers = {
      onHelp: vi.fn(), onSearch: vi.fn(), onSettings: vi.fn(), onCreate: vi.fn(),
      onNextPage: vi.fn(), onPrevPage: vi.fn(), onRefresh: vi.fn(), onDelete: vi.fn(),
    };
    const cases: [string, keyof typeof handlers][] = [
      ['?', 'onHelp'],
      ['/', 'onSearch'],
      ['s', 'onSettings'],
      ['c', 'onCreate'],
      ['n', 'onNextPage'],
      ['j', 'onNextPage'],
      ['p', 'onPrevPage'],
      ['k', 'onPrevPage'],
      ['r', 'onRefresh'],
      ['#', 'onDelete'],
      ['Delete', 'onDelete'],
      ['Backspace', 'onDelete'],
    ];
    for (const [k, name] of cases) {
      const e = key(k);
      const handled = handleShortcut(e, { [name]: handlers[name] });
      expect(handlers[name], `key ${k}`).toHaveBeenCalled();
      expect(handled, `key ${k}`).toBe(true);
      expect(e.defaultPrevented, `key ${k}`).toBe(true);
    }
  });

  it('bare keys are ignored when focus is in an input', () => {
    const onCreate = vi.fn();
    const onSearch = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    for (const k of ['c', '/']) {
      const e = key(k);
      Object.defineProperty(e, 'target', { value: input });
      handleShortcut(e, { onCreate, onSearch });
    }
    expect(onCreate).not.toHaveBeenCalled();
    expect(onSearch).not.toHaveBeenCalled();
    input.remove();
  });

  it('Ctrl/⌘+R does NOT trigger onRefresh (browser reload preserved)', () => {
    const onRefresh = vi.fn();
    const e = key('r', { ctrlKey: true });
    const handled = handleShortcut(e, { onRefresh });
    expect(onRefresh).not.toHaveBeenCalled();
    expect(handled).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });

  it('Alt+arrows go to onNudge, never to plain arrow navigation', () => {
    const dirs: [string, string][] = [
      ['ArrowLeft', 'left'], ['ArrowRight', 'right'], ['ArrowUp', 'up'], ['ArrowDown', 'down'],
    ];
    for (const [k, dir] of dirs) {
      const onNudge = vi.fn();
      const onPrevEvent = vi.fn();
      const onNextEvent = vi.fn();
      const onPrevRow = vi.fn();
      const onNextRow = vi.fn();
      const e = key(k, { altKey: true });
      const handled = handleShortcut(e, { onNudge, onPrevEvent, onNextEvent, onPrevRow, onNextRow });
      expect(onNudge, k).toHaveBeenCalledWith(dir, e);
      expect(handled, k).toBe(true);
      expect(e.defaultPrevented, k).toBe(true);
      for (const nav of [onPrevEvent, onNextEvent, onPrevRow, onNextRow]) expect(nav, k).not.toHaveBeenCalled();
    }
  });

  it('a declined Alt+arrow is left to the browser (e.g. Alt+← = Back)', () => {
    const onPrevEvent = vi.fn();
    const e = key('ArrowLeft', { altKey: true });
    const handled = handleShortcut(e, { onNudge: () => false, onPrevEvent });
    expect(handled).toBe(false);
    expect(e.defaultPrevented).toBe(false);
    expect(onPrevEvent).not.toHaveBeenCalled();
  });

  it('a declined onDelete leaves the key unhandled (e.g. a feed event)', () => {
    const onDelete = vi.fn(() => false);
    const e = key('Delete');
    const handled = handleShortcut(e, { onDelete });
    expect(onDelete).toHaveBeenCalledOnce();
    expect(handled).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });

  it('zoom-preset keys trigger onZoomPreset and preventDefault', () => {
    for (const k of ['.', '0', '1', '2', '3', '4', '5']) {
      const onZoomPreset = vi.fn();
      const e = key(k);
      const handled = handleShortcut(e, { onZoomPreset });
      expect(onZoomPreset, `key ${k}`).toHaveBeenCalledWith(k, e);
      expect(handled, `key ${k}`).toBe(true);
      expect(e.defaultPrevented, `key ${k}`).toBe(true);
    }
  });

  it('zoom-preset does not fire when focus is in an input', () => {
    const onZoomPreset = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = key('1');
    Object.defineProperty(e, 'target', { value: input });
    handleShortcut(e, { onZoomPreset });
    expect(onZoomPreset).not.toHaveBeenCalled();
    input.remove();
  });

  it('zoom-preset does not fire with a modifier held', () => {
    const onZoomPreset = vi.fn();
    handleShortcut(key('1', { ctrlKey: true }), { onZoomPreset });
    handleShortcut(key('1', { metaKey: true }), { onZoomPreset });
    expect(onZoomPreset).not.toHaveBeenCalled();
  });

  it('zoom-preset can decline, leaving the event unhandled', () => {
    const onZoomPreset = vi.fn(() => false);
    const e = key('1');
    const handled = handleShortcut(e, { onZoomPreset });
    expect(onZoomPreset).toHaveBeenCalledOnce();
    expect(handled).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });
});

describe('Ctrl/⌘+F', () => {
  it('opens search from anywhere, a text field included, and keeps the browser find off', () => {
    const onFind = vi.fn();
    const input = document.createElement('input');
    document.body.appendChild(input);
    const e = key('f', { ctrlKey: true });
    Object.defineProperty(e, 'target', { value: input });
    expect(handleShortcut(e, { onFind })).toBe(true);
    expect(e.defaultPrevented).toBe(true);
    expect(handleShortcut(key('F', { metaKey: true }), { onFind })).toBe(true);
    expect(onFind).toHaveBeenCalledTimes(2);
    input.remove();
  });

  it("leaves the browser's find when the handler declines", () => {
    const e = key('f', { ctrlKey: true });
    expect(handleShortcut(e, { onFind: () => false })).toBe(false);
    expect(e.defaultPrevented).toBe(false);
  });

  it('leaves Ctrl+Shift+F and Ctrl+Alt+F alone', () => {
    const onFind = vi.fn();
    handleShortcut(key('f', { ctrlKey: true, shiftKey: true }), { onFind });
    handleShortcut(key('f', { ctrlKey: true, altKey: true }), { onFind });
    expect(onFind).not.toHaveBeenCalled();
  });
});

describe('isLetter', () => {
  it('goes by the letter typed on a Latin layout, by position on any other', () => {
    expect(isLetter(key('z', { code: 'KeyY' }), 'z')).toBe(true); // QWERTZ
    expect(isLetter(key('y', { code: 'KeyZ' }), 'z')).toBe(false);
    expect(isLetter(key('ζ', { code: 'KeyZ' }), 'z')).toBe(true); // Greek
  });
});
