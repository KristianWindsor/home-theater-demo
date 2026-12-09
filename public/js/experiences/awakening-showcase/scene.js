import { settings } from '../../core/settings.js';
import { LineBatch, Orbs, rgbMul } from '../core/gfx.js';
import { clamp, lastBefore, lerp, pulse, smoothstep, TAU } from '../core/timeline.js';
import { COLORS, Marbles } from '../room-wakes-up/marbles.js';
import { arrivalPose, currentPose } from './camera.js';

const PALETTE = {
  ...COLORS, pluck: [1, 0.59, 0.22], glass: [0.43, 0.8, 1],
  box: [0.79, 0.58, 1], air: [0.4, 0.89, 0.8], hum: [1, 0.82, 0.53],
};
const LIGHT = { FL: PALETTE.pluck, FR: PALETTE.glass, SR: PALETTE.box, SL: PALETTE.air, FC: PALETTE.hum, LFE: PALETTE.sub };

export class Scene {
  constructor(app, score) {
    this.app = app;
    this.room = app.room;
    this.score = score;
    this.notes = {};
    for (const e of score.events) {
      if (e.spk) (this.notes[e.spk === 'C' ? 'FC' : e.spk] ??= []).push(e);
    }
  }

  init() {
    const room = this.room;
    this.roomState = { ambient: room.ambient, post: room.postOverride };
    this.fromCamera = currentPose(room);
    room.camT = undefined;
    room.setShape(null);
    room.sky.amount = 0;
    this.marbles = new Marbles(this.app.gl, this.score, room, PALETTE, this.score.duration);
    this.rings = new LineBatch(this.app.gl, 900);
    this.halos = new Orbs(this.app.gl, 32);
    this.sub = Object.values(room.speakers).find((sp) => sp.role === 'LFE')?.top;
    room.layers.push(this);
    for (const sp of Object.values(room.speakers)) sp.glowColor = LIGHT[sp.role];
    // A fixed seat above the couch keeps the rear towers, the floor and the TV in one shot.
    const { back, front, W } = room.bounds;
    const eye = [0, room.tv.y + 1.5, back + W * 0.5];
    // Shift the lens down to include the floor while keeping the TV square to the viewer.
    const lensShiftY = (eye[1] - 0.85) / (eye[2] - (front + back) / 2 + 0.4);
    this.camera = { eye, target: [0, eye[1], room.tv.z], lensShiftY, fov: 0.75 };
    room.shake = 0;
    this.t = 0;
  }

  update(t, dt) {
    this.t = t;
    const room = this.room;
    const M = this.score.marks;
    const impact = pulse(t, M.drop, 0.07, 0.58) * (settings.reduceFlashing ? 0.3 : 1);
    room.camOverride = arrivalPose(this.fromCamera, this.camera, t);
    // Focus the lift, then let the whole room answer the slam with the groove.
    const solo = smoothstep(M.build - 0.4, M.build + 0.2, t) * (1 - smoothstep(M.drop, M.drop + 0.7, t));
    const breath = smoothstep(M.breath, M.breath + 0.12, t) * (1 - smoothstep(M.drop - 0.01, M.drop, t));
    room.ambient = lerp(this.roomState.ambient, 1.12, smoothstep(0, 3, t)) * (1 - 0.68 * solo) * (1 - 0.7 * breath) + 0.5 * impact;
    room.shake = settings.reduceFlashing ? 0 : 0.025 * impact;
    room.postOverride = { ...this.roomState.post, bloomStrength: 0.12 + 0.18 * impact,
      exposure: 1.75 * (1 - 0.18 * breath) + 0.7 * impact };
    // Broadway supplies the first image, on the drop's tail. Keep its entrance clear.
    room.setTVSource(this.app._black(), [0.025, 0.03, 0.045]);
    room.extraLights = this.marbles.states(t).filter((s) => s.flash > 0.02 || s.m.key === 'relay')
      .map((s) => ({
        pos: s.pos, col: rgbMul(s.m.col, (s.flash * 2.5 + 0.45) * s.alpha),
        dir: [0, 0, 0], cos: -2, range: s.m.heavy ? 5 : 2,
      }));
    if (this.sub && impact > 0.01) {
      const [x, y, z] = this.sub;
      room.extraLights.unshift({ pos: [x, y + 0.25, z + 0.3], col: rgbMul([1, 0.18, 0.05], 8 * impact), dir: [0, 0, 0], cos: -2, range: 8 });
    }
    // Show the authored position even when the output device folds it into stereo.
    room.update(dt, (role) => this.level(role, t));
  }

  level(role, t) {
    const notes = this.notes[role] || [];
    const e = notes[lastBefore(notes, t)];
    if (!e || t >= (e.muteAt ?? Infinity)) return 0;
    if (e.inst === 'riser') return smoothstep(e.t, e.t + e.dur, t) * (t < e.t + e.dur ? 0.65 : 0);
    if (e.inst === 'hum') return e.vel * smoothstep(e.t, e.t + 0.35, t) * (1 - smoothstep(e.t + e.dur, e.t + e.dur + 0.65, t));
    return e.vel * pulse(t, e.t, 0.025, e.inst === 'drop' ? 1.0 : 0.4);
  }

  light(f, t) {
    const M = this.score.marks;
    const tv = f.anchor === 'tv';
    const role = tv ? 'FC' : this.room.speakers[f.anchor]?.role;
    const solo = smoothstep(M.build - 0.4, M.build + 0.2, t) * (1 - smoothstep(M.drop, M.drop + 0.7, t));
    const wash = rgbMul(LIGHT[role] || PALETTE.hum, lerp(0.17, 0.015, solo));
    const accent = rgbMul(LIGHT[role] || [0, 0, 0], this.level(role, t));
    const impact = pulse(t, M.drop, 0.07, 0.58) * (settings.reduceFlashing ? 0.3 : 1);
    return wash.map((v, i) => v + accent[i] + impact * COLORS.sub[i]);
  }

  draw(ctx) {
    const t = this.t;
    this.marbles.draw(ctx, t);
    this.halos.begin();
    this.marbles.halos(t, (p, c, size) => this.halos.add(p, c, size));
    this.rings.begin();
    if (this.sub) this.floorWaves(t - this.score.marks.drop);
    const gl = this.app.gl;
    gl.depthMask(false);
    gl.enable(gl.BLEND);
    gl.blendFunc(gl.ONE, gl.ONE);
    const cam = { ...ctx, fov: this.room.camOverride.fov };
    this.rings.draw(cam);
    this.halos.draw(cam);
    gl.depthMask(true);
    gl.disable(gl.BLEND);
  }

  floorWaves(sinceDrop) {
    const [x, , z] = this.sub;
    const { front, back, W } = this.room.bounds;
    for (let i = 0; i < 3; i++) {
      const age = sinceDrop - i * 0.14;
      if (age < 0 || age > 2.6) continue;
      const radius = 0.38 + 3.3 * age;
      const pts = [];
      for (let k = 0; k <= 100; k++) {
        const angle = k * TAU / 100;
        pts.push([x + radius * Math.cos(angle), 0.045, z + radius * Math.sin(angle)]);
      }
      this.rings.add(pts, (u) => {
        const [px, , pz] = pts[Math.round(100 * u)];
        const edge = Math.min(W / 2 - Math.abs(px), pz - front, back - pz);
        return rgbMul([1, 0.35, 0.1], clamp(edge * 7, 0, 1) * 2.7 * Math.exp(-age * 1.4) / (1 + i));
      }, 0.028 - 0.006 * i);
    }
  }

  render(w, h) {
    this.room.render(w, h, this.app.rig.fixtures, null);
  }

  dispose() {
    const room = this.room;
    room.layers = room.layers.filter((layer) => layer !== this);
    this.marbles?.dispose();
    this.rings?.dispose();
    this.halos?.dispose();
    for (const sp of Object.values(room.speakers)) delete sp.glowColor;
    room.camOverride = null;
    room.postOverride = this.roomState.post;
    room.setShape(null);
    room.sky.amount = 0;
    room.ambient = this.roomState.ambient;
    room.extraLights = [];
    room.shake = 0;
    room.setTVSource(null, [0.03, 0.045, 0.08]);
  }
}
