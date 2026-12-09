// The showcase's way into the cinema demos: the trailer starts on the TV in the 3D room, the camera settles in behind
// the couch to watch it, then dollies in until the TV fills the frame. Near the end of the zoom the real video (the
// player's own <video>, already playing) fades in exactly over the TV's screen, pinned to its four corners, and
// then becomes the player: the same element carries on, so there's no reload, seek or gap in the sound.
//
// Phases: A (wall clock) the camera glides from where it is to a seat behind the couch, the lights going down;
// B (on the video's clock, so a stall holds the shot) a slow push in, from that seat to the screen filling the view;
// C (wall clock) a moment for the picture to open out to the whole window, then the player takes over.
import { clamp, lerp, smoothstep, easeInOut, fitFov } from '../gl/math.js';
import { settings } from './settings.js';

const GLIDE = 3.4; // phase A, seconds
const LEAD = 2.2; // seconds of the trailer on the TV before the push in starts
const ZOOM = 7.5; // phase B, seconds of the trailer
const OPEN = 0.6; // phase C, seconds
const FOV = 0.75; // the room's own field of view
const smoother = (x) => x * x * x * (x * (x * 6 - 15) + 10); // smootherstep: a very gentle start and landing

/** { theta, phi, radius, target, fov } for an eye looking at a target. */
function orbitOf(eye, target, fov) {
  const d = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
  const radius = Math.hypot(d[0], d[1], d[2]) || 1;
  return { theta: Math.atan2(d[0], d[2]), phi: Math.asin(clamp(d[1] / radius, -1, 1)), radius, target: target.slice(), fov };
}

function eyeOf(p) {
  const c = Math.cos(p.phi);
  return [p.target[0] + p.radius * c * Math.sin(p.theta), p.target[1] + p.radius * Math.sin(p.phi), p.target[2] + p.radius * c * Math.cos(p.theta)];
}

/** Between two camera poses: angles the short way round, the distance evenly in scale (a dolly feels steady). */
function mix(a, b, k) {
  let dth = b.theta - a.theta;
  if (dth > Math.PI) dth -= Math.PI * 2;
  if (dth < -Math.PI) dth += Math.PI * 2;
  return {
    theta: a.theta + dth * k, phi: lerp(a.phi, b.phi, k), radius: a.radius * Math.pow(b.radius / a.radius, k),
    target: a.target.map((v, i) => lerp(v, b.target[i], k)), fov: lerp(a.fov, b.fov, k),
  };
}

// ---------------------------------------------------------------- a CSS transform that pins a box to four points
function adj(m) {
  return [m[4] * m[8] - m[5] * m[7], m[2] * m[7] - m[1] * m[8], m[1] * m[5] - m[2] * m[4],
    m[5] * m[6] - m[3] * m[8], m[0] * m[8] - m[2] * m[6], m[2] * m[3] - m[0] * m[5],
    m[3] * m[7] - m[4] * m[6], m[1] * m[6] - m[0] * m[7], m[0] * m[4] - m[1] * m[3]];
}
function mul3(a, b) {
  const c = new Array(9);
  for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) c[i * 3 + j] = a[i * 3] * b[j] + a[i * 3 + 1] * b[3 + j] + a[i * 3 + 2] * b[6 + j];
  return c;
}
function basis(p) {
  const m = [p[0], p[2], p[4], p[1], p[3], p[5], 1, 1, 1];
  const a = adj(m);
  const v = [a[0] * p[6] + a[1] * p[7] + a[2], a[3] * p[6] + a[4] * p[7] + a[5], a[6] * p[6] + a[7] * p[7] + a[8]];
  return mul3(m, [v[0], 0, 0, 0, v[1], 0, 0, 0, v[2]]);
}
/** matrix3d taking a w x h box (top-left, top-right, bottom-left, bottom-right) onto the points q (x, y pairs). */
function pinTo(w, h, q) {
  const t = mul3(basis(q), adj(basis([0, 0, w, 0, 0, h, w, h])));
  const n = t.map((x) => x / t[8]);
  return `matrix3d(${n[0]},${n[3]},0,${n[6]},${n[1]},${n[4]},0,${n[7]},0,0,1,0,${n[2]},${n[5]},0,${n[8]})`;
}

export class TVIntro {
  /**
   * item: the trailer (same-origin, so its frames can be drawn on the TV). from: the camera to start from
   * ({ eye, target, fov }, e.g. where a show left it), else the room's own. start: seconds into the video.
   * onDone: called once the video fills the window and is ready to hand over to the player.
   */
  constructor(app, item, { from = null, start = 0, onDone = null } = {}) {
    this.app = app;
    this.item = item;
    this.start0 = start;
    this.onDone = onDone;
    this.video = document.getElementById('video');
    this.t = 0; // wall clock
    this.watched = 0; // seconds of the trailer played
    this.openT = 0;
    this.done = false;
    const room = app.room;
    const tv = room.tv;
    const screenZ = tv.z + 0.0181; // the screen sits just proud of the bezel (room.build)
    this.screen = { w: tv.w, h: tv.h, y: tv.y, z: screenZ };
    const tgt = [0, tv.y, screenZ];
    this.p0 = from ? orbitOf(from.eye, from.target, from.fov || FOV) : orbitOf(room.eye(), room.cam.target, FOV);
    // the seat: behind the couch, a little to the right and above, the speakers framing the TV
    const couch = room.presets.couch;
    const back = room.bounds.back;
    const r1 = Math.min(couch.radius + 1.5, back - 0.35 - screenZ);
    this.p1 = { theta: 0.21, phi: 0.12, radius: r1, target: tgt, fov: FOV };
    this.ambient0 = room.ambient;
  }

  /** Load the trailer and start it (on the TV: the element stays invisible until the end of the zoom). */
  start() {
    const app = this.app;
    const v = this.video;
    app.tvIntro = this;
    app.emit('tvintro', true);
    v.classList.remove('on');
    v.classList.add('tv-intro');
    v.style.opacity = '0';
    v.style.backgroundColor = 'transparent';
    this._place();
    if (v.getAttribute('src') !== this.item.url) v.setAttribute('src', this.item.url);
    v.volume = settings.volume;
    const go = () => {
      if (this.done) return;
      try {
        v.currentTime = this.start0;
      } catch { /* not seekable yet */ }
      v.play().catch((e) => {
        if (!e || e.name !== 'AbortError') console.warn('[tv intro] play()', e);
      });
    };
    if (v.readyState >= 1) go();
    else v.addEventListener('loadedmetadata', go, { once: true });
  }

  /** Each frame, before the room draws: the camera, the lights, and where the real video sits over the TV. */
  frame(dt) {
    if (this.done) return;
    const app = this.app;
    const room = app.room;
    const v = this.video;
    this.t += dt;
    if (!v.paused && !v.seeking && v.readyState >= 3) this.watched += dt;
    const a = easeInOut(clamp(this.t / GLIDE, 0, 1));
    const u = clamp((this.watched - LEAD) / ZOOM, 0, 1);
    const W = window.innerWidth, H = window.innerHeight;
    // the end of the push in: the screen just fits the window, as the player will show it
    const fy = fitFov(FOV, W / H);
    const tn = Math.tan(fy / 2);
    const fit = Math.max(this.screen.h / 2 / tn, this.screen.w / 2 / (tn * (W / H)));
    const p2 = { theta: 0, phi: 0, radius: fit, target: this.p1.target, fov: FOV };
    const pose = mix(mix(this.p0, this.p1, a), p2, smoother(u));
    room.camOverride = { eye: eyeOf(pose), target: pose.target, fov: pose.fov };
    room.ambient = lerp(this.ambient0, 0.4, a); // the lights go down for the film
    // the picture: letterboxed on the TV as the player will show it
    const vw = v.videoWidth, vh = v.videoHeight;
    const tvA = this.screen.w / this.screen.h;
    room.tvFit = vw && vh ? (vw / vh > tvA ? [1, (vw / vh) / tvA] : [tvA / (vw / vh), 1]) : [1, 1];
    // the real video over the TV, fading in near the end of the push in
    v.style.opacity = String(smoothstep(0.72, 0.96, u));
    if (u < 1) {
      this._place();
      if (v.ended) this._open(1);
      return;
    }
    this.openT += dt;
    const k = clamp(this.openT / OPEN, 0, 1);
    this._open(easeInOut(k));
    if (k >= 1 || v.ended) this._finish();
  }

  /** The video's box pinned to the TV screen's corners, as this frame's camera sees them. */
  _place() {
    const room = this.app.room;
    const v = this.video;
    const W = window.innerWidth, H = window.innerHeight;
    const s = this.screen;
    const x = s.w / 2, y0 = s.y - s.h / 2, y1 = s.y + s.h / 2;
    const q = [[-x, y1], [x, y1], [-x, y0], [x, y0]].flatMap(([px, py]) => {
      const p = room.project([px, py, s.z], W, H);
      return [p.x, p.y];
    });
    const bw = 1600, bh = bw / (s.w / s.h);
    v.style.width = `${bw}px`;
    v.style.height = `${bh}px`;
    v.style.left = '0px';
    v.style.top = '0px';
    v.style.transform = pinTo(bw, bh, q);
  }

  /** Phase C: from the TV's screen (straight on by now) out to the whole window, the room going to black. */
  _open(k) {
    const room = this.app.room;
    const v = this.video;
    const W = window.innerWidth, H = window.innerHeight;
    const s = this.screen;
    const a = room.project([-s.w / 2, s.y + s.h / 2, s.z], W, H);
    const b = room.project([s.w / 2, s.y - s.h / 2, s.z], W, H);
    const r = { x: lerp(a.x, 0, k), y: lerp(a.y, 0, k), w: lerp(b.x - a.x, W, k), h: lerp(b.y - a.y, H, k) };
    v.style.transform = 'none';
    v.style.left = `${r.x}px`;
    v.style.top = `${r.y}px`;
    v.style.width = `${r.w}px`;
    v.style.height = `${r.h}px`;
    v.style.opacity = '1';
    v.style.backgroundColor = `rgba(0, 0, 0, ${k})`;
  }

  /** The video fills the window: it becomes the player's (still playing), and the room is put back. */
  _finish() {
    if (this.done) return;
    const v = this.video;
    this._clearStyle();
    v.classList.add('on');
    this.app.tvHandoff = this.item.id; // the player adopts the playing video instead of loading it again
    this._restoreRoom(false);
    if (this.onDone) this.onDone();
  }

  /** Stopped part way (Next, End): the video stops and the camera glides back to the whole room. */
  cancel() {
    if (this.done) return;
    const v = this.video;
    this._clearStyle();
    v.pause();
    v.removeAttribute('src');
    v.load();
    this._restoreRoom(true);
  }

  _clearStyle() {
    const v = this.video;
    v.classList.remove('tv-intro');
    for (const k of ['opacity', 'backgroundColor', 'width', 'height', 'left', 'top', 'transform']) v.style[k] = '';
  }

  _restoreRoom(glide) {
    this.done = true;
    const app = this.app;
    const room = app.room;
    const o = room.camOverride;
    room.camOverride = null;
    room.ambient = this.ambient0;
    room.tvFit = [1, 1];
    if (glide && o) {
      // from where the camera is now, back to the overview
      const p = orbitOf(o.eye, o.target, FOV);
      room.cam = { theta: p.theta, phi: p.phi, radius: p.radius, target: p.target };
      room.goTo('overview', 1.6);
    } else {
      const ov = room.presets.overview;
      room.cam = { ...ov, target: ov.target.slice() };
      room.camT = undefined;
      room.preset = 'overview';
      room.idleBase = undefined;
    }
    room.lastInteract = room.time;
    if (app.tvIntro === this) app.tvIntro = null;
    app.emit('tvintro', false);
  }
}
