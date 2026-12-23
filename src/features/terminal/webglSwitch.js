// WebGL for a terminal only while it's on screen (TerminalTab).
//
// xterm's WebGL renderer holds a tab-sized GPU canvas and glyph atlases for
// as long as it's loaded: ~50 MB per terminal even with its tab hidden
// (display: none frees nothing), ~90 MB as a Multi view board card, and
// WebKit keeps only 16 live WebGL contexts a page (the 17th drops the
// oldest, blank for 3 s). So a terminal off screen for a while is "parked":
// its WebGL addon is disposed and xterm draws with its DOM renderer, which
// costs nothing while hidden. The shell itself is never touched.
//
// The two renderers measure cells differently (WebGL fits ~4% more
// columns: 228 vs 219 at 1728 px, 13 px SF Mono), so while parked no fit
// may run: it would resize the pty (a SIGWINCH that a running TUI — Claude
// Code, a dev server's UI — redraws for) and then again when WebGL is back.
// A fit asked for while parked is held and runs once WebGL is back (or, if
// it can't come back, on the DOM renderer, as after a lost context today).

/**
 * @param create  () → a new WebglAddon, or null if it isn't available
 * @param wanted  () → whether WebGL is wanted at all (the renderer setting)
 */
export function webglSwitch({ create, wanted }) {
  let term = null;
  let addon = null;
  let parked = false;
  let fitHeld = false;

  const load = () => {
    if (addon || !term || !wanted()) return false;
    let next = null;
    try { next = create(); } catch { next = null; }
    if (!next) return false;
    // Lost (WebKit's context cap, a GPU reset): DOM from now on, as before.
    next.onContextLoss(() => {
      if (addon === next) addon = null;
      next.dispose();
    });
    try {
      term.loadAddon(next);
    } catch {
      try { next.dispose(); } catch { /* never loaded */ }
      return false;
    }
    addon = next;
    return true;
  };

  return {
    /** A new xterm: load WebGL now (before its first fit). */
    attach(t) {
      term = t;
      addon = null;
      parked = false;
      fitHeld = false;
      return load();
    },
    /** Its xterm is being disposed (that disposes the addon too). */
    detach() {
      term = null;
      addon = null;
      parked = false;
      fitHeld = false;
    },
    /** Off screen long enough: drop WebGL. Columns and rows stay as they are. */
    park() {
      if (!addon || parked) return false;
      const was = addon;
      addon = null;
      parked = true;
      try { was.dispose(); } catch { /* already gone */ }
      return true;
    },
    /** On screen again: take WebGL back. True if a fit was held meanwhile
     *  and should run now. */
    unpark() {
      if (!parked) return false;
      parked = false;
      load();
      const held = fitHeld;
      fitHeld = false;
      return held;
    },
    /** A fit is about to run: true (and remembered) if it must wait. */
    holdFit() {
      if (!parked) return false;
      fitHeld = true;
      return true;
    },
    get parked() { return parked; },
    get webgl() { return !!addon; },
  };
}
