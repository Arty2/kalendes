// @vitest-environment happy-dom
import { createDismissPress } from './dialog-press';

function on(target: Element, type: string, pointerType = 'mouse'): PointerEvent {
  const e = new Event(type, { bubbles: true });
  Object.defineProperty(e, 'pointerType', { value: pointerType });
  target.dispatchEvent(e);
  return e as PointerEvent;
}

describe('createDismissPress', () => {
  let dialog: HTMLElement;
  let input: HTMLInputElement;
  beforeEach(() => {
    dialog = document.body.appendChild(document.createElement('div'));
    input = dialog.appendChild(document.createElement('input'));
  });

  it('closes on a tap begun on the backdrop, not on a drag out of a field', () => {
    const press = createDismissPress();
    press.down(on(dialog, 'pointerdown'));
    expect(press.onBackdrop(on(dialog, 'click'), dialog)).toBe(true);
    press.down(on(input, 'pointerdown'));
    expect(press.onBackdrop(on(dialog, 'click'), dialog)).toBe(false);
  });

  it('lets a mouse drag over a field select its text; a finger still swipes', () => {
    const press = createDismissPress();
    press.down(on(input, 'pointerdown'));
    expect(press.mayDismiss(on(dialog, 'pointerup'))).toBe(false);
    expect(press.mayDismiss(on(dialog, 'pointerup', 'touch'))).toBe(true);
    press.down(on(dialog, 'pointerdown'));
    expect(press.mayDismiss(on(dialog, 'pointerup'))).toBe(true);
  });
});
