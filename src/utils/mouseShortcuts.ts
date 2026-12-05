type SideButton = 'back' | 'forward';

const SIDE_BUTTON_CODES: Record<SideButton, string> = {
  back: 'MouseBack',
  forward: 'MouseForward',
};

function getSideButton(event: MouseEvent): SideButton | undefined {
  if (event.button === 3) return 'back';
  if (event.button === 4) return 'forward';
  return undefined;
}

export function listenForMouseShortcuts(): () => void {
  const pressed = new Set<SideButton>();
  const lastRelease = new Map<SideButton, number>();
  const pendingNative = new Map<SideButton, number>();

  const dispatch = (button: SideButton, event?: MouseEvent) => {
    if (!document.hasFocus()) return;
    const target = event?.target ?? document.activeElement ?? document.body;
    const code = SIDE_BUTTON_CODES[button];
    target.dispatchEvent(new KeyboardEvent('keydown', {
      code,
      key: code,
      bubbles: true,
      cancelable: true,
      ctrlKey: event?.ctrlKey,
      metaKey: event?.metaKey,
      altKey: event?.altKey,
      shiftKey: event?.shiftKey,
    }));
  };

  const cancelNative = (button: SideButton) => {
    clearTimeout(pendingNative.get(button));
    pendingNative.delete(button);
  };

  const handleDown = (event: MouseEvent) => {
    const button = getSideButton(event);
    if (!button) return;
    event.preventDefault();
    pressed.add(button);
    cancelNative(button);
  };

  const handleUp = (event: MouseEvent) => {
    const button = getSideButton(event);
    if (!button) return;
    event.preventDefault();
    pressed.delete(button);
    lastRelease.set(button, performance.now());
    cancelNative(button);
    dispatch(button, event);
  };

  const preventNavigation = (event: MouseEvent) => {
    if (getSideButton(event)) event.preventDefault();
  };

  const clearPending = () => {
    for (const button of pendingNative.keys()) cancelNative(button);
    pressed.clear();
    lastRelease.clear();
  };

  const unsubscribe = window.echoAPI?.onNativeMouseSideButton?.((button) => {
    // Prefer the DOM event when a single press also generates a native browser command.
    const releasedAt = lastRelease.get(button);
    if (pressed.has(button) || pendingNative.has(button) ||
        (releasedAt !== undefined && performance.now() - releasedAt < 75)) return;
    pendingNative.set(button, window.setTimeout(() => {
      pendingNative.delete(button);
      dispatch(button);
    }, 40));
  });

  window.addEventListener('mousedown', handleDown, true);
  window.addEventListener('mouseup', handleUp, true);
  window.addEventListener('auxclick', preventNavigation, true);
  window.addEventListener('blur', clearPending);
  return () => {
    unsubscribe?.();
    clearPending();
    window.removeEventListener('mousedown', handleDown, true);
    window.removeEventListener('mouseup', handleUp, true);
    window.removeEventListener('auxclick', preventNavigation, true);
    window.removeEventListener('blur', clearPending);
  };
}
