// ─────────────────────────────────────────────────────────────────────────────
// Keyboard shortcuts — single source of truth for defaults, labels and
// validation. Bindings are stored as KeyboardEvent.code values (layout-safe).
// ─────────────────────────────────────────────────────────────────────────────

export type ShortcutAction =
  | 'startPause'
  | 'reset'
  | 'newTask'
  | 'focusMode'
  | 'modeFocus'
  | 'modeShortBreak'
  | 'modeLongBreak'
  | 'commandPalette'
  | 'openSettings'
  | 'toggleTheme'
  | 'notifications'
  | 'account'

export type ShortcutMap = Record<ShortcutAction, string>

export const DEFAULT_SHORTCUTS: ShortcutMap = {
  startPause: 'Space',
  reset: 'KeyR',
  newTask: 'KeyN',
  focusMode: 'KeyF',
  modeFocus: 'Digit1',
  modeShortBreak: 'Digit2',
  modeLongBreak: 'Digit3',
  commandPalette: 'KeyK',
  openSettings: 'KeyS',
  toggleTheme: 'KeyT',
  notifications: 'KeyO',
  account: 'KeyA',
}

export const SHORTCUT_LABELS: Record<ShortcutAction, string> = {
  startPause: 'Start / Pause',
  reset: 'Reset timer',
  newTask: 'New task',
  focusMode: 'Focus mode',
  modeFocus: 'Switch to Focus',
  modeShortBreak: 'Switch to Short Break',
  modeLongBreak: 'Switch to Long Break',
  commandPalette: 'Command palette',
  openSettings: 'Open settings',
  toggleTheme: 'Toggle theme',
  notifications: 'Open notifications',
  account: 'Open account',
}

export const SHORTCUT_ACTIONS = Object.keys(DEFAULT_SHORTCUTS) as ShortcutAction[]

/** Merge stored overrides onto defaults, dropping unknown/invalid entries. */
export function resolveShortcuts(stored?: Partial<Record<string, unknown>> | null): ShortcutMap {
  const out: ShortcutMap = { ...DEFAULT_SHORTCUTS }
  if (!stored) return out
  for (const a of SHORTCUT_ACTIONS) {
    const v = stored[a]
    if (typeof v === 'string' && isAllowedCode(v)) out[a] = v
  }
  // If stored data contains a duplicate, fall back to defaults to stay safe.
  const codes = Object.values(out)
  return new Set(codes).size === codes.length ? out : { ...DEFAULT_SHORTCUTS }
}

/** Keys that would break typing, navigation, accessibility or browser UX. */
const RESERVED = new Set([
  'Tab',
  'Enter',
  'NumpadEnter',
  'Escape',
  'Backspace',
  'Delete',
  'ArrowUp',
  'ArrowDown',
  'ArrowLeft',
  'ArrowRight',
  'ShiftLeft',
  'ShiftRight',
  'ControlLeft',
  'ControlRight',
  'AltLeft',
  'AltRight',
  'MetaLeft',
  'MetaRight',
  'CapsLock',
  'ContextMenu',
  'OSLeft',
  'OSRight',
  'F5',
  'F11',
  'F12',
  'PageUp',
  'PageDown',
  'Home',
  'End',
])

export function isAllowedCode(code: string): boolean {
  if (!code || RESERVED.has(code)) return false
  return /^(Key[A-Z]|Digit[0-9]|Numpad[0-9]|Space|F([1-9]|10)|Minus|Equal|BracketLeft|BracketRight|Semicolon|Quote|Comma|Period|Slash|Backslash|Backquote)$/.test(
    code,
  )
}

export function labelForCode(code: string): string {
  if (code === 'Space') return 'Space'
  if (code.startsWith('Key')) return code.slice(3)
  if (code.startsWith('Digit')) return code.slice(5)
  if (code.startsWith('Numpad')) return `Num ${code.slice(6)}`
  const map: Record<string, string> = {
    Minus: '-',
    Equal: '=',
    BracketLeft: '[',
    BracketRight: ']',
    Semicolon: ';',
    Quote: "'",
    Comma: ',',
    Period: '.',
    Slash: '/',
    Backslash: '\\',
    Backquote: '`',
  }
  return map[code] ?? code
}

export type BindResult = { ok: true; map: ShortcutMap } | { ok: false; reason: string }

/** Validate and apply a new binding. Conflicts are rejected, never swapped. */
export function bindShortcut(map: ShortcutMap, action: ShortcutAction, code: string): BindResult {
  if (!isAllowedCode(code))
    return { ok: false, reason: `${labelForCode(code)} can't be used as a shortcut.` }
  const owner = SHORTCUT_ACTIONS.find((a) => a !== action && map[a] === code)
  if (owner)
    return {
      ok: false,
      reason: `${labelForCode(code)} is already used by "${SHORTCUT_LABELS[owner]}".`,
    }
  return { ok: true, map: { ...map, [action]: code } }
}

export function actionForCode(map: ShortcutMap, code: string): ShortcutAction | null {
  return SHORTCUT_ACTIONS.find((a) => map[a] === code) ?? null
}
