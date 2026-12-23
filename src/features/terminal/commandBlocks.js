export function registerCommandBlocks(term, onActions) {
  const blocks = [];
  let pending;
  const parser = term.parser.registerOscHandler(633, data => {
    if (data.startsWith('cooldesk-command-start;')) {
      pending?.start.dispose();
      const start = term.registerMarker();
      pending = start ? { start, cwd: data.slice('cooldesk-command-start;'.length) } : undefined;
      return true;
    }
    const completion = /^cooldesk-command-end;(\d{1,3})$/.exec(data);
    if (!completion) return false;
    const block = pending;
    pending = undefined;
    if (!block || block.start.isDisposed) return true;
    const exitCode = Number(completion[1]);
    const end = term.registerMarker();
    if (!end) { block.start.dispose(); return true; }
    const decoration = term.registerDecoration({ marker: end, anchor: 'right', x: 2, width: 4, layer: 'top' });
    decoration?.onRender(element => {
      if (element.firstChild) return;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'term-block-trigger';
      button.dataset.failed = String(exitCode !== 0);
      button.textContent = exitCode === 0 ? '···' : String(exitCode);
      button.title = exitCode === 0 ? 'Command actions' : `Command exited with code ${exitCode}`;
      button.setAttribute('aria-label', button.title);
      button.onclick = () => {
        if (block.start.isDisposed || end.isDisposed) return;
        const buffer = term.buffer.normal;
        const lines = [];
        for (let row = block.start.line; row < end.line; row += 1) {
          const line = buffer.getLine(row);
          if (!line) continue;
          if (line.isWrapped && lines.length) lines[lines.length - 1] += line.translateToString(true);
          else lines.push(line.translateToString(true));
        }
        onActions({ cwd: block.cwd, exitCode, output: lines.join('\n').trimEnd() });
      };
      element.append(button);
    });
    blocks.push({ ...block, end, decoration });
    if (blocks.length > 80) {
      const oldest = blocks.shift();
      oldest.decoration?.dispose();
      oldest.start.dispose();
      oldest.end.dispose();
    }
    return true;
  });
  return {
    cwdAt(row) {
      const block = blocks.find(item => !item.start.isDisposed && !item.end.isDisposed &&
        row >= item.start.line && row < item.end.line);
      return block?.cwd;
    },
    dispose() {
      parser.dispose();
      pending?.start.dispose();
      for (const block of blocks) {
        block.decoration?.dispose();
        block.start.dispose();
        block.end.dispose();
      }
    },
  };
}

export function diagnosticPaths(text) {
  const matches = [];
  for (const match of text.matchAll(/(?:^|[\s(])((?:\.{1,2}\/|\/)?[\w.@~+-]+(?:\/[\w.@~+-]+)*\.[\w-]+):\d+(?::\d+)?(?=$|[\s:)])/g)) {
    matches.push({ path: match[1], index: match.index + match[0].indexOf(match[1]) });
  }
  return matches;
}

export function explainCommandFailure({ exitCode, output }) {
  if (exitCode === 127 || /command not found/i.test(output)) return 'The shell could not find the command. Check its spelling, installation, and PATH.';
  if (/permission denied|operation not permitted/i.test(output)) return 'The command reported a permission error. Check access to the file or folder it named.';
  if (/no such file or directory/i.test(output)) return 'A file or folder was missing. Check its path relative to the command’s working directory.';
  if (exitCode === 130) return 'The command was interrupted.';
  return `The command exited with code ${exitCode}. Its output may contain more detail.`;
}
