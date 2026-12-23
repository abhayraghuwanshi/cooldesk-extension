import {
    faAlignCenter,
    faAlignLeft,
    faAlignRight,
    faArrowLeft,
    faArrowRight,
    faBold,
    faCode,
    faImage,
    faItalic,
    faListOl,
    faListUl,
    faMinus,
    faParagraph,
    faQuoteRight,
    faSquareCheck,
    faStrikethrough,
    faTable,
    faUnderline
} from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { marked } from 'marked';
import Link from '@tiptap/extension-link';
import Placeholder from '@tiptap/extension-placeholder';
import Table from '@tiptap/extension-table';
import TableCell from '@tiptap/extension-table-cell';
import TableHeader from '@tiptap/extension-table-header';
import TableRow from '@tiptap/extension-table-row';
import TaskItem from '@tiptap/extension-task-item';
import TaskList from '@tiptap/extension-task-list';
import Underline from '@tiptap/extension-underline';
import { NodeSelection, Plugin, PluginKey } from '@tiptap/pm/state';
import { BubbleMenu, EditorContent, Extension, useEditor } from '@tiptap/react';
import StarterKit from '@tiptap/starter-kit';
import { forwardRef, memo, useCallback, useEffect, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import '../../../../shared/components/popover.css';
import './TiptapEditor.css';
import { NoteBlockControls, noteBlockDropTarget } from './NoteBlockControls';
import { IMAGE_ROW, imageAbove, imageAt, moveInRow, placeBeside, setImageAttrs, setRowShares, takeOutOfRow } from './imageLayout';
import { ImageRow, LayoutImage, aspectAt, rowEvenShares } from './imageView';

// The "/" menu's blocks. `hint` is the Markdown shortcut that makes the same
// block as you type (StarterKit / TaskItem input rules), so the menu also
// teaches the faster way. `keys` are extra words the filter matches.
const H = (n) => <span className="tiptap-slash-glyph">H{n}</span>;
const SLASH_ITEMS = [
    { id: 'text', label: 'Text', icon: faParagraph, keys: 'paragraph plain', run: c => c.setParagraph() },
    { id: 'h1', label: 'Heading 1', icon: H(1), hint: '#', keys: 'title h1', run: c => c.setHeading({ level: 1 }) },
    { id: 'h2', label: 'Heading 2', icon: H(2), hint: '##', keys: 'subtitle h2', run: c => c.setHeading({ level: 2 }) },
    { id: 'h3', label: 'Heading 3', icon: H(3), hint: '###', keys: 'h3', run: c => c.setHeading({ level: 3 }) },
    { id: 'bullets', label: 'Bulleted list', icon: faListUl, hint: '-', keys: 'ul unordered', run: c => c.toggleBulletList() },
    { id: 'numbers', label: 'Numbered list', icon: faListOl, hint: '1.', keys: 'ol ordered', run: c => c.toggleOrderedList() },
    { id: 'todo', label: 'To-do list', icon: faSquareCheck, hint: '[ ]', keys: 'task checklist checkbox', run: c => c.toggleTaskList() },
    { id: 'quote', label: 'Quote', icon: faQuoteRight, hint: '>', keys: 'blockquote', run: c => c.toggleBlockquote() },
    { id: 'code', label: 'Code block', icon: faCode, hint: '```', keys: 'pre snippet', run: c => c.toggleCodeBlock() },
    { id: 'divider', label: 'Divider', icon: faMinus, hint: '---', keys: 'rule hr line separator', run: c => c.setHorizontalRule() },
    { id: 'table', label: 'Table', icon: faTable, keys: 'grid', run: c => c.insertTable({ rows: 3, cols: 3, withHeaderRow: true }) },
    { id: 'image', label: 'Image', icon: faImage, keys: 'picture photo', file: true },
];

const IMAGE_ALIGNMENTS = [
    { value: 'left', label: 'Align left', icon: faAlignLeft },
    { value: 'center', label: 'Center image', icon: faAlignCenter },
    { value: 'right', label: 'Align right', icon: faAlignRight },
];

const isImageSelection = selection => selection instanceof NodeSelection && selection.node.type.name === 'image';

const hasOtherImage = (doc, pos) => {
    let found = false;
    doc.descendants((node, at) => {
        if (found) return false;
        if (node.type.name === 'image' && at !== pos) found = true;
        return !node.isTextblock;
    });
    return found;
};

// Match the formats accepted by the native image preview command.
const NATIVE_IMAGE_PATH = /\.(?:png|jpe?g|gif|webp|bmp|ico|svg)$/i;
const fileName = path => path.split(/[/\\]/).pop();
const readImageFile = file => new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error);
    reader.readAsDataURL(file);
});

const matchItems = (query) => {
    const q = query.toLowerCase();
    if (!q) return SLASH_ITEMS;
    return SLASH_ITEMS.filter(it => `${it.label} ${it.keys || ''}`.toLowerCase().split(/\s+/).some(w => w.startsWith(q)));
};

// "/query" right before the caret, at the start of a text block or after a
// space. Not in code blocks (their parent isn't a paragraph/heading).
const readSlash = (editor) => {
    const { selection } = editor.state;
    if (!selection.empty) return null;
    const $from = selection.$from;
    if (!['paragraph', 'heading'].includes($from.parent.type.name)) return null;
    const before = $from.parent.textBetween(0, $from.parentOffset, undefined, '￼');
    const m = /(?:^|\s)\/([\p{L}\p{N}]{0,24})$/u.exec(before);
    if (!m) return null;
    return { from: $from.pos - m[1].length - 1, to: $from.pos, query: m[1] };
};

// Getting out of a table: the document always ends in an empty paragraph
// (so a table, code block or image at the end has a line under it to
// click or arrow down into), and ⌘↵ inside a table jumps to the line
// right below it, making one if there isn't one.
const exitTable = (editor) => {
    const { state } = editor;
    const { $from } = state.selection;
    for (let d = $from.depth; d > 0; d--) {
        if ($from.node(d).type.name !== 'table') continue;
        const after = $from.after(d);
        const next = state.doc.nodeAt(after);
        const chain = editor.chain();
        if (!(next?.type.name === 'paragraph' && next.content.size === 0)) chain.insertContentAt(after, { type: 'paragraph' });
        return chain.setTextSelection(after + 1).scrollIntoView().run();
    }
    return false;
};

const TrailingParagraph = Extension.create({
    name: 'trailingParagraph',
    addProseMirrorPlugins() {
        return [new Plugin({
            key: new PluginKey('trailingParagraph'),
            appendTransaction: (_trs, _old, state) => {
                const last = state.doc.lastChild;
                if (!last || last.type.name === 'paragraph') return null;
                return state.tr.insert(state.doc.content.size, state.schema.nodes.paragraph.create());
            },
        })];
    },
    addKeyboardShortcuts() {
        return { 'Mod-Enter': () => exitTable(this.editor) };
    },
});

const nudgePanes = () => window.dispatchEvent(new Event('browse-pane-layout'));

// Table menu icons: drawn at 16px, 1.5 stroke, so column / row / cell
// actions read by shape (a column or row, and where the + lands).
const ico = (body) => (
    <svg width="16" height="16" viewBox="0 0 16 16" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{body}</svg>
);
const TI = {
    colBefore: ico(<><rect x="8.5" y="2.5" width="5" height="11" rx="1.5" /><path d="M4 5.5v5M1.5 8h5" /></>),
    colAfter: ico(<><rect x="2.5" y="2.5" width="5" height="11" rx="1.5" /><path d="M12 5.5v5M9.5 8h5" /></>),
    colDelete: ico(<><rect x="5" y="2.5" width="6" height="11" rx="1.5" /><path d="M6.75 6.25l2.5 2.5M9.25 6.25l-2.5 2.5" /></>),
    rowBefore: ico(<><rect x="2.5" y="8.5" width="11" height="5" rx="1.5" /><path d="M8 1.5v5M5.5 4h5" /></>),
    rowAfter: ico(<><rect x="2.5" y="2.5" width="11" height="5" rx="1.5" /><path d="M8 9.5v5M5.5 12h5" /></>),
    rowDelete: ico(<><rect x="2.5" y="5" width="11" height="6" rx="1.5" /><path d="M6.75 6.75l2.5 2.5M9.25 6.75l-2.5 2.5" /></>),
    merge: ico(<><rect x="1.5" y="3.5" width="13" height="9" rx="1.5" /><path d="M4 8h2.5M5.5 6.75L6.75 8 5.5 9.25M12 8H9.5M10.5 6.75L9.25 8l1.25 1.25" /></>),
    trash: ico(<path d="M2.5 4.5h11M6.5 4.5V3a1 1 0 0 1 1-1h1a1 1 0 0 1 1 1v1.5M4 4.5l.6 8.1a1.5 1.5 0 0 0 1.5 1.4h3.8a1.5 1.5 0 0 0 1.5-1.4l.6-8.1M6.75 7v4.5M9.25 7v4.5" />),
    split: ico(<><rect x="1.5" y="3.5" width="13" height="9" rx="1.5" /><path d="M8 3.5v9M6 8H3.75M4.75 6.75L3.5 8l1.25 1.25M10 8h2.25M11.25 6.75L12.5 8l-1.25 1.25" /></>),
};

function TableButton({ editor, name, icon, run, danger }) {
    return (
        <button
            type="button"
            className={danger ? 'is-danger' : ''}
            onClick={() => run(editor.chain().focus()).run()}
            aria-label={name}
            title={name}
        >
            {icon}
        </button>
    );
}

function TableGroup({ label, editor, actions }) {
    return (
        <div className="tiptap-menu-group" role="group" aria-label={label}>
            <span className="tiptap-menu-label" aria-hidden="true">{label}</span>
            {actions.map(([name, icon, run, danger]) => (
                <TableButton key={name} editor={editor} name={name} icon={icon} run={run} danger={danger} />
            ))}
        </div>
    );
}

function MenuIcon({ label, icon, onClick, active, disabled }) {
    return (
        <button type="button" title={label} aria-label={label} onClick={onClick} disabled={disabled}
            aria-pressed={active} className={active ? 'is-active' : ''}>
            <FontAwesomeIcon icon={icon} aria-hidden="true" />
        </button>
    );
}

// The selected image's menu. Arranging is mostly done by dragging the
// image; these are the same moves for the keyboard, each one undo step.
function ImageMenu({ editor }) {
    const { state, view } = editor;
    const pos = state.selection.from;
    const image = isImageSelection(state.selection) ? imageAt(state.doc, pos) : null;
    if (!image) return null;
    const run = (build) => {
        const tr = build(view.state);
        if (tr) view.dispatch(tr);
        view.focus();
    };

    if (image.row) {
        const { index, node, pos: rowPos } = image.row;
        return (
            <>
                <div className="tiptap-menu-group" role="group" aria-label="Image in row">
                    <span className="tiptap-menu-label" aria-hidden="true">Row</span>
                    <MenuIcon label="Move left" icon={faArrowLeft} disabled={index === 0}
                        onClick={() => run(s => moveInRow(s, pos, -1))} />
                    <MenuIcon label="Move right" icon={faArrowRight} disabled={index === node.childCount - 1}
                        onClick={() => run(s => moveInRow(s, pos, 1))} />
                </div>
                <div className="divider" aria-hidden="true" />
                <button type="button" title="Give the images in this row the same height"
                    onClick={() => run(s => setRowShares(s, rowPos, rowEvenShares(view, rowPos)))}>
                    Same height
                </button>
                <button type="button" title="Put this image on a line of its own, below the row"
                    onClick={() => run(s => takeOutOfRow(s, pos))}>
                    Take out
                </button>
            </>
        );
    }

    const { alignment, width } = image.node.attrs;
    const above = imageAbove(state.doc, pos);
    const aboveIsRow = above != null && state.doc.resolve(above).parent.type.name === IMAGE_ROW;
    return (
        <>
            <div className="tiptap-menu-group" role="group" aria-label="Image alignment">
                {IMAGE_ALIGNMENTS.map(({ value, label, icon }) => (
                    <MenuIcon key={value} label={label} icon={icon} active={alignment === value}
                        onClick={() => run(s => setImageAttrs(s, pos, { alignment: value }))} />
                ))}
            </div>
            {(above != null || width) && <div className="divider" aria-hidden="true" />}
            {above != null && (
                <button type="button" title={aboveIsRow ? 'Add this image to the row above' : 'Put this image beside the image above'}
                    onClick={() => run(s => placeBeside(s, pos, above, 'right', p => aspectAt(view, p)))}>
                    {aboveIsRow ? 'Add to row above' : 'Beside image above'}
                </button>
            )}
            {width ? (
                <button type="button" title="Back to the fitted size (or double-click a resize handle)"
                    onClick={() => run(s => setImageAttrs(s, pos, { width: null }))}>
                    Reset size
                </button>
            ) : null}
            {above == null && hasOtherImage(state.doc, pos) && (
                <span className="tiptap-menu-label tiptap-menu-hint">Drag onto another image to pair</span>
            )}
        </>
    );
}

const TiptapEditor = forwardRef(({ content, onChange, isEditable = true, showFloatingMenu = true, showBubbleMenu = true }, ref) => {
    // `showFloatingMenu` is the "/" block menu (kept under its old name so
    // callers don't change). Spotlight's compact editors turn it off.
    const slashEnabled = isEditable && showFloatingMenu;
    // Debounce timer ref for onChange
    const debounceRef = useRef(null);
    // Ref to access the editor instance from inside the paste handler closure
    const editorInstanceRef = useRef(null);
    const [dropMessage, setDropMessage] = useState('');

    const insertDroppedImages = useCallback(async (editor, point, sources) => {
        if (!editor?.isEditable || editor.isDestroyed) return;
        if (!sources.length) {
            setDropMessage('Drop a supported image file to add it to this note.');
            return;
        }
        setDropMessage('');
        let position = noteBlockDropTarget(editor, point)?.pos ?? editor.state.doc.content.size;
        let replaced = false;
        // Keep the drop anchored while the images are read. If another note
        // replaces this document, leave its content alone.
        const track = ({ transaction }) => {
            replaced ||= transaction.docChanged && transaction.getMeta('preventUpdate');
            position = transaction.mapping.map(position, 1);
        };
        editor.on('transaction', track);
        try {
            const results = await Promise.allSettled(sources.map(({ read }) => read()));
            if (editor.isDestroyed || !editor.isEditable || replaced) return;
            const images = results.flatMap((result, index) => result.status === 'fulfilled'
                && typeof result.value === 'string' && result.value.startsWith('data:image/')
                ? [{ type: 'image', attrs: { src: result.value, alt: sources[index].name } }] : []);
            // The note store accepts up to 10 million characters of HTML.
            const size = images.reduce((sum, image) => sum + image.attrs.src.length, editor.getHTML().length);
            if (size >= 10_000_000) {
                setDropMessage('These images are too large to save in this note.');
                return;
            }
            if (!images.length || !editor.commands.insertContentAt(position, images, { updateSelection: false })) {
                setDropMessage('Couldn’t add the dropped images.');
            } else if (images.length !== sources.length) {
                setDropMessage('Some images couldn’t be added.');
            }
        } catch (error) {
            if (!editor.isDestroyed && !replaced) setDropMessage('Couldn’t add the dropped images.');
            console.warn('[Tiptap] Could not insert dropped images:', error);
        } finally {
            editor.off('transaction', track);
        }
    }, []);

    const extensions = useMemo(() => [
        StarterKit.configure({
            heading: {
                levels: [1, 2, 3],
            },
        }),
        Placeholder.configure({
            // Only promise "/" where the menu exists.
            placeholder: slashEnabled ? 'Start writing, or type / for blocks' : 'Start writing',
        }),
        TaskList,
        TaskItem.configure({
            nested: true,
        }),
        Link.configure({
            openOnClick: false,
        }),
        Underline,
        LayoutImage.configure({
            allowBase64: true,
            inline: false,
        }),
        ImageRow,
        Table.configure({
            resizable: true,
            HTMLAttributes: {
                class: 'tiptap-table',
            },
        }),
        TableRow,
        TableHeader,
        TableCell,
        TrailingParagraph,
        // eslint-disable-next-line react-hooks/exhaustive-deps
    ], []);

    // The "/" menu. `slash` is { from, to, query } while it's open; the key
    // handler (inside ProseMirror, set up once) reaches the latest state
    // through slashKeysRef.
    const [slash, setSlash] = useState(null);
    const [slashIndex, setSlashIndex] = useState(0);
    const dismissedAt = useRef(null); // Esc on "/" at this pos: stay closed until it's retyped
    const slashKeysRef = useRef(null);
    const slashMenuRef = useRef(null);
    const fileRef = useRef(null);

    const slashNow = useRef(null); // mirrors `slash` for the handlers below
    const setSlashState = useCallback((value) => {
        const prev = slashNow.current;
        if (prev?.from === value?.from && prev?.to === value?.to && prev?.query === value?.query) return;
        if (!prev || !value || prev.query !== value.query) setSlashIndex(0);
        slashNow.current = value;
        setSlash(value);
    }, []);

    const syncSlash = useCallback((ed) => {
        if (!slashEnabled) return;
        const next = readSlash(ed);
        if (!next) dismissedAt.current = null;
        setSlashState(!next || dismissedAt.current === next.from ? null : next);
    }, [slashEnabled, setSlashState]);

    const editorProps = useMemo(() => ({
        attributes: {
            class: 'prose prose-sm sm:prose lg:prose-lg xl:prose-2xl focus:outline-none',
        },
        handleKeyDown: (_view, event) => slashKeysRef.current?.(event) || false,
        handleDrop: (_view, event, _slice, moved) => {
            const editor = editorInstanceRef.current;
            const files = Array.from(event.dataTransfer?.files || []);
            if (moved || !editor?.isEditable || !files.length) return false;
            event.preventDefault();
            insertDroppedImages(editor, { left: event.clientX, top: event.clientY },
                files.filter(file => file.type.startsWith('image/'))
                    .map(file => ({ name: file.name, read: () => readImageFile(file) })));
            return true;
        },
        handlePaste: (view, event) => {
            const items = Array.from(event.clipboardData?.items || []);
            const imageItem = items.find(x => x.type.indexOf('image') === 0);

            if (imageItem) {
                event.preventDefault();
                const file = imageItem.getAsFile();
                const reader = new FileReader();
                reader.onload = (e) => {
                    const { schema } = view.state;
                    const node = schema.nodes.image.create({ src: e.target.result });
                    const transaction = view.state.tr.replaceSelectionWith(node);
                    view.dispatch(transaction);
                };
                reader.onerror = (e) => console.error('[Tiptap] Failed to read image file:', e);
                reader.readAsDataURL(file);
                return true;
            }

            // If there's already rich HTML in the clipboard (e.g. copy from a webpage), let Tiptap handle it
            const hasHtml = items.some(x => x.type === 'text/html');
            if (hasHtml) return false;

            // Check if plain text looks like markdown and convert it
            const text = event.clipboardData?.getData('text/plain') || '';
            const looksLikeMarkdown = /^#{1,6}\s|^\*\*|^[-*]\s|\*\*.*\*\*|^>\s|^```|^\d+\.\s/m.test(text);
            if (text && looksLikeMarkdown) {
                event.preventDefault();
                const html = marked.parse(text, { breaks: true });
                editorInstanceRef.current?.chain().focus().insertContent(html).run();
                return true;
            }

            return false;
        },
    }), [insertDroppedImages]);

    // Use a ref to access the latest onChange without re-creating the editor
    const onChangeRef = useRef(onChange);
    useEffect(() => {
        onChangeRef.current = onChange;
    }, [onChange]);

    // Debounced onChange handler to reduce INP
    const debouncedOnChange = useCallback((html) => {
        if (debounceRef.current) {
            clearTimeout(debounceRef.current);
        }
        debounceRef.current = setTimeout(() => {
            debounceRef.current = null;
            onChangeRef.current(html);
        }, 150); // 150ms debounce for better INP
    }, []);

    // Report a change still waiting out the debounce, now. A parent that
    // saves when the page goes away (a reload, its window closed or hidden:
    // no unmount runs) calls this first through the ref (`flushChange`), as
    // listeners on one event run in the order they were added. The editor
    // also does it itself then, for parents that don't.
    const flushChange = useCallback(() => {
        const ed = editorInstanceRef.current;
        if (!debounceRef.current || !ed || ed.isDestroyed) return;
        clearTimeout(debounceRef.current);
        debounceRef.current = null;
        onChangeRef.current?.(ed.getHTML());
    }, []);
    useEffect(() => {
        const onVisibility = () => { if (document.visibilityState === 'hidden') flushChange(); };
        window.addEventListener('pagehide', flushChange);
        document.addEventListener('visibilitychange', onVisibility);
        return () => {
            window.removeEventListener('pagehide', flushChange);
            document.removeEventListener('visibilitychange', onVisibility);
        };
    }, [flushChange]);

    const syncSlashRef = useRef(syncSlash);
    syncSlashRef.current = syncSlash;
    const setSlashStateRef = useRef(setSlashState);
    setSlashStateRef.current = setSlashState;

    const editor = useEditor({
        extensions,
        content: content, // Initial content only
        editable: isEditable,
        onUpdate: ({ editor }) => {
            debouncedOnChange(editor.getHTML());
            syncSlashRef.current(editor);
        },
        onSelectionUpdate: ({ editor }) => syncSlashRef.current(editor),
        onBlur: () => setSlashStateRef.current(null),
        editorProps,
        onCreate: ({ editor }) => {
            editorInstanceRef.current = editor;
        },
    }, []); // Stable dependency array

    useEffect(() => {
        if (!editor || !isEditable || !window.__TAURI_INTERNALS__) return undefined;
        let disposed = false;
        let stop;
        import('@tauri-apps/api/webview')
            .then(({ getCurrentWebview }) => getCurrentWebview().listen('tauri://drag-drop', ({ payload }) => {
                if (disposed || editor.isDestroyed || !payload?.position || !payload.paths?.length) return;
                // Tauri delivers Finder drops as paths in physical pixels.
                const scale = window.devicePixelRatio || 1;
                const left = payload.position.x / scale;
                const top = payload.position.y / scale;
                const hit = document.elementFromPoint(left, top);
                if (!hit || !editor.view.dom.parentElement?.contains(hit)) return;
                insertDroppedImages(editor, { left, top }, payload.paths.filter(path => NATIVE_IMAGE_PATH.test(path))
                    .map(path => ({
                        name: fileName(path),
                        read: async () => {
                            const { invoke } = await import('@tauri-apps/api/core');
                            const image = await invoke('preview_image_file', { path });
                            return image.data_url;
                        },
                    })));
            }))
            .then(off => { if (disposed) off(); else stop = off; })
            .catch(error => console.warn('[Tiptap] Could not listen for desktop drops:', error));
        return () => { disposed = true; stop?.(); };
    }, [editor, isEditable, insertDroppedImages]);

    // Handle external updates to content (e.g. switching notes).
    useEffect(() => {
        if (editor && content !== editor.getHTML()) {
            // Avoid re-rendering if content is effectively the same (HTML normalization can vary)
            // For now, we only update if focus is not on editor to prevent cursor jumps,
            // OR if the content is drastically different (switched note).
            if (!editor.isFocused) {
                editor.commands.setContent(content || '');
            }
        }
    }, [content, editor]);

    // Expose methods to parent
    useImperativeHandle(ref, () => ({
        insertContent: (text) => {
            if (editor) {
                editor.chain().focus().insertContent(text).run();
            }
        },
        focus: () => {
            editor?.commands.focus();
        },
        getEditor: () => editor,
        flushChange,
    }));

    const items = slash ? matchItems(slash.query) : [];
    const menuOpen = !!(slash && items.length && editor);

    const pick = useCallback((item) => {
        if (!editor || !slash) return;
        const chain = editor.chain().focus().deleteRange({ from: slash.from, to: slash.to });
        setSlashState(null);
        if (item.file) { chain.run(); fileRef.current?.click(); return; }
        item.run(chain).run();
    }, [editor, slash, setSlashState]);

    slashKeysRef.current = (event) => {
        if (!menuOpen) return false;
        const n = items.length;
        if (event.key === 'ArrowDown') { setSlashIndex(i => (i + 1) % n); return true; }
        if (event.key === 'ArrowUp') { setSlashIndex(i => (i - 1 + n) % n); return true; }
        if (event.key === 'Enter' || event.key === 'Tab') { pick(items[Math.min(slashIndex, n - 1)]); return true; }
        if (event.key === 'Escape') { dismissedAt.current = slash.from; setSlashState(null); return true; }
        return false;
    };

    // Anchor the menu under the "/" (above it when there's no room), inside
    // the window; follow it when anything scrolls.
    const placeMenu = useCallback(() => {
        const el = slashMenuRef.current;
        if (!el || !editor || !slash) return;
        let at;
        try { at = editor.view.coordsAtPos(slash.from); } catch { return; }
        const h = el.offsetHeight, w = el.offsetWidth, gap = 6, edge = 8;
        let top = at.bottom + gap;
        if (top + h > window.innerHeight - edge && at.top - gap - h >= edge) top = at.top - gap - h;
        const left = Math.max(edge, Math.min(at.left - 8, window.innerWidth - w - edge));
        el.style.top = `${Math.round(top)}px`;
        el.style.left = `${Math.round(left)}px`;
        el.style.visibility = 'visible';
        nudgePanes();
    }, [editor, slash]);

    useLayoutEffect(() => {
        if (!menuOpen) return undefined;
        placeMenu();
        window.addEventListener('scroll', placeMenu, true);
        window.addEventListener('resize', placeMenu);
        return () => {
            window.removeEventListener('scroll', placeMenu, true);
            window.removeEventListener('resize', placeMenu);
        };
    }, [menuOpen, placeMenu, items.length]);

    // Closing lets a web pane under the menu draw again.
    useEffect(() => (menuOpen ? () => queueMicrotask(nudgePanes) : undefined), [menuOpen]);

    useEffect(() => {
        if (!menuOpen) return;
        slashMenuRef.current?.querySelector('.is-selected')?.scrollIntoView({ block: 'nearest' });
    }, [menuOpen, slashIndex]);

    const onFile = (e) => {
        const file = e.target.files?.[0];
        e.target.value = '';
        if (!file || !editor) return;
        const reader = new FileReader();
        reader.onload = () => editor.chain().focus().setImage({ src: reader.result }).run();
        reader.onerror = (err) => console.error('[Tiptap] Failed to read image file:', err);
        reader.readAsDataURL(file);
    };

    if (!editor) {
        return null;
    }

    const selected = Math.min(slashIndex, Math.max(0, items.length - 1));

    return (
        <div className="tiptap-editor-container">
            {/* "/" menu: the shared popover look (popover.css rows: icon ·
                label ……… Markdown shortcut). Focus stays in the text, so
                rows take mousedown, not focus. */}
            {menuOpen && createPortal(
                <div
                    ref={slashMenuRef}
                    className="pop tiptap-slash"
                    role="listbox"
                    aria-label="Insert block"
                    data-pane-cutout=""
                    style={{ top: -9999, left: -9999, visibility: 'hidden' }}
                    onMouseDown={e => e.preventDefault()}
                >
                    {items.map((it, i) => (
                        <button
                            key={it.id}
                            type="button"
                            role="option"
                            aria-selected={i === selected}
                            tabIndex={-1}
                            className={`pop-item${i === selected ? ' is-selected' : ''}`}
                            onMouseMove={() => i !== selected && setSlashIndex(i)}
                            onClick={() => pick(it)}
                        >
                            <span className="pop-icon" aria-hidden="true">
                                {it.icon?.iconName ? <FontAwesomeIcon icon={it.icon} /> : it.icon}
                            </span>
                            <span className="pop-label">{it.label}</span>
                            {it.hint && <span className="pop-key">{it.hint}</span>}
                        </button>
                    ))}
                </div>,
                document.body,
            )}
            {slashEnabled && (
                <input ref={fileRef} type="file" accept="image/*" hidden onChange={onFile} />
            )}

            {/* Bubble Menu - appears on text selection. Same opt-out as
                showFloatingMenu — spotlight's compact editor has its own
                persistent toolbar, so a second one popping up on selection
                would just be redundant there. */}
            {isEditable && showBubbleMenu && (
                <BubbleMenu
                    editor={editor}
                    tippyOptions={{
                        duration: 0,
                        placement: 'top',
                        offset: [0, 8]
                    }}
                    className="tiptap-bubble-menu"
                    shouldShow={({ editor, state, from, to }) => {
                        return !isImageSelection(state.selection) && !editor.isActive('table') && from !== to;
                    }}
                >
                    {[
                        ['bold', 'Bold', '⌘B', faBold, c => c.toggleBold()],
                        ['italic', 'Italic', '⌘I', faItalic, c => c.toggleItalic()],
                        ['underline', 'Underline', '⌘U', faUnderline, c => c.toggleUnderline()],
                        ['strike', 'Strikethrough', '⇧⌘S', faStrikethrough, c => c.toggleStrike()],
                        ['code', 'Inline code', '⌘E', faCode, c => c.toggleCode()],
                    ].map(([mark, name, keys, icon, run]) => (
                        <button
                            key={mark}
                            type="button"
                            onClick={() => run(editor.chain().focus()).run()}
                            className={editor.isActive(mark) ? 'is-active' : ''}
                            aria-pressed={editor.isActive(mark)}
                            aria-label={name}
                            title={`${name}  ${keys}`}
                        >
                            <FontAwesomeIcon icon={icon} />
                        </button>
                    ))}
                </BubbleMenu>
            )}

            {isEditable && showBubbleMenu && (
                <BubbleMenu
                    editor={editor}
                    pluginKey="imageBubbleMenu"
                    tippyOptions={{ duration: 0, placement: 'top-start', offset: [0, 8] }}
                    className="tiptap-bubble-menu"
                    shouldShow={({ state }) => isImageSelection(state.selection)}
                >
                    <ImageMenu editor={editor} />
                </BubbleMenu>
            )}

            {/* Table menu - appears when inside a table. Two labelled
                groups (Column, Row) of drawn icons, merge/split only when
                they'd do something, and the table's trash at the end.
                Delete is undoable (⌘Z), so no confirm dialog. */}
            {isEditable && showBubbleMenu && (
                <BubbleMenu
                    editor={editor}
                    pluginKey="tableBubbleMenu"
                    tippyOptions={{
                        duration: 0,
                        placement: 'top',
                        offset: [0, 8],
                        maxWidth: 'none'
                    }}
                    className="tiptap-bubble-menu table-menu"
                    shouldShow={({ editor, state }) => !isImageSelection(state.selection) && editor.isActive('table')}
                >
                    <TableGroup label="Column" editor={editor} actions={[
                        ['Insert column left', TI.colBefore, c => c.addColumnBefore()],
                        ['Insert column right', TI.colAfter, c => c.addColumnAfter()],
                        ['Delete column', TI.colDelete, c => c.deleteColumn(), true],
                    ]} />
                    <div className="divider" />
                    <TableGroup label="Row" editor={editor} actions={[
                        ['Insert row above', TI.rowBefore, c => c.addRowBefore()],
                        ['Insert row below', TI.rowAfter, c => c.addRowAfter()],
                        ['Delete row', TI.rowDelete, c => c.deleteRow(), true],
                    ]} />
                    {(editor.can().mergeCells() || editor.can().splitCell()) && (
                        <>
                            <div className="divider" />
                            {editor.can().mergeCells() && <TableButton editor={editor} name="Merge cells" icon={TI.merge} run={c => c.mergeCells()} />}
                            {editor.can().splitCell() && <TableButton editor={editor} name="Split cell" icon={TI.split} run={c => c.splitCell()} />}
                        </>
                    )}
                    <div className="divider" />
                    <TableButton editor={editor} name="Delete table (⌘Z to undo)" icon={TI.trash} run={c => c.deleteTable()} danger />
                </BubbleMenu>
            )}

            {/* Main Editor Content */}
            {dropMessage && <div className="tiptap-drop-message" role="status">{dropMessage}</div>}
            {slashEnabled && showBubbleMenu
                ? <NoteBlockControls editor={editor} />
                : <EditorContent editor={editor} className="tiptap-content" />}
        </div>
    );
});

export default memo(TiptapEditor);
