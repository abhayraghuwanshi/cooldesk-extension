// Plays a video the webview can't, by streaming it through ffmpeg
// (src-tauri/src/video_compat.rs) into Media Source Extensions: ffmpeg
// converts to H.264/AAC as fragmented MP4 just ahead of the playhead, and
// nothing is kept on disk.
//
// A "run" is one ffmpeg process from a start time. Reading stops once AHEAD
// seconds are ready (ffmpeg then waits on its pipe), and what's more than
// BEHIND seconds behind the playhead is dropped, so memory stays bounded for
// any length of video. A seek outside what's ready starts a new run there.
// Each run's timestamps start at 0, so timestampOffset puts them in place,
// and abort() drops the half-read fragment a replaced run leaves behind.
//
// `api`: { open(path, start) → id, read(id) → ArrayBuffer (empty at the end),
// close(id), duration(path) → seconds or null }. Tauri commands in the app
// (PlayableVideo.jsx).

const AHEAD = 60;
const BEHIND = 30;
const IDLE_MS = 500;

const sleep = ms => new Promise(r => setTimeout(r, ms));

function indexOf(bytes, text, from = 0) {
  const codes = Array.from(text, c => c.charCodeAt(0));
  outer: for (let i = from; i <= bytes.length - codes.length; i++) {
    for (let j = 0; j < codes.length; j++) if (bytes[i + j] !== codes[j]) continue outer;
    return i;
  }
  return -1;
}

/** The MIME type for a SourceBuffer, from the start of ffmpeg's output once
 * it holds the whole `moov` box (else null): `video/mp4; codecs="avc1.64001f,mp4a.40.2"`. */
export function initType(bytes) {
  let at = 0;
  while (at + 8 <= bytes.length) {
    const size = ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3];
    const kind = String.fromCharCode(bytes[at + 4], bytes[at + 5], bytes[at + 6], bytes[at + 7]);
    if (size < 8) return null;
    if (kind === 'moov') {
      if (at + size > bytes.length) return null;
      const moov = bytes.subarray(at, at + size);
      // avcC: version, then profile, compatibility and level.
      const avc = indexOf(moov, 'avcC');
      if (avc < 0) return null;
      const hex = n => n.toString(16).padStart(2, '0');
      const codecs = [`avc1.${hex(moov[avc + 5])}${hex(moov[avc + 6])}${hex(moov[avc + 7])}`];
      if (indexOf(moov, 'mp4a') >= 0) codecs.push('mp4a.40.2');
      return `video/mp4; codecs="${codecs.join(',')}"`;
    }
    at += size;
  }
  return null;
}

function concat(a, b) {
  if (!a) return b;
  const out = new Uint8Array(a.length + b.length);
  out.set(a);
  out.set(b, a.length);
  return out;
}

export class VideoStream {
  /** Streams `path` into `video`. `onFail(reason)` when it can't. `ahead` and
   * `behind` (seconds) are for tests. */
  constructor(video, path, api, onFail = () => { }, { ahead = AHEAD, behind = BEHIND } = {}) {
    this.ahead = ahead;
    this.behind = behind;
    this.video = video;
    this.path = path;
    this.api = api;
    this.onFail = onFail;
    this.gen = 0;
    this.id = null;
    this.sb = null;
    this.closed = false;
    this.running = false;
    this.ended = false;
    this.duration = null;
    this.durationSet = false;
    this.ms = new MediaSource();
    this.url = URL.createObjectURL(this.ms);
    this.follow = this.follow.bind(this);
    video.addEventListener('seeking', this.follow);
    video.addEventListener('waiting', this.follow);
    this.ms.addEventListener('sourceopen', () => this.startRun(0), { once: true });
    video.src = this.url;
    api.duration(path).then(d => {
      this.duration = d;
      this.applyDuration();
    }).catch(() => { });
  }

  destroy() {
    this.closed = true;
    this.gen++;
    if (this.id != null) this.api.close(this.id).catch(() => { });
    this.id = null;
    this.video.removeEventListener('seeking', this.follow);
    this.video.removeEventListener('waiting', this.follow);
    this.video.removeAttribute('src');
    this.video.load();
    URL.revokeObjectURL(this.url);
  }

  /** Seconds ready from `t` on, in the buffered range holding it. */
  readyFrom(t) {
    const b = this.video.buffered;
    for (let i = 0; i < b.length; i++) if (b.start(i) <= t + 0.1 && t < b.end(i)) return b.end(i) - t;
    return 0;
  }

  /** After a seek, or when playback runs out: start a run where the playhead
   * is, unless it's ready or the current run is about to get there. */
  follow() {
    if (this.closed || !this.sb) return;
    const t = this.video.currentTime;
    if (this.readyFrom(t) > 0.5) return;
    if (this.running && t >= this.runStart - 0.5 && t <= this.runEnd + 2) return;
    if (this.ended && this.duration && t >= this.duration - 0.5) return;
    this.startRun(t);
  }

  async startRun(start) {
    const gen = ++this.gen;
    if (this.id != null) this.api.close(this.id).catch(() => { });
    this.id = null;
    this.running = true;
    this.ended = false;
    this.runStart = start;
    this.runEnd = start;
    this.fresh = true;
    let id;
    try {
      id = await this.api.open(this.path, start);
    } catch (err) {
      if (gen === this.gen && !this.closed) this.fail(err);
      return;
    }
    if (gen !== this.gen || this.closed) {
      this.api.close(id).catch(() => { });
      return;
    }
    this.id = id;
    this.pump(gen);
  }

  async pump(gen) {
    while (gen === this.gen && !this.closed) {
      if (this.sb && this.runEnd - this.video.currentTime > this.ahead) {
        await sleep(IDLE_MS);
        continue;
      }
      let chunk;
      try {
        chunk = await this.api.read(this.id);
      } catch (err) {
        if (gen !== this.gen || this.closed) return;
        if (/unknown stream/.test(String(err))) {
          // Stopped under us (left paused a long time): carry on from what's ready.
          this.id = null;
          const t = this.video.currentTime;
          this.startRun(t + this.readyFrom(t));
        } else {
          this.fail(err);
        }
        return;
      }
      if (gen !== this.gen || this.closed) return;
      if (!chunk || chunk.byteLength === 0) {
        await this.finishRun(gen);
        return;
      }
      try {
        await this.push(new Uint8Array(chunk), gen);
      } catch (err) {
        if (gen === this.gen && !this.closed) this.fail(err);
        return;
      }
    }
  }

  async push(bytes, gen) {
    if (!this.sb) {
      // The first bytes say what the SourceBuffer takes.
      this.pending = concat(this.pending, bytes);
      const type = initType(this.pending);
      if (!type) return;
      if (!MediaSource.isTypeSupported(type)) throw new Error(`This Mac can't play ${type}`);
      this.sb = this.ms.addSourceBuffer(type);
      this.sb.mode = 'segments';
      bytes = this.pending;
      this.pending = null;
    }
    if (this.fresh) {
      await this.idle();
      if (gen !== this.gen) return;
      if (this.ms.readyState === 'open') this.sb.abort();
      this.sb.timestampOffset = this.runStart;
      this.fresh = false;
    }
    await this.append(bytes, gen);
    if (gen !== this.gen) return;
    this.trackRun();
    this.applyDuration();
    await this.evict(false);
  }

  idle() {
    return this.sb.updating ? new Promise(r => this.sb.addEventListener('updateend', r, { once: true })) : Promise.resolve();
  }

  async append(bytes, gen) {
    for (let tries = 0; ; tries++) {
      await this.idle();
      if (gen !== this.gen) return;
      try {
        this.sb.appendBuffer(bytes);
        await this.idle();
        return;
      } catch (err) {
        // Full: drop what isn't needed, wait for playback to use some, retry.
        if (err?.name !== 'QuotaExceededError' || tries > 30) throw err;
        await this.evict(true);
        await sleep(IDLE_MS);
      }
    }
  }

  /** Where this run has got to: the end of the buffered range it's filling. */
  trackRun() {
    const b = this.sb.buffered;
    for (let i = 0; i < b.length; i++) {
      if (b.start(i) <= this.runEnd + 0.5 && b.end(i) >= this.runEnd) this.runEnd = b.end(i);
    }
  }

  /** Drop what's well behind the playhead; when full (`all`), everything
   * behind it and anything far ahead. */
  async evict(all) {
    const b = this.sb.buffered;
    if (!b.length) return;
    const t = this.video.currentTime;
    const keepFrom = t - (all ? 2 : this.behind);
    if (b.start(0) < keepFrom - (all ? 0 : 10)) {
      await this.idle();
      this.sb.remove(0, keepFrom);
      await this.idle();
    }
    const far = Math.max(t + this.ahead, this.runEnd) + 5;
    if (all && b.length && b.end(b.length - 1) > far) {
      await this.idle();
      this.sb.remove(far, b.end(b.length - 1));
      await this.idle();
    }
  }

  applyDuration() {
    if (this.durationSet || !this.duration || !this.sb || this.sb.updating || this.ms.readyState !== 'open') return;
    this.ms.duration = this.duration;
    this.durationSet = true;
  }

  async finishRun(gen) {
    if (this.id != null) this.api.close(this.id).catch(() => { });
    this.id = null;
    this.running = false;
    this.ended = true;
    if (!this.sb) {
      this.fail(new Error('No video came out'));
      return;
    }
    await this.idle();
    if (gen !== this.gen || this.ms.readyState !== 'open') return;
    try {
      this.ms.endOfStream();
    } catch {
      // Already ended.
    }
  }

  fail(err) {
    this.gen++;
    if (this.id != null) this.api.close(this.id).catch(() => { });
    this.id = null;
    this.running = false;
    this.onFail(String(err?.message || err));
  }
}
