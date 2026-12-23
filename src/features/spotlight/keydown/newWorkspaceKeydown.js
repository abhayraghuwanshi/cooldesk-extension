import { resultToWorkspaceItem } from '../resultToWorkspaceItem';

// Keyboard grammar for /new-workspace: one form (step 'name': the input is
// the name, suggestions and ticks below) plus a search sub-mode (step
// 'folders') for adding things that weren't suggested.
//
// Creating takes ⌘↵ (or the Create button). A plain Enter after typing a
// name never creates: with suggested items pre-ticked, a reflex Enter would
// save a workspace the user hasn't looked at yet.
export function handleNewWorkspaceKeydown(e, {
    query, selectedIndex, setSelectedIndex, flatRows, newWorkspace, showFeedback, setQuery,
}) {
    if (e.key === 'Escape') {
        e.preventDefault();
        // First Esc stops a running "Ask AI" instead of throwing away the
        // whole half-filled form; a second Esc leaves as usual.
        if (newWorkspace.aiLoading) {
            // Keep it from reaching the window-level Esc listener, which
            // would close the whole spotlight on top of stopping the AI.
            e.stopPropagation();
            newWorkspace.cancelAi();
            return;
        }
        // Searching: Esc goes back to the form, not out of it.
        if (newWorkspace.step === 'folders') {
            e.stopPropagation();
            newWorkspace.closeSearch();
            return;
        }
        newWorkspace.exit();
        return;
    }

    if (newWorkspace.step === 'name') {
        if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
            e.preventDefault();
            if (!query.trim()) {
                showFeedback('Name the workspace first', 'error');
                return;
            }
            if (newWorkspace.findExisting(query)) {
                showFeedback(`"${query.trim()}" is already a workspace — pick an option below`, 'error');
                return;
            }
            newWorkspace.confirmCreate(query);
            return;
        }
        if (e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            if (query.trim()) showFeedback('Press ⌘↵ to create the workspace', 'info');
            return;
        }
        // Nothing to step back to — Backspace on an empty box leaves the
        // form, same grammar as /agent.
        if (e.key === 'Backspace' && !query) {
            e.preventDefault();
            newWorkspace.exit();
            return;
        }
        // "/" on an empty box jumps to search, like the panel's button.
        if (e.key === '/' && !query) {
            e.preventDefault();
            newWorkspace.openSearch('');
            return;
        }
        return; // no result navigation while typing a name
    }

    // step === 'folders': searching for more to add
    if (e.key === 'Enter' && !e.shiftKey) {
        e.preventDefault();
        // A highlighted result attaches — same interaction as /agent's
        // context chips (see attachToAgentContext).
        if (selectedIndex >= 0 && flatRows[selectedIndex]) {
            const item = flatRows[selectedIndex].item;
            // The "Ask the agent" offer row — same row as plain search and
            // /edit-workspace; its links come back as result rows.
            if (item.type === 'agent-suggest') {
                newWorkspace.askAiForLinks(item.query);
                setQuery('');
                return;
            }
            const mapped = resultToWorkspaceItem(item);
            if (mapped) {
                newWorkspace.addItem(mapped);
            } else {
                showFeedback("That can't be added to a workspace", 'error');
            }
            return;
        }
        // Nothing highlighted: done searching, back to the form.
        if (!query.trim()) newWorkspace.closeSearch();
        return;
    }
    if (e.key === 'Backspace' && !query) {
        e.preventDefault();
        newWorkspace.closeSearch();
        return;
    }
    if (e.key === 'ArrowDown' && flatRows.length > 0) {
        e.preventDefault();
        setSelectedIndex(prev => (prev + 1) % flatRows.length);
        return;
    }
    if (e.key === 'ArrowUp' && flatRows.length > 0) {
        e.preventDefault();
        setSelectedIndex(prev => (prev <= 0 ? flatRows.length - 1 : prev - 1));
    }
}
