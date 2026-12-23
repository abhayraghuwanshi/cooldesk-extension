import { faArrowRotateRight, faFloppyDisk, faRotateLeft } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { lazy, Suspense, useRef, useState } from 'react';

const CodeEditor = lazy(() => import('../../shared/components/CodeEditor'));

export function ImagePreviewTools({ src, saveFile, name = 'Clipboard image', fullPreview = false }) {
  const imageRef = useRef(null);
  const [dimensions, setDimensions] = useState(null);
  const [turns, setTurns] = useState(0);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);

  async function saveRotated() {
    const image = imageRef.current;
    if (!image?.naturalWidth) return;
    setBusy(true);
    setStatus('');
    try {
      const canvas = document.createElement('canvas');
      const sideways = turns % 2 !== 0;
      canvas.width = sideways ? image.naturalHeight : image.naturalWidth;
      canvas.height = sideways ? image.naturalWidth : image.naturalHeight;
      const context = canvas.getContext('2d');
      context.translate(canvas.width / 2, canvas.height / 2);
      context.rotate(turns * Math.PI / 2);
      context.drawImage(image, -image.naturalWidth / 2, -image.naturalHeight / 2);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      const filename = name.replace(/\.[^.]+$/, '');
      if (!blob || !await saveFile(new File([blob], `${filename} rotated.png`, { type: 'image/png' }))) {
        throw new Error('Could not save the image');
      }
      setStatus('Saved a rotated copy to Shelf.');
    } catch {
      setStatus('Could not save the rotated copy.');
    } finally {
      setBusy(false);
    }
  }

  // In the Library: the tools are small icons over the image's corner,
  // shown while you're over it (and kept while it's turned).
  if (!fullPreview) {
    return (
      <div className="lib-item-tools is-overlay">
        <div className="lib-preview is-image">
          {src && <img ref={imageRef} src={src} alt={name} draggable={false} style={{ rotate: `${turns * 90}deg` }} />}
        </div>
        {src && (
          <div className={`lib-img-tools${turns ? ' is-dirty' : ''}`} role="toolbar" aria-label="Image">
            <button type="button" aria-label="Rotate 90°" title="Rotate 90°" disabled={busy} onClick={() => setTurns((turns + 1) % 4)}><FontAwesomeIcon icon={faArrowRotateRight} /></button>
            {turns > 0 && <button type="button" aria-label="Reset rotation" title="Reset" disabled={busy} onClick={() => setTurns(0)}><FontAwesomeIcon icon={faRotateLeft} /></button>}
            {turns > 0 && saveFile && <button type="button" aria-label="Save a rotated copy" title="Save a rotated copy" disabled={busy} onClick={saveRotated}><FontAwesomeIcon icon={faFloppyDisk} /></button>}
          </div>
        )}
        {status && <span role="status">{status}</span>}
      </div>
    );
  }

  return (
    <div className={`lib-item-tools ${fullPreview ? 'lib-item-tools--file' : ''}`}>
      <div className={fullPreview ? 'preview-pane-image-wrap' : 'lib-preview is-image'}>
        {src && <img
          ref={imageRef}
          src={src}
          alt={name}
          className={fullPreview ? 'preview-pane-image' : undefined}
          draggable={false}
          style={{ rotate: `${turns * 90}deg` }}
          onLoad={fullPreview ? ({ currentTarget }) => setDimensions(`${currentTarget.naturalWidth} × ${currentTarget.naturalHeight}`) : undefined}
        />}
        {fullPreview && dimensions && <div className="preview-pane-image-dims">{dimensions}</div>}
      </div>
      <div className="lib-actions">
        <button type="button" className="lib-btn" disabled={!src || busy} onClick={() => setTurns((turns + 1) % 4)}>Rotate 90°</button>
        <button type="button" className="lib-btn" disabled={!turns || busy} onClick={() => setTurns(0)}>Reset</button>
        {saveFile && <button type="button" className="lib-btn" disabled={!turns || busy} onClick={saveRotated}>Save rotated copy</button>}
      </div>
      {status && <span role="status">{status}</span>}
    </div>
  );
}

export function TextPreviewTools({ text, path, className = '', saveText }) {
  const [draft, setDraft] = useState(null);
  const [status, setStatus] = useState('');
  const [busy, setBusy] = useState(false);
  const words = draft?.match(/\S+/g)?.length ?? 0;

  function closeEditor() {
    setDraft(null);
  }

  async function copyDraft() {
    try {
      await navigator.clipboard.writeText(draft);
      setStatus('Draft copied.');
    } catch {
      setStatus('Could not copy the draft.');
    }
  }

  async function save() {
    setBusy(true);
    setStatus('');
    try {
      if (!await saveText(draft)) throw new Error('Could not save the text');
      closeEditor();
      setStatus('Saved a text copy to Shelf.');
    } catch {
      setStatus('Could not save the text copy.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="lib-item-tools">
      {draft === null
        ? <pre className={`lib-preview is-text ${className}`}>{text ?? 'Loading…'}</pre>
        : <Suspense fallback={<div className="lib-preview is-text">Opening editor…</div>}>
            <CodeEditor path={path} text={draft} label="Edit text copy" busy={busy} onChange={setDraft} />
          </Suspense>}
      {saveText && text != null && (
        <div className="lib-actions">
          {draft === null
            ? <button type="button" className="lib-btn" onClick={() => { setStatus(''); setDraft(text); }}>Edit text</button>
            : <>
                <button type="button" className="lib-btn is-primary" disabled={busy || !draft.trim()} onClick={save}>Save to Shelf</button>
                <button type="button" className="lib-btn" disabled={busy || !draft.length} onClick={copyDraft}>Copy draft</button>
                <button type="button" className="lib-btn" disabled={busy} onClick={() => { closeEditor(); setStatus(''); }}>Cancel</button>
                <span className="lib-editor-count">{words} {words === 1 ? 'word' : 'words'} · {draft.length} characters</span>
              </>}
        </div>
      )}
      {status && <span role="status">{status}</span>}
    </div>
  );
}
