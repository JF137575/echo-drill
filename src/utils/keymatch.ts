function formatSingleCode(code: string): string {
  const map: Record<string, string> = {
    Tab: 'Tab',
    MouseBack: '后退侧键',
    MouseForward: '前进侧键',
    Space: 'Space',
    Enter: 'Enter',
    NumpadEnter: 'NumEnter',
    Escape: 'Esc',
    Backspace: 'Backspace',
    ArrowRight: '→',
    ArrowLeft: '←',
    ArrowUp: '↑',
    ArrowDown: '↓',
    Backquote: '`',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
  };
  if (map[code]) return map[code];
  if (code.startsWith('Key')) return code.slice(3);
  if (code.startsWith('Digit')) return code.slice(5);
  return code;
}

export function formatKeyCode(binding: string): string {
  if (!binding) return '未设置';
  return binding
    .split('+')
    .map((part) => {
      if (part === 'Ctrl' || part === 'Alt' || part === 'Shift') return part;
      return formatSingleCode(part);
    })
    .join('+');
}

export function recordKeyBindingFromEvent(e: KeyboardEvent): string | null {
  const modifierOnly = [
    'ControlLeft',
    'ControlRight',
    'ShiftLeft',
    'ShiftRight',
    'AltLeft',
    'AltRight',
    'MetaLeft',
    'MetaRight',
  ];
  if (modifierOnly.includes(e.code)) return null;

  const parts: string[] = [];
  if (e.ctrlKey || e.metaKey) parts.push('Ctrl');
  if (e.altKey) parts.push('Alt');
  if (e.shiftKey) parts.push('Shift');
  parts.push(e.code === 'NumpadEnter' ? 'Enter' : e.code);
  return parts.join('+');
}

export function matchesKeyBinding(e: KeyboardEvent, targetBinding: string): boolean {
  if (!targetBinding) return false;
  const parts = targetBinding.split('+');
  const mainCode = parts[parts.length - 1];
  const needCtrl = parts.includes('Ctrl');
  const needAlt = parts.includes('Alt');
  const needShift = parts.includes('Shift');

  const hasCtrl = e.ctrlKey || e.metaKey;
  if (hasCtrl !== needCtrl || e.altKey !== needAlt || e.shiftKey !== needShift) {
    return false;
  }

  if (mainCode === 'Enter') {
    return e.code === 'Enter' || e.code === 'NumpadEnter' || e.key === 'Enter';
  }
  if (mainCode === 'Space') {
    return e.code === 'Space' || e.key === ' ';
  }
  if (mainCode === 'Tab') {
    return e.code === 'Tab' || e.key === 'Tab';
  }
  return e.code === mainCode;
}

export function matchesPlaybackShortcut(event: KeyboardEvent, binding: string): boolean {
  if (matchesKeyBinding(event, binding)) return true;
  if (!matchesKeyBinding(event, 'Tab')) return false;
  const target = event.target;
  return !(target instanceof HTMLElement && target.closest(':focus-visible'));
}

export function formatPlaybackShortcut(binding: string): string {
  return !binding || binding === 'Tab' ? 'Tab' : `${formatKeyCode(binding)} / Tab`;
}
