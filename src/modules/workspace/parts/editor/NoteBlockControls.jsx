import { faArrowDown, faArrowUp, faGripVertical } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { Selection } from '@tiptap/pm/state';
import { EditorContent } from '@tiptap/react';
import { useEffect, useRef, useState } from 'react';
import { Popover, PopItem } from '../../../../shared/components/Popover';

// Blocks move by following the pointer, not by HTML drag and drop: in the
// desktop app Tauri takes every drag over the window for its own file drops
// (its handler answers WebKit's draggingUpdated/performDragOperation itself),
// so a page never gets dragover or drop and an HTML drag goes nowhere. Images
// move the same way (imageView.js).
const DRAG_START = 5; // px the pointer moves before a press becomes a drag

function topLevelBlock(editor, position) {
    const { doc } = editor.state;
    const resolved = doc.resolve(position);
    const pos = resolved.depth ? resolved.before(1) : resolved.pos;
    const node = doc.nodeAt(pos);
    const element = editor.view.nodeDOM(pos);
    return node && element instanceof HTMLElement ? { pos, node, element } : null;
}

const isTrailingLine = (doc, pos, node) =>
    node.type.name === 'paragraph' && !node.content.size && pos + node.nodeSize === doc.content.size;

function blockAtPoint(editor, point) {
    const hit = editor.view.posAtCoords(point);
    return hit ? topLevelBlock(editor, hit.inside >= 0 ? hit.inside : hit.pos) : null;
}

export function noteBlockDropTarget(editor, point) {
    const block = blockAtPoint(editor, point);
    if (!block) return null;
    const rect = block.element.getBoundingClientRect();
    const before = point.top < rect.top + rect.height / 2
        || isTrailingLine(editor.state.doc, block.pos, block.node);
    return { pos: before ? block.pos : block.pos + block.node.nodeSize, y: before ? rect.top : rect.bottom };
}

const eventPoint = event => ({ left: event.clientX, top: event.clientY });

function moveBlock(editor, block, destination) {
    const { state, view } = editor;
    const { pos, node } = block;
    if (state.doc.nodeAt(pos) !== node || destination === pos || destination === pos + node.nodeSize) return;
    const tr = state.tr.delete(pos, pos + node.nodeSize);
    const insertAt = tr.mapping.map(destination);
    tr.insert(insertAt, node);
    tr.setSelection(Selection.near(tr.doc.resolve(insertAt), 1));
    view.dispatch(tr.scrollIntoView());
    view.focus();
}

export function NoteBlockControls({ editor }) {
    const surface = useRef(null);
    const grip = useRef(null);
    const dragging = useRef(null);
    const gesture = useRef(null);       // the press being followed: { cancel }
    const dragged = useRef(false);      // the last press was a drag: its click doesn't open the menu
    const [block, setBlock] = useState(null);
    const [menu, setMenu] = useState(false);
    const [dropLine, setDropLine] = useState(null);
    useEffect(() => () => gesture.current?.cancel(), []);

    const offset = (viewportY) => {
        const rect = surface.current.getBoundingClientRect();
        const scale = rect.height / surface.current.offsetHeight || 1;
        return (viewportY - rect.top) / scale;
    };
    const showBlock = (candidate) => {
        if (!candidate || isTrailingLine(editor.state.doc, candidate.pos, candidate.node)) {
            setBlock(null);
            return;
        }
        const top = offset(candidate.element.getBoundingClientRect().top);
        setBlock(previous => (
            previous?.node === candidate.node && previous.pos === candidate.pos && previous.top === top
                ? previous : { ...candidate, top }
        ));
    };
    useEffect(() => {
        const showSelection = () => {
            if (!editor.isFocused || dragging.current) return;
            showBlock(topLevelBlock(editor, editor.state.selection.from));
        };
        editor.on('selectionUpdate', showSelection);
        return () => editor.off('selectionUpdate', showSelection);
    }, [editor]); // eslint-disable-line react-hooks/exhaustive-deps

    const endDrag = () => {
        dragging.current = null;
        document.documentElement.classList.remove('kz-block-dragging');
        setDropLine(null);
        setBlock(null);
    };

    // Press on the grip: a click opens the menu (onClick); moving past
    // DRAG_START drags the block, a line shows where it lands, and letting go
    // moves it there in one step (one undo). Escape or losing the window
    // cancels.
    const press = (event) => {
        if (event.button !== 0 || event.ctrlKey || !current || !editor.isEditable || gesture.current) return;
        event.preventDefault();
        dragged.current = false;
        const source = current;
        const id = event.pointerId;
        const start = { x: event.clientX, y: event.clientY };
        let target = null;
        const stop = () => {
            window.removeEventListener('pointermove', onMove, true);
            window.removeEventListener('pointerup', onUp, true);
            window.removeEventListener('pointercancel', onCancel, true);
            window.removeEventListener('keydown', onKey, true);
            window.removeEventListener('blur', onCancel);
            gesture.current = null;
        };
        const onMove = (e) => {
            if (e.pointerId !== id) return;
            if (!dragging.current) {
                if (Math.hypot(e.clientX - start.x, e.clientY - start.y) < DRAG_START) return;
                dragging.current = source;
                dragged.current = true;
                setMenu(false);
                document.documentElement.classList.add('kz-block-dragging');
            }
            target = noteBlockDropTarget(editor, eventPoint(e));
            setDropLine(target ? offset(target.y) : null);
        };
        const onUp = (e) => {
            if (e.pointerId !== id) return;
            stop();
            if (!dragging.current) return;
            endDrag();
            if (target) moveBlock(editor, source, target.pos);
            // The click that follows a drag isn't a click on the grip.
            setTimeout(() => { dragged.current = false; }, 0);
        };
        const onCancel = (e) => {
            if (e?.pointerId != null && e.pointerId !== id) return;
            stop();
            if (dragging.current) endDrag();
        };
        const onKey = (e) => {
            if (e.key !== 'Escape' || !dragging.current) return;
            e.preventDefault();
            e.stopPropagation();
            onCancel();
        };
        window.addEventListener('pointermove', onMove, true);
        window.addEventListener('pointerup', onUp, true);
        window.addEventListener('pointercancel', onCancel, true);
        window.addEventListener('keydown', onKey, true);
        window.addEventListener('blur', onCancel);
        gesture.current = { cancel: onCancel };
    };
    const doc = editor.state.doc;
    const current = block && doc.nodeAt(block.pos) === block.node ? block : null;
    const nextPos = current ? current.pos + current.node.nodeSize : null;
    const next = current ? doc.nodeAt(nextPos) : null;
    const previous = current ? doc.resolve(current.pos).nodeBefore : null;

    return (
        <div
            ref={surface}
            className="tiptap-block-content"
            onPointerMove={event => {
                if (menu || dragging.current || grip.current?.contains(event.target)) return;
                if (editor.view.dom.contains(event.target)) showBlock(blockAtPoint(editor, eventPoint(event)));
            }}
            onPointerLeave={() => { if (!menu && !dragging.current) setBlock(null); }}
            onScrollCapture={() => { if (!menu && !dragging.current) setBlock(null); }}
        >
            <EditorContent editor={editor} className="tiptap-content" />
            {current && (
                <button
                    ref={grip}
                    type="button"
                    className="tiptap-block-grip"
                    style={{ top: current.top }}
                    aria-label="Block actions"
                    aria-haspopup="menu"
                    aria-expanded={menu}
                    title="Drag to move this block or click for actions"
                    onPointerDown={press}
                    onClick={() => {
                        if (dragged.current) { dragged.current = false; return; }
                        setMenu(open => !open);
                    }}
                >
                    <FontAwesomeIcon icon={faGripVertical} aria-hidden="true" />
                </button>
            )}
            {dropLine != null && <div className="tiptap-block-drop-line" style={{ top: dropLine }} aria-hidden="true" />}
            <Popover open={menu && !!current} anchor={grip} onClose={() => setMenu(false)}
                align="start" label="Block actions" width={172}>
                {current && <>
                    <PopItem icon={faArrowUp} label="Move up" disabled={!previous}
                        onSelect={() => { setMenu(false); if (previous) moveBlock(editor, current, current.pos - previous.nodeSize); }} />
                    <PopItem icon={faArrowDown} label="Move down"
                        disabled={!next || isTrailingLine(doc, nextPos, next)}
                        onSelect={() => { setMenu(false); if (next) moveBlock(editor, current, nextPos + next.nodeSize); }} />
                </>}
            </Popover>
        </div>
    );
}
