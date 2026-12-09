// The room's musical release and optical push lead into Broadway on the TV.
// The same video continues into the player, with an optional delayed entrance.
import { clamp, smoothstep } from '../gl/math.js';
import { settings } from './settings.js';

const LEAD = 2.2;
const ZOOM = 5;
const FOV = 0.75;
const smoother = (x) => x * x * x * (x * (x * 6 - 15) + 10);

/** { theta, phi, radius, target, fov } for an eye looking at a target. */
function orbitOf(eye, target, fov) {
  const d = [eye[0] - target[0], eye[1] - target[1], eye[2] - target[2]];
  const radius = Math.hypot(d[0], d[1], d[2]) || 1;
  return { theta: Math.atan2(d[0], d[2]), phi: Math.asin(clamp(d[1] / radius, -1, 1)), radius, target: target.slice(), fov };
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
/** matrix3d taking four source points onto q (top-left, top-right, bottom-left, bottom-right). */
function pinTo(source, q) {
  const t = mul3(basis(q), adj(basis(source)));
  const n = t.map((x) => x / t[8]);
  return `matrix3d(${n[0]},${n[3]},0,${n[6]},${n[1]},${n[4]},0,${n[7]},0,0,1,0,${n[2]},${n[5]},0,${n[8]})`;
}

export class TVIntro {
  constructor(app, item) {
    this.app = app;
    this.item = item;
    this.video = document.getElementById('video');
    this.previousPreload = this.video.preload;
    this.events = new AbortController();
    this.watched = 0; // seconds of the trailer played
    this.clock = () => performance.now() / 1000;
    this.done = false;
    const room = app.room;
    const tv = room.tv;
    const screenZ = tv.z + 0.0181; // the screen sits just proud of the bezel (room.build)
    this.screen = { w: tv.w, h: tv.h, y: tv.y, z: screenZ };
  }

  /** Buffer on the player's video element while Awakening still owns the room. */
  preload() {
    const v = this.video;
    v.preload = 'auto';
    if (v.getAttribute('src') !== this.item.url) v.setAttribute('src', this.item.url);
  }

  start({ from, start = 0, end = Infinity, overlap = 0, playDelay = 0, outgoing = null, onDone, onEnd }) {
    const app = this.app;
    const room = app.room;
    const v = this.video;
    this.onDone = onDone;
    this.onEnd = onEnd;
    this.start0 = start;
    this.end = end;
    this.overlap = overlap;
    this.playDelay = playDelay;
    this.startedAt = this.clock();
    this.transitionTime = 0;
    this.playRequested = false;
    this.outgoing = outgoing;
    this.outgoingAt = outgoing?.position || 0;
    this.pose = from || { eye: room.eye(), target: room.cam.target.slice(), fov: FOV };
    // The musical release and camera keep their schedule even when playback is
    // intentionally delayed. Once playback starts, its clock carries the move.
    this.moveStart = overlap || LEAD;
    room.shake = 0;
    this.ambient0 = from?.ambient ?? room.ambient;
    this.restoreAmbient = outgoing?.scene?.roomState?.ambient ?? room.ambient;
    this.restorePost = outgoing?.scene?.roomState ? outgoing.scene.roomState.post : room.postOverride;
    this.post0 = room.postOverride;
    room.setShape(null);
    room.sky.amount = 0;
    this.started = true;
    app.tvIntro = this;
    app.emit('tvintro', true);
    v.classList.remove('on');
    v.classList.add('tv-intro');
    v.style.opacity = '0';
    room.tvGain = 0;
    this._zoom(0);
    this.preload();
    v.volume = overlap ? 0 : settings.volume;
    const once = { once: true, signal: this.events.signal };
    // The full player can display its usual playback controls if autoplay or decoding fails.
    v.addEventListener('error', () => this._finish(), once);
    if (v.error) return this._finish();
    const go = () => {
      if (this.done) return;
      try {
        if (v.currentTime !== start) v.currentTime = start;
      } catch { /* not seekable yet */ }
      this.cued = true;
      this._playWhenDue();
    };
    if (v.readyState >= 1) go();
    else v.addEventListener('loadedmetadata', go, once);
  }

  /** Pre-seek while hidden, but do not start the video until its scheduled entrance. */
  _playWhenDue() {
    if (this.done || this.playRequested || !this.cued || this.clock() - this.startedAt < this.playDelay) return;
    this.playRequested = true;
    this.video.play().catch((e) => {
      if (!this.done && e?.name !== 'AbortError') this._finish();
    });
  }

  /** Advance to the delayed entrance, then follow media playback so buffering holds the shot. */
  frame() {
    if (this.done) return;
    const app = this.app;
    const room = app.room;
    const v = this.video;
    if (v.ended || (!v.seeking && v.currentTime >= this.end)) {
      this.onEnd();
      return;
    }
    this._playWhenDue();
    if (this.playRequested && !v.seeking && v.readyState >= 2) this.watched = Math.max(0, v.currentTime - this.start0);
    this.transitionTime = this.playRequested ? this.playDelay + this.watched
      : clamp(this.clock() - this.startedAt, 0, this.playDelay);
    if (this.overlap) {
      const fadeIn = Math.min(2, this.overlap, Math.max(0.1, this.moveStart + ZOOM - this.playDelay));
      v.volume = settings.volume * smoothstep(0, fadeIn, this.watched);
      this._blend();
    }
    const u = clamp((this.transitionTime - this.moveStart) / ZOOM, 0, 1);
    // Keep the room's last lighting through the push. The video itself supplies
    // the final black letterbox, without fading the entire room out in advance.
    if (!this.outgoing) {
      room.ambient = this.ambient0;
      room.postOverride = this.post0;
    }
    // the picture: letterboxed on the TV as the player will show it
    const vw = v.videoWidth, vh = v.videoHeight;
    const tvA = this.screen.w / this.screen.h;
    room.tvFit = vw && vh ? (vw / vh > tvA ? [1, (vw / vh) / tvA] : [tvA / (vw / vh), 1]) : [1, 1];
    const fps = this.item.probe?.video?.fps || 30;
    const tex = v.readyState >= 2 ? app._videoTexture(v, fps) : null;
    room.setTVSource(tex || app._black(), [0.07, 0.075, 0.09]);
    // A cued trailer can begin on a visible frame. Reveal it through the same
    // short dissolve on the TV texture and its native-video overlay.
    const reveal = smoothstep(0, 0.65, this.watched);
    room.tvGain = reveal;
    v.style.opacity = String(reveal);
    this._zoom(smoother(u));
    if (u === 1 && this.playRequested && !v.paused && !v.seeking && v.readyState >= 2) this._finish();
  }

  /** Let the musical phrase land before releasing it into the trailer. Buffering
   * holds the blend instead of fading into silence while the video is stalled. */
  _blend() {
    const run = this.outgoing;
    if (!run) return;
    const marks = run.score?.marks;
    const release = marks?.cadence ?? (marks?.drop === undefined ? this.outgoingAt : marks.drop + 2);
    const protect = Math.max(0, release - this.outgoingAt);
    const mix = smoothstep(Math.min(protect, Math.max(0, this.overlap - 0.25)), this.overlap, this.transitionTime);
    const gain = Math.cos(mix * Math.PI / 2);
    if (gain !== this.lastGain && run.bus && run.ctx) {
      const g = run.bus.gain, now = run.ctx.currentTime;
      g.cancelScheduledValues(now);
      g.setTargetAtTime(gain, now, 0.015);
      this.lastGain = gain;
    }
    if (this.transitionTime < this.overlap) return;
    const room = this.app.room;
    this.ambient0 = room.ambient;
    this.post0 = room.postOverride;
    if (this.app.experience === run) this.app.stopExperience();
    this.app.rig.setMode('hold');
    this.outgoing = null;
  }

  /** Keep the actual picture registered to the TV for the entire zoom. Only
   * reveal its black letterbox padding at the end; never enlarge the video separately. */
  _zoom(progress) {
    const room = this.app.room;
    const v = this.video;
    const W = window.innerWidth, H = window.innerHeight;
    const { w, h, y, z } = this.screen;
    const aspect = v.videoWidth && v.videoHeight ? v.videoWidth / v.videoHeight : w / h;
    const pictureW = Math.min(w, h * aspect), pictureH = pictureW / aspect;
    const project = () => [[-1, 1], [1, 1], [-1, -1], [1, -1]].flatMap(([dx, dy]) => {
      const p = room.project([dx * pictureW / 2, y + dy * pictureH / 2, z], W, H);
      return [p.x, p.y];
    });
    if (!this.framing || this.framing.W !== W || this.framing.H !== H || this.framing.aspect !== aspect) {
      room.camOverride = { ...this.pose };
      const q = project();
      const width = (Math.hypot(q[2] - q[0], q[3] - q[1]) + Math.hypot(q[6] - q[4], q[7] - q[5])) / 2;
      const height = width / aspect;
      this.framing = { W, H, aspect, scale: Math.min(W / width, H / height),
        cx: (q[0] + q[2] + q[4] + q[6]) / (2 * W) - 1,
        cy: 1 - (q[1] + q[3] + q[5] + q[7]) / (2 * H) };
    }
    const f = this.framing;
    const scale = Math.pow(f.scale, progress);
    const k = Math.abs(f.scale - 1) < 1e-6 ? progress : (scale - 1) / (f.scale - 1);
    room.camOverride = { ...this.pose, crop: { scale, x: -k * f.scale * f.cx, y: -k * f.scale * f.cy } };
    // Use the player's final layout from the start. Map its contained picture,
    // rather than its outer box, onto the picture inside the room's TV.
    const contentW = Math.min(W, H * aspect), contentH = contentW / aspect;
    const x0 = (W - contentW) / 2, y0 = (H - contentH) / 2;
    v.style.width = `${W}px`;
    v.style.height = `${H}px`;
    v.style.transform = pinTo([x0, y0, x0 + contentW, y0, x0, y0 + contentH, x0 + contentW, y0 + contentH], project());
    // While the room is visible, trim the overlay at the physical TV bezel.
    // Revealing padding changes only the black bars, never the size of the picture.
    const trim = 1 - smoothstep(0.8, 1, progress);
    const insetX = Math.max(0, (W - contentW * w / pictureW) / 2) * trim;
    const insetY = Math.max(0, (H - contentH * h / pictureH) / 2) * trim;
    v.style.clipPath = `inset(${insetY}px ${insetX}px)`;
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
    if (this.started) this._clearStyle();
    else v.preload = this.previousPreload;
    v.pause();
    v.removeAttribute('src');
    v.load();
    if (this.started) this._restoreRoom(true);
    else {
      this.events.abort();
      this.done = true;
    }
  }

  _clearStyle() {
    const v = this.video;
    this.events.abort();
    v.preload = this.previousPreload;
    v.volume = settings.volume;
    v.classList.remove('tv-intro');
    for (const k of ['width', 'height', 'transform', 'opacity', 'clipPath']) v.style[k] = '';
  }

  _restoreRoom(glide) {
    this.done = true;
    const app = this.app;
    const room = app.room;
    const o = room.camOverride;
    room.camOverride = null;
    room.ambient = this.restoreAmbient;
    room.postOverride = this.restorePost;
    room.setShape(null);
    room.sky.amount = 0;
    room.tvFit = [1, 1];
    room.tvGain = 1;
    room.setTVSource(null, [0.03, 0.045, 0.08]);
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
