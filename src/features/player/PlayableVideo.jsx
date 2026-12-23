// A <video> for any file ffmpeg can read. It tries the file itself first
// (instant, and all a video the webview plays needs); when that fails (AV1
// before M3, MKV, AVI, WMV…) it streams the file through ffmpeg instead
// (videoStream.js, video_compat.rs), so nothing big is written to disk. Used
// by the preview pane and the Library.
import { faExclamationTriangle } from '@fortawesome/free-solid-svg-icons';
import { FontAwesomeIcon } from '@fortawesome/react-fontawesome';
import { convertFileSrc } from '@tauri-apps/api/core';
import { useEffect, useRef, useState } from 'react';
import { VideoStream } from './videoStream';
import './playableVideo.css';

const CODEC_NAMES = {
    av01: 'AV1', vp09: 'VP9', vp08: 'VP8', hvc1: 'HEVC', hev1: 'HEVC', avc1: 'H.264', avc3: 'H.264', mp4v: 'MPEG-4',
    apch: 'ProRes', apcn: 'ProRes', apcs: 'ProRes', apco: 'ProRes', ap4h: 'ProRes', ap4x: 'ProRes',
};

async function invoke(cmd, args) {
    const core = await import('@tauri-apps/api/core');
    return core.invoke(cmd, args);
}

const streamApi = {
    open: (path, start) => invoke('video_stream_open', { path, start }),
    read: id => invoke('video_stream_read', { id }),
    close: id => invoke('video_stream_close', { id }),
    duration: path => invoke('video_duration', { path }),
};

/** `path`: the file. `className`: the <video>'s. `label`: its accessible name. */
export default function PlayableVideo({ path, className = '', label, autoPlay = false }) {
    // mode: 'direct' (the file itself) → 'stream', or 'failed'.
    const [state, setState] = useState({ path, mode: 'direct' });
    const current = state.path === path ? state : { path, mode: 'direct' };
    const set = patch => setState(s => (s.path === path ? { ...s, ...patch } : { path, mode: 'direct', ...patch }));
    const videoRef = useRef(null);

    useEffect(() => {
        if (current.mode !== 'stream' || !videoRef.current) return undefined;
        const stream = new VideoStream(videoRef.current, path, streamApi, reason => set({ mode: 'failed', reason }));
        return () => stream.destroy();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current.mode, path]);

    // Streams usually start in well under a second: say nothing unless one
    // is slow, so opening a video doesn't flash a note.
    useEffect(() => {
        if (current.mode !== 'stream' || current.playing) return undefined;
        const timer = setTimeout(() => set({ slow: true }), 1000);
        return () => clearTimeout(timer);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current.mode, current.playing, path]);

    useEffect(() => {
        if (current.mode !== 'failed') return undefined;
        let live = true;
        invoke('video_codec', { path }).then(codec => live && set({ codec })).catch(() => { });
        return () => { live = false; };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [current.mode, path]);

    const onError = () => {
        if (current.mode === 'direct' && window.__TAURI_INTERNALS__) set({ mode: 'stream', playing: false, slow: false });
        else if (current.mode !== 'failed') set({ mode: 'failed' });
    };

    if (current.mode === 'failed') {
        const codecName = CODEC_NAMES[current.codec] || null;
        const missing = current.reason === 'no-converter';
        return (
            <div className="pv-error" role="alert">
                <FontAwesomeIcon icon={faExclamationTriangle} />
                <div className="pv-error-title">
                    {missing
                        ? (codecName ? `Can’t play ${codecName} video on this Mac` : 'Can’t play this video on this Mac')
                        : (codecName ? `Couldn’t play this ${codecName} video` : 'Couldn’t play this video')}
                </div>
                <div className="pv-error-detail">
                    {missing
                        ? <>
                            {codecName === 'AV1' ? 'Macs before M3 have no AV1 decoder, so QuickTime can’t play it either. ' : 'macOS can’t play this format. '}
                            Kaze converts videos like this as they play, but its converter is missing from this copy of the app. Reinstalling Kaze puts it back.
                        </>
                        : current.reason || 'The file may be damaged or incomplete.'}
                </div>
            </div>
        );
    }

    const streaming = current.mode === 'stream';
    return (
        <div className="pv">
            <video
                key={current.mode}
                ref={videoRef}
                src={streaming ? undefined : convertFileSrc(path)}
                controls
                playsInline
                preload="metadata"
                autoPlay={autoPlay || streaming}
                aria-label={label}
                className={className}
                onError={onError}
                onLoadedData={streaming ? () => set({ playing: true }) : undefined}
            />
            {streaming && !current.playing && current.slow && (
                <div className="pv-status" role="status">Loading…</div>
            )}
        </div>
    );
}
