// Run: node --test src/features/terminal/webglSwitch.test.js
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { webglSwitch } from './webglSwitch.js';

// A stand-in WebglAddon / xterm pair that records what happened.
function fakes({ failLoad = false } = {}) {
  const made = [];
  const create = () => {
    const addon = {
      disposed: false,
      lossHandler: null,
      onContextLoss(fn) { this.lossHandler = fn; },
      dispose() { this.disposed = true; },
    };
    made.push(addon);
    return addon;
  };
  const term = {
    loaded: [],
    loadAddon(a) { if (failLoad) throw new Error('no context'); this.loaded.push(a); },
  };
  return { made, create, term };
}

test('attach loads WebGL once, before any fit', () => {
  const { made, create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => true });
  assert.equal(gl.attach(term), true);
  assert.equal(made.length, 1);
  assert.equal(term.loaded[0], made[0]);
  assert.equal(gl.webgl, true);
  assert.equal(gl.holdFit(), false, 'fits run normally while WebGL is loaded');
});

test('park drops WebGL and holds fits until unpark, which reloads it', () => {
  const { made, create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => true });
  gl.attach(term);
  assert.equal(gl.park(), true);
  assert.equal(made[0].disposed, true);
  assert.equal(gl.webgl, false);
  assert.equal(gl.parked, true);
  assert.equal(gl.park(), false, 'parking twice does nothing');
  assert.equal(gl.holdFit(), true, 'a fit while parked waits');
  assert.equal(gl.unpark(), true, 'the held fit runs after unpark');
  assert.equal(made.length, 2, 'a fresh addon on unpark');
  assert.equal(gl.webgl, true);
  assert.equal(gl.holdFit(), false);
});

test('unpark with no fit held asks for no fit', () => {
  const { create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => true });
  gl.attach(term);
  gl.park();
  assert.equal(gl.unpark(), false);
  assert.equal(gl.unpark(), false, 'unpark when not parked does nothing');
});

test('renderer set to DOM: never loads, never parks, never holds a fit', () => {
  const { made, create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => false });
  assert.equal(gl.attach(term), false);
  assert.equal(gl.park(), false);
  assert.equal(gl.holdFit(), false);
  assert.equal(made.length, 0);
});

test('WebGL that cannot come back: fits resume on the DOM renderer', () => {
  let fail = false;
  const made = [];
  const create = () => { const a = { onContextLoss() { }, dispose() { a.disposed = true; } }; made.push(a); return a; };
  const term = { loadAddon() { if (fail) throw new Error('too many contexts'); } };
  const gl = webglSwitch({ create, wanted: () => true });
  gl.attach(term);
  gl.park();
  gl.holdFit();
  fail = true;
  assert.equal(gl.unpark(), true, 'the held fit still runs');
  assert.equal(gl.webgl, false);
  assert.equal(gl.parked, false);
  assert.equal(made[1].disposed, true, 'the addon that failed to load is disposed');
  assert.equal(gl.holdFit(), false, 'later fits are not held forever');
});

test('a lost context falls back to DOM and is not parked', () => {
  const { made, create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => true });
  gl.attach(term);
  made[0].lossHandler();
  assert.equal(made[0].disposed, true);
  assert.equal(gl.webgl, false);
  assert.equal(gl.park(), false, 'nothing to park');
  assert.equal(gl.holdFit(), false);
});

test('a loss reported by an already parked addon changes nothing', () => {
  const { made, create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => true });
  gl.attach(term);
  gl.park();
  gl.unpark();
  made[0].lossHandler(); // the old, disposed addon
  assert.equal(gl.webgl, true, 'the new addon stays');
});

test('detach (xterm disposed) forgets everything; a restart attaches anew', () => {
  const { made, create, term } = fakes();
  const gl = webglSwitch({ create, wanted: () => true });
  gl.attach(term);
  gl.park();
  gl.detach();
  assert.equal(gl.parked, false);
  assert.equal(gl.holdFit(), false);
  assert.equal(gl.park(), false);
  gl.attach(term);
  assert.equal(made.length, 2);
  assert.equal(gl.webgl, true);
});
