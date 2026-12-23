// Turning a keydown into the shortcut string the Rust side registers
// (tauri-plugin-global-shortcut, backed by global-hotkey). Shared by Settings
// and the spotlight's own settings screen.

/** event.code → the parser's key token. */
export function codeToShortcutKey(code) {
    if (code.startsWith('Key')) return code.slice(3); // KeyK -> K
    if (code.startsWith('Digit')) return code.slice(5); // Digit1 -> 1
    if (/^F([1-9]|1[0-9]|2[0-4])$/.test(code)) return code; // F1..F24
    const named = {
        Space: 'Space',
        ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
        Escape: 'Escape',
        Minus: '-', Equal: '=',
        BracketLeft: '[', BracketRight: ']', Backslash: '\\',
        Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/',
        Backquote: '`',
        Tab: 'Tab', Backspace: 'Backspace', Delete: 'Delete', Enter: 'Enter',
        Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown',
    };
    if (named[code]) return named[code];
    // Last resort: strip a common prefix rather than hand the parser
    // whatever raw event.code string macOS produced.
    return code.replace(/^(Numpad|Intl)/, '') || code;
}

/**
 * The shortcut a keydown spells, e.g. "Alt+K" — or null while only modifiers
 * are held. Two rules the parser depends on:
 * - Cmd is written "Cmd", never "Meta": the parser doesn't know "Meta", and a
 *   saved "Meta+…" failed registration at startup (it used to crash the app).
 * - The key comes from event.code, not event.key: on macOS Option remaps the
 *   typed character (Option+K types "˚"), which the parser can't read.
 */
export function shortcutFromEvent(e) {
    if (['Shift', 'Control', 'Alt', 'Meta'].includes(e.key)) return null;
    const parts = [];
    if (e.ctrlKey) parts.push('Ctrl');
    if (e.shiftKey) parts.push('Shift');
    if (e.altKey) parts.push('Alt');
    if (e.metaKey) parts.push('Cmd');
    parts.push(codeToShortcutKey(e.code));
    return parts.join('+');
}
