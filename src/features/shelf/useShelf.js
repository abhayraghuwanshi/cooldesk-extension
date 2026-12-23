import { useCallback, useEffect, useState } from 'react';
import { recordRecentChange } from '../../shared/recentChanges';
import { recordFeature } from '../../services/analytics';

// The Shelf (src-tauri/src/shelf.rs): a temporary space for downloads from
// the in-app browser, pasted text/images and dropped files. This hook keeps
// the list in sync (the Rust side emits `shelf-changed` after every change)
// and tracks downloads in flight (`shelf-download`).

async function invoke(cmd, args) {
  const { invoke } = await import('@tauri-apps/api/core');
  return invoke(cmd, args);
}

async function listen(event, fn) {
  const { listen } = await import('@tauri-apps/api/event');
  return listen(event, fn);
}

/** ArrayBuffer → base64 without blowing the call stack on big files. */
function toBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return btoa(binary);
}

/** asset:// URL for a shelf file (thumbnails, image copy). */
export async function shelfFileUrl(path) {
  const { convertFileSrc } = await import('@tauri-apps/api/core');
  return convertFileSrc(path);
}

/**
 * Copy an image file to the clipboard as PNG (the one image type WebKit's
 * clipboard accepts). The ClipboardItem is built synchronously with a promise
 * so the click's user activation still counts when the data arrives.
 */
export function copyImageFile(path) {
  const png = (async () => {
    const blob = await (await fetch(await shelfFileUrl(path))).blob();
    if (blob.type === 'image/png') return blob;
    const bitmap = await createImageBitmap(blob);
    const canvas = document.createElement('canvas');
    canvas.width = bitmap.width;
    canvas.height = bitmap.height;
    canvas.getContext('2d').drawImage(bitmap, 0, 0);
    return new Promise((resolve, reject) => canvas.toBlob(b => (b ? resolve(b) : reject(new Error('encode failed'))), 'image/png'));
  })();
  return navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]);
}

export async function copyTextFile(path) {
  const { content } = await invoke('preview_text_file', { path });
  return navigator.clipboard.writeText(content);
}

const DOWNLOAD_NOTICE_MS = 7000;

export function useShelf(onNotification) {
  const [items, setItems] = useState([]);
  const [downloads, setDownloads] = useState([]);
  const [downloadNotice, setDownloadNotice] = useState(null);
  const [unseen, setUnseen] = useState(0);         // finished downloads not looked at yet

  const refresh = useCallback(() => {
    // A failed read isn't an empty list: keep showing what was there.
    invoke('shelf_list').then(list => setItems(Array.isArray(list) ? list : []))
      .catch(err => console.warn('[Shelf] list failed:', err));
  }, []);

  useEffect(() => {
    refresh();
    const offs = [];
    let cancelled = false;
    const keep = promise => promise.then(off => (cancelled ? off() : offs.push(off))).catch(() => {});
    keep(listen('shelf-changed', refresh));
    keep(import('@tauri-apps/api/window').then(({ getCurrentWindow }) => getCurrentWindow().listen('shelf-download', ({ payload }) => {
      if (cancelled || !payload) return;
      if (payload.state === 'duplicate') {
        setDownloadNotice(current => current ?? { ...payload, state: 'started' });
        return;
      }
      const { id, state } = payload;
      if (state === 'started') recordFeature('download');
      setDownloadNotice(current => state === 'closed'
        ? (current?.id === id ? null : current)
        : payload);
      setDownloads(current => state === 'started'
        ? [...current, { key: id, ...payload }]
        : current.filter(download => download.id !== id));
      if (state === 'finished' || state === 'failed') {
        const error = payload.state === 'failed';
        onNotification?.({
          text: error ? 'Download failed' : 'Download complete',
          detail: payload.name,
          error,
          destination: error ? undefined : 'shelf',
        });
      }
      if (state === 'finished') setUnseen(n => n + 1);
    })));
    return () => { cancelled = true; offs.forEach(off => off()); };
  }, [refresh, onNotification]);

  useEffect(() => {
    if (!downloadNotice || downloadNotice.state === 'started') return;
    const timeout = setTimeout(() => setDownloadNotice(null), DOWNLOAD_NOTICE_MS);
    return () => clearTimeout(timeout);
  }, [downloadNotice]);
  const dismissDownloadNotice = useCallback(() => setDownloadNotice(null), []);

  const run = useCallback(async (cmd, args) => {
    try {
      return await invoke(cmd, args);
    } catch (err) {
      console.warn(`[Shelf] ${cmd} failed:`, err);
      return null;
    }
  }, []);

  const addText = useCallback((text, name) => run('shelf_add_text', { text, name: name || null }), [run]);
  const addFile = useCallback(async (file) => {
    const data = toBase64(await file.arrayBuffer());
    const ext = (file.type.split('/')[1] || 'bin').replace('jpeg', 'jpg');
    const name = file.name && file.name !== 'image.png' ? file.name : `Pasted ${new Date().toLocaleString().replace(/[/:]/g, '-')}.${ext}`;
    return run('shelf_add_bytes', { name, data, source: 'clipboard' });
  }, [run]);
  const importPaths = useCallback((paths) => run('shelf_import', { paths }), [run]);
  const remove = useCallback(async (id) => {
    const name = await run('shelf_remove', { id });
    if (name) recordRecentChange({ kind: 'shelf', event: 'shelf_item_removed', label: `Removed ${name} from Shelf` });
    return name;
  }, [run]);
  const pin = useCallback((id, pinned) => run('shelf_pin', { id, pinned }), [run]);
  const clear = useCallback((includePinned = false) => run('shelf_clear', { includePinned }), [run]);
  const saveTo = useCallback(async (id, destDir) => {
    const path = await run('shelf_save_to', { id, destDir: destDir || null });
    if (path) {
      recordRecentChange({
        kind: 'shelf', event: 'shelf_item_saved', label: `Saved ${path.split(/[/\\]/).pop()} from Shelf`, path,
      });
      onNotification?.({ text: 'File saved', detail: path, path });
    } else {
      onNotification?.({ text: 'Could not save the Shelf file', error: true });
    }
    return path;
  }, [run, onNotification]);

  return {
    items, downloads, downloadNotice, dismissDownloadNotice, unseen, markSeen: () => setUnseen(0),
    refresh, addText, addFile, importPaths, remove, pin, clear, saveTo,
  };
}
