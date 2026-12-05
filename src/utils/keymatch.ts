export function formatKeyCode(code: string): string {
  if (!code) return '未设置';
  const map: Record<string, string> = {
    Tab: 'Tab',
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

export function matchesKeyBinding(e: KeyboardEvent, targetCode: string): boolean {
  if (!targetCode) return false;
  if (targetCode === 'Enter') {
    return e.code === 'Enter' || e.code === 'NumpadEnter' || e.key === 'Enter';
  }
  if (targetCode === 'Space') {
    return e.code === 'Space' || e.key === ' ';
  }
  if (targetCode === 'Tab') {
    return e.code === 'Tab' || e.key === 'Tab';
  }
  return e.code === targetCode;
}
