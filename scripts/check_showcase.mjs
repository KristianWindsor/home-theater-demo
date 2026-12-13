// Silent regression checks. Uses an in-memory media stub; never starts an audio engine or browser.
// Run: node scripts/check_showcase.mjs
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { compose } from '../public/js/experiences/awakening-showcase/score.js';
import { compose as originalAwakening } from '../public/js/experiences/room-wakes-up/score.js';
import { arrivalPose, currentPose } from '../public/js/experiences/awakening-showcase/camera.js';
import { EXPERIENCES, EXPERIENCE_BY_ID } from '../public/js/experiences/index.js';
import { createRenderer } from '../public/js/experiences/audio/render-core.js';
import { speakersFromRoom } from '../public/js/experiences/core/speakers.js';
import { Rng } from '../public/js/experiences/core/timeline.js';
import { Showcase, showcaseProgram } from '../public/js/core/showcase.js';
import { TVIntro } from '../public/js/core/tvintro.js';
import { Room } from '../public/js/room/room.js';

const config = JSON.parse(readFileSync(new URL('../config/showcase.json', import.meta.url)));
const score = compose();
assert.equal(score.duration, EXPERIENCE_BY_ID['awakening-showcase'].duration);
assert.equal(score.duration, 30);
const original = originalAwakening();
const pickup = original.tempo.t(9), offset = score.marks.relay - pickup;
const ensemble = original.events.filter((e) => e.t >= pickup && e.t < original.tempo.t(16))
  .map((e) => ({ ...e, t: e.t + offset }));
assert.deepEqual(score.events.filter((e) => e.t >= score.marks.relay && !e.cadence).map(({ relay, ...e }) => e), ensemble,
  'Keep the approved groove, bass returns, held beat and drop intact');
const cadence = score.events.filter((e) => e.cadence);
assert(cadence.length && cadence.every((e) => e.t === score.marks.cadence && [2, 6, 9].includes(e.n % 12)),
  'The existing voices land together on D major');
assert(Math.abs(score.marks.cadence - score.marks.drop - 2 * original.tempo.bar) < 1e-9,
  'The ending belongs on the next downbeat, after two complete bars');
assert(score.events.every((e) => e.t <= score.marks.cadence), 'Only ringing releases follow the final chord');
assert(!cadence.some((e) => ['keys', 'resolve', 'star'].includes(e.inst)), 'Do not append a separate piano or choir ending');
assert.deepEqual(score.callouts.slice(0, 5).map((c) => c.role), ['FL', 'FR', 'SR', 'SL', 'FC']);
assert(score.events.every((e) => Number.isFinite(e.t) && e.t >= 0 && e.t < score.duration));
assert.deepEqual(EXPERIENCES.filter((e) => !e.hidden).map((e) => e.id), ['awakening-showcase'],
  'Sound Check offers one current Awakening');
assert.equal(EXPERIENCE_BY_ID['awakening-showcase'].title, 'Awakening');
assert.equal(score.chapters.at(-1).title, 'Resolution');

// Pure PCM synthesis, with no audio device: standalone and showcase must keep
// exactly the same solos, groove and drop. Only the closing release differs.
const speakers = speakersFromRoom(JSON.parse(readFileSync(new URL('../config/room.json', import.meta.url))));
for (const deviceRoles of [['FL', 'FR', 'FC', 'LFE', 'SL', 'SR'], ['FL', 'FR']]) {
  const options = { id: 'awakening-showcase', sr: 48000, speakers, deviceRoles };
  const standalone = await createRenderer(options);
  const handoff = await createRenderer({ ...options, handoff: true });
  // Bowed/voice oscillators randomize their initial phase. Give the two renders
  // identical phases so this comparison isolates the ending envelope.
  const random = Math.random, phases = [new Rng(42), new Rng(42)];
  const render = (renderer, index) => {
    try {
      Math.random = () => phases[index].next();
      return renderer.render(12000);
    } finally { Math.random = random; }
  };
  let tailPeak = 0;
  for (let frame = 0; frame < standalone.frames; frame += 12000) {
    const a = render(standalone, 0), b = render(handoff, 1);
    const sameFrames = Math.min(a[0].length, Math.max(0, Math.floor(score.marks.cadence * options.sr) - frame));
    for (let c = 0; c < a.length; c++) {
      const mismatch = a[c].subarray(0, sameFrames).findIndex((v, i) => v !== b[c][i]);
      assert.equal(mismatch, -1, `Standalone changed channel ${c} at ${(frame + mismatch) / options.sr}s before the final chord`);
      if (frame + a[c].length > standalone.frames - 2400) {
        for (let i = Math.max(0, standalone.frames - 2400 - frame); i < a[c].length; i++) {
          tailPeak = Math.max(tailPeak, Math.abs(a[c][i]));
        }
      }
    }
  }
  assert(tailPeak < 0.0001, `Standalone ending must reach silence before the boundary (${deviceRoles.length} channels: ${tailPeak})`);
  assert.equal(handoff.studio._param('master', 29.5), 0.7, 'The approved showcase keeps its external, media-clock fade');
}

class MediaStub extends EventTarget {
  constructor() {
    super();
    Object.assign(this, { style: {}, attrs: {}, preload: 'metadata', currentTime: 0, readyState: 4,
      videoWidth: 1920, videoHeight: 1080, paused: true, plays: 0, loads: 0, volume: 1 });
    const classes = new Set();
    this.classList = { add: (v) => classes.add(v), remove: (v) => classes.delete(v), contains: (v) => classes.has(v) };
  }
  getAttribute(k) { return this.attrs[k]; }
  setAttribute(k, v) { this.attrs[k] = v; }
  removeAttribute(k) { delete this.attrs[k]; }
  play() { this.plays++; this.paused = false; return Promise.resolve(); }
  pause() { this.paused = true; }
  load() { this.loads++; }
  before(node) { this.backdrop = node; }
  remove() { this.removed = true; }
}

const item = { id: 'broadway', category: 'trailers', file: 'THX/Classics/Broadway.mp4', url: '/test-video', duration: 28 };
const program = showcaseProgram({ library: { showcase: config, items: [item] } });
const overlap = program.steps[1].overlap;
const playDelay = program.steps[1].playDelay;
const trailerAt = score.duration - overlap;
assert.equal(trailerAt, 25.05, 'Hold the bass composition through the cinema transition');
assert.equal(score.marks.screen, trailerAt);
assert.equal(overlap, 4.95);
assert.equal(program.steps[1].start, 4.8, 'Keep the approved cue within the video; delay playback, not its content');
assert.equal(playDelay, 2.55);
assert(Math.abs(trailerAt + playDelay - 27.6) < 1e-9, 'Playback resumes 6.2 seconds earlier, overlapping the musical release');
assert.equal(program.length, 30 + 28 - 4.8 - overlap + playDelay);

function fixture(width = 1280, height = 720) {
  const video = new MediaStub();
  globalThis.document = { getElementById: () => video, createElement: () => new MediaStub() };
  globalThis.window = { innerWidth: width, innerHeight: height };
  const room = Object.assign(Object.create(Room.prototype), {
    tv: { w: 2.2, h: 1.2375, y: 1.75, z: -3 }, time: 0, shake: 0,
    ambient: 1, shape: null, sky: { amount: 0, stars: 1, glow: [0, 0, 0] },
    cam: { theta: 0.3, phi: 0.4, radius: 8, target: [0, 1, -1] }, presets: { overview: { theta: 0.3, phi: 0.4, radius: 8, target: [0, 1, -1] } },
    setShape(shape) { this.shape = shape; },
    setTVSource(tex) { this.tvSource = tex; },
  });
  const app = { room, emit() {}, rig: { setMode(mode) { this.mode = mode; } },
    _videoTexture: () => 'texture', _black: () => 'black',
    stopExperience() { this.experience.state = 'stopped'; this.experience = null; room.camOverride = null; room.ambient = 1; },
  };
  const from = { eye: [0, 2.4, 5.5], target: [0, 2.4, -3], fov: 0.75, lensShiftY: 0.055,
    ambient: 1.12 };
  let clock = 0;
  const intro = new TVIntro(app, item);
  intro.clock = () => clock;
  return { video, room, app, from, intro, setTime(t) { clock = t; } };
}

// The native video's actual picture must remain on the physical TV, including
// the last second when a separate fullscreen expansion used to make it float away.
function assertPictureRegistered(intro, room, video) {
  const W = window.innerWidth, H = window.innerHeight;
  const aspect = video.videoWidth / video.videoHeight;
  const pw = Math.min(intro.screen.w, intro.screen.h * aspect), ph = pw / aspect;
  const cw = Math.min(W, H * aspect), ch = cw / aspect;
  const matrix = video.style.transform.slice(9, -1).split(',').map(Number);
  for (const [dx, dy] of [[-1, 1], [1, 1], [-1, -1], [1, -1]]) {
    const x = W / 2 + dx * cw / 2, y = H / 2 - dy * ch / 2;
    const div = matrix[3] * x + matrix[7] * y + matrix[15];
    const actual = [(matrix[0] * x + matrix[4] * y + matrix[12]) / div,
      (matrix[1] * x + matrix[5] * y + matrix[13]) / div];
    const expected = room.project([dx * pw / 2, intro.screen.y + dy * ph / 2, intro.screen.z], W, H);
    assert(Math.hypot(actual[0] - expected.x, actual[1] - expected.y) < 0.001,
      'Native picture must not expand ahead of the camera');
  }
}

// No snap from an overview, a close TV view, the couch, a user orbit, or an interrupted move.
for (const cam of [
  { theta: 0.42, phi: 0.5, radius: 8, target: [0, 0.8, -0.9] },
  { theta: 0, phi: 0.06, radius: 2, target: [0, 1.75, -3] },
  { theta: 0.2, phi: 0.15, radius: 3.5, target: [0, 1.2, -3] },
  { theta: -1, phi: 0.7, radius: 9, target: [-1, 0.6, -1] },
]) {
  const { room, from: destination } = fixture();
  room.cam = cam;
  room.camT = 0.4;
  const start = currentPose(room);
  const before = room.project([0, 1.75, -3], 1280, 720);
  room.camOverride = arrivalPose(start, destination, 0);
  assert.deepEqual(room.camOverride.eye, start.eye);
  assert.deepEqual(room.project([0, 1.75, -3], 1280, 720), before, 'First frame must match the displayed camera');
  const first = arrivalPose(start, destination, 1 / 60);
  assert(Math.hypot(...first.eye.map((v, i) => v - start.eye[i])) < 0.001, 'The opening must ease in');
  assert.notDeepEqual(arrivalPose(start, destination, 5).eye, destination.eye, 'Do not reach the seat early');
  const end = arrivalPose(start, destination, 10);
  end.eye.forEach((v, i) => assert(Math.abs(v - destination.eye[i]) < 1e-9));
  assert.deepEqual(arrivalPose(start, destination, 20), end, 'Hold the shot throughout the subwoofer solo');
}

// The controller preloads silently, and enters Broadway while the show is still playing.
{
  const { video, app } = fixture();
  const run = { state: 'playing', position: trailerAt, fadeOut: async () => assert.fail('No wall-clock fade during an overlap') };
  app.router = { current: { path: '/' } };
  app.runExperience = async (id, options) => {
    assert.equal(id, 'awakening-showcase');
    assert.equal(options.handoff, true, 'Only the overlapping showcase delegates its release to TVIntro');
    return run;
  };
  const showcase = Object.assign(Object.create(Showcase.prototype), {
    app, token: 1, index: 0, _program: program, _roomView: async () => assert.fail('Do not reset the camera before the showcase'),
    _play(i, seconds) { this.advanced = [i, seconds]; },
  });
  await showcase._playShow(program.steps[0], 1);
  assert.equal(video.getAttribute('src'), item.url);
  assert.equal(video.preload, 'auto');
  assert.equal(video.plays, 0);
  assert.equal(showcase.advanced[0], 1);
  assert(Math.abs(showcase.advanced[1] - overlap) < 1e-9);
  showcase.intro.cancel();
  assert.equal(video.preload, 'metadata');
  assert.equal(video.getAttribute('src'), undefined);
}

for (const [width, height] of [[1280, 720], [1920, 800], [720, 1280]]) {
  const { intro, app, video, room, from } = fixture(width, height);
  const cue = program.steps[1].start;
  let handedOff = 0;
  const gains = [];
  const outgoing = { position: trailerAt, score, state: 'playing', ctx: { currentTime: 0 },
    scene: { roomState: { ambient: 1 } },
    bus: { gain: { cancelScheduledValues() {}, setTargetAtTime(value) { gains.push(value); } } },
  };
  app.experience = outgoing;
  room.ambient = from.ambient;
  intro.start({ from, start: cue, overlap, outgoing, onDone: () => handedOff++, onEnd: () => assert.fail('Unexpected end') });
  const initialEye = room.camOverride.eye.slice();
  video.currentTime = cue + 1;
  intro.frame();
  assert.deepEqual(room.camOverride.eye, initialEye, 'Hold the final view before moving');
  assert.equal(room.shape, null, 'The room stays intact');
  assert.equal(room.sky.amount, 0, 'No stars during the handoff');
  assert.equal(gains.at(-1), 1, 'Do not fade the drop in its first two seconds');
  assert(video.volume > 0, 'The trailer is already playing and blending in on the TV');
  for (let t = 1.5; t < overlap; t += 0.25) {
    video.currentTime = cue + t;
    intro.frame();
    assert.equal(room.camOverride.crop.scale, 1, 'Hold the bass composition through the musical blend');
    assert.equal(app.experience, outgoing, 'Do not stop the score early');
    if (trailerAt + t <= score.marks.cadence) assert.equal(gains.at(-1), 1, 'Let the phrase resolve before fading');
    assert(!/NaN|Infinity/.test(video.style.transform));
    assertPictureRegistered(intro, room, video);
  }
  const gainBeforeBuffering = gains.at(-1);
  const cameraBeforeBuffering = JSON.stringify(room.camOverride);
  video.readyState = 1;
  video.currentTime += 0.1;
  intro.frame();
  assert.equal(gains.at(-1), gainBeforeBuffering, 'Buffering must not continue fading the music');
  assert.equal(JSON.stringify(room.camOverride), cameraBeforeBuffering, 'Buffering holds the shot');
  video.readyState = 4;
  video.currentTime = cue + overlap;
  intro.frame();
  assert.equal(app.experience, null);
  assert(gains.at(-1) < 1e-9);
  assert.equal(app.rig.mode, 'hold');
  let previousScale = 1;
  for (let t = overlap + 0.1; t < overlap + 5; t += 0.1) {
    video.currentTime = cue + t;
    intro.frame();
    assert.deepEqual(room.camOverride.eye, initialEye, 'Keep the room perspective while enlarging the shot');
    assert(room.camOverride.crop.scale > previousScale, 'The push begins immediately after the blend');
    previousScale = room.camOverride.crop.scale;
    assert.equal(room.ambient, from.ambient, 'Do not fade the room to black');
    assert(!/NaN|Infinity/.test(video.style.transform));
    assertPictureRegistered(intro, room, video);
  }
  intro._zoom(1);
  assertPictureRegistered(intro, room, video);
  assert.equal(video.style.clipPath, 'inset(0px 0px)');
  const tv = intro.screen;
  const a = room.project([-tv.w / 2, tv.y + tv.h / 2, tv.z], width, height);
  const b = room.project([tv.w / 2, tv.y - tv.h / 2, tv.z], width, height);
  assert(a.x >= -0.01 && a.y >= -0.01 && b.x <= width + 0.01 && b.y <= height + 0.01, 'TV fits the viewport');
  assert(Math.min(Math.abs(a.x), Math.abs(a.y)) < 0.01, 'TV meets at least one viewport edge');
  video.currentTime = cue + overlap + 4.9;
  intro.frame();
  const held = JSON.stringify(room.camOverride);
  video.readyState = 1;
  intro.frame();
  assert.equal(JSON.stringify(room.camOverride), held, 'A stalled trailer must hold the camera');
  video.readyState = 4;
  video.currentTime = cue + overlap + 5.01;
  intro.frame();
  intro.frame();
  assert.equal(handedOff, 1);
  assert.equal(app.tvHandoff, item.id);
  assert.equal(app.tvIntro, null);
  assert.equal(video.plays, 1);
  assert.equal(video.loads, 0, 'Handoff must not reload or seek the video');
  assert.equal(video.getAttribute('src'), item.url);
  assert.equal(video.paused, false);
  assert.equal(video.classList.contains('tv-intro'), false);
  assert.equal(video.style.clipPath, '');
  assert.equal(room.shape, null);
  assert.equal(room.sky.amount, 0);
  assert.equal(room.ambient, 1);
}

// Resizing and non-16:9 source material must preserve the same picture registration.
for (const [width, height, videoWidth, videoHeight] of [[1920, 800, 1440, 1080], [720, 1280, 1920, 800]]) {
  const { intro, video, room, from } = fixture(width, height);
  Object.assign(video, { videoWidth, videoHeight });
  intro.start({ from, onDone() {}, onEnd() {} });
  for (const progress of [0, 0.5, 0.8, 0.9, 0.99, 1]) {
    intro._zoom(progress);
    assertPictureRegistered(intro, room, video);
  }
  window.innerWidth = height;
  window.innerHeight = width;
  intro._zoom(0.95);
  assertPictureRegistered(intro, room, video);
  intro.cancel();
}

// The timing experiment delays playback itself, while the approved musical release
// and five-second camera move keep their schedule.
for (const [width, height] of [[1280, 720], [1920, 800], [720, 1280]]) {
  const { intro, app, video, room, from, setTime } = fixture(width, height);
  let handedOff = 0;
  const gains = [];
  const outgoing = { position: trailerAt, score, state: 'playing', ctx: { currentTime: 0 },
    scene: { roomState: { ambient: 1 } },
    bus: { gain: { cancelScheduledValues() {}, setTargetAtTime(g) { gains.push(g); } } },
  };
  app.experience = outgoing;
  room.ambient = from.ambient;
  intro.start({ from, start: 4.8, overlap, playDelay, outgoing, onDone: () => handedOff++, onEnd() {} });
  assert.equal(video.currentTime, 4.8, 'Keep the approved file cue');
  assert.equal(video.plays, 0, 'Preload and seek without starting playback');
  for (let t = 0; t < playDelay; t += 0.05) {
    setTime(t);
    intro.frame();
    assert.equal(video.plays, 0, 'The trailer stays paused until the delayed entrance');
    assert.equal(video.style.opacity, '0');
    if (trailerAt + t <= score.marks.cadence) assert.equal(gains.at(-1), 1);
    if (t >= overlap) {
      assert.equal(app.experience, null, 'Do not extend the music to delay the video');
      assert(room.camOverride.crop.scale > 1, 'The camera moves while the TV awaits playback');
    }
    assertPictureRegistered(intro, room, video);
  }
  setTime(playDelay);
  intro.frame();
  assert.equal(video.plays, 1);
  assert.equal(video.paused, false);
  const held = JSON.stringify(room.camOverride);
  video.readyState = 1;
  setTime(playDelay + 3);
  intro.frame();
  assert.equal(JSON.stringify(room.camOverride), held, 'Once playback is due, buffering holds the camera');
  assert.equal(handedOff, 0);
  video.readyState = 4;
  const arrival = 4.8 + overlap + 5 - playDelay;
  video.currentTime = arrival - 0.01;
  intro.frame();
  assert.equal(handedOff, 0, 'Do not complete the camera move early');
  assertPictureRegistered(intro, room, video);
  video.currentTime = arrival + 0.01;
  intro.frame();
  assert.equal(handedOff, 1, 'The camera still completes at 35 seconds into the showcase');
  assert.equal(video.plays, 1);
  assert.equal(video.loads, 0);
  assert.equal(app.tvHandoff, item.id);
}

// Ending mid-move and media failure both leave an ordinary room for the next screen.
for (const action of ['cancel', 'error']) {
  const { intro, app, video, room, from } = fixture();
  let handedOff = false;
  room.zoom(-2000);
  intro.start({ from, onDone: () => { handedOff = true; }, onEnd() {} });
  video.currentTime = 4;
  intro.frame();
  if (action === 'cancel') intro.cancel();
  else video.dispatchEvent(new Event('error'));
  assert.equal(handedOff, action === 'error');
  assert.equal(app.tvIntro, null);
  assert.equal(room.shape, null);
  assert.equal(room.sky.amount, 0);
  assert.equal(video.style.transform, '');
  assert.deepEqual(room.cam, room.presets.overview);
  assert.equal(room.camOverride, null);
  assert.equal(room.camT, undefined, 'Returning from the TV intro must not queue a second zoom');
  if (action === 'cancel') {
    assert.equal(video.paused, true);
    assert.equal(video.getAttribute('src'), undefined);
    assert.equal(room.preset, 'overview');
  }
}

// Next/End during the overlap must stop both owners, including a trailer still seeking to its cue.
{
  const { app, video, room, from } = fixture();
  const run = { state: 'playing', position: trailerAt, score,
    fadeOut() { assert.fail('The controller must not schedule an independent fade'); } };
  app.experience = run;
  app.router = { current: { path: '/' } };
  const showcase = Object.assign(Object.create(Showcase.prototype), { app, token: 1, run, lastCam: from });
  await showcase._playOnTV(program.steps[1], 1, overlap);
  assert.equal(showcase.intro.outgoing, run);
  assert.equal(showcase.intro.playDelay, playDelay);
  assert.equal(video.plays, 0, 'The controller passes the requested playback delay');
  assert.equal(video.currentTime, program.steps[1].start);
  video.seeking = true;
  showcase._teardown();
  assert.equal(run.state, 'stopped');
  assert.equal(app.experience, null);
  assert.equal(app.tvIntro, null);
  assert.equal(video.paused, true);
  assert.equal(video.getAttribute('src'), undefined);
  assert.equal(room.sky.amount, 0);
  video.dispatchEvent(new Event('loadedmetadata'));
  assert.equal(video.plays, 0, 'Late metadata after cancellation must not start delayed playback');
}
// Manually skipping ahead should start the trailer without waiting for the experiment's entrance.
{
  const { app, video, from } = fixture();
  app.router = { current: { path: '/' } };
  const showcase = Object.assign(Object.create(Showcase.prototype), { app, token: 1, lastCam: from });
  await showcase._playOnTV(program.steps[1], 1, 0);
  assert.equal(showcase.intro.playDelay, 0);
  assert.equal(video.plays, 1);
  showcase._teardown();
}
console.log('Showcase checks passed: standalone Sound Check release in 5.1/stereo; ten-second arrival; ensemble and drop; delayed playback and camera timing; protected impact; media-clock blend; continuous zoom; framing; buffering; one-element handoff; cancellation and errors.');
