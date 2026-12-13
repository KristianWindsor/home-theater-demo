// Exercise menu navigation and the room camera without a display or audio device.
import assert from 'node:assert/strict';
import { ctx } from '../public/js/core/context.js';
import { Router } from '../public/js/core/router.js';
import { Room } from '../public/js/room/room.js';

class Element extends EventTarget {
  style = {};
  classList = { toggle() {}, remove() {} };
  append() {}
  appendChild() {}
  replaceChildren() {}
  setAttribute() {}
  querySelector() { return null; }
  querySelectorAll() { return []; }
  canPlayType() { return ''; }
}
globalThis.Node = Element;
globalThis.document = Object.assign(new EventTarget(), {
  createElement: () => new Element(), createTextNode: () => new Element(),
});
globalThis.cancelAnimationFrame = () => {};
globalThis.window = new EventTarget();
const hashes = ['#/'];
globalThis.location = {
  get hash() { return hashes.at(-1); },
  set hash(hash) { hashes.push(hash); window.dispatchEvent(new Event('hashchange')); },
};
globalThis.history = {
  get length() { return hashes.length; },
  back() { hashes.pop(); window.dispatchEvent(new Event('hashchange')); },
};
const { screens } = await import('../public/js/screens/index.js');

const overview = { theta: 0.42, phi: 0.5, radius: 8, target: [0, 1, -1] };
const tv = { theta: 0, phi: 0, radius: 1.9, target: [0, 1.5, -3] };
const room = Object.assign(Object.create(Room.prototype), {
  presets: { overview, tv }, time: 0,
  cones: [], speakers: {}, shake: 0, flash: 0,
});
const router = new Router(new Element(), screens);
const subscribe = () => () => {};
ctx.app = {
  router, room, engine: {}, library: { items: [] }, showcase: { active: false },
  setMode() {}, on: subscribe, music: { on: subscribe },
};

async function navigate(action, name, expectedView) {
  const route = await new Promise((resolve) => {
    const off = router.onRoute((r) => { off(); resolve(r); });
    action();
  });
  assert.equal(route.name, name);
  assert(route.ctl, `${name} must mount successfully`);
  assert.equal(room.camT, undefined, `Opening ${name} must not start a camera move`);
  room.update(1 / 60);
  assert.deepEqual(room.cam, expectedView, `Opening ${name} changed the room framing`);
}

room.resetView();
await navigate(() => router.start(), 'home', overview);
for (const start of ['overview', 'orbit', 'tv']) {
  if (start === 'orbit') {
    room.orbit(60, 15);
    room.zoom(-800);
  } else if (start === 'tv') {
    room.goTo('tv');
    room.update(2);
  }
  const view = structuredClone(room.cam);
  for (const name of ['soundcheck', 'trailers', 'movies', 'music', 'settings']) {
    await navigate(() => router.go('/' + name), name, view);
    await navigate(() => router.back(), 'home', view);
  }
}
router.current.ctl.unmount();

console.log('All five menus and Back preserve the overview, a manual orbit and zoom, and the TV close-up.');
