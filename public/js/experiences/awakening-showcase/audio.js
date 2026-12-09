import { playNotes } from '../room-wakes-up/audio.js';
import { Modal } from '../audio/instruments.js';
import { Curve, mtof, smoothstep } from '../core/timeline.js';

// Two close fundamentals and a short octave give the keys a soft hammer attack and a beating tail.
const FELT = [[1, 1, 1], [1.002, 0.42, 1.1], [2, 0.46, 0.58], [3, 0.17, 0.45], [7.01, 0.08, 0.18]];

export default function setup(st, score, { handoff = false } = {}) {
  const { relay, breath, drop } = score.marks;
  st.set('t60A', 0.55);
  st.set('revA', [[0, 0], [relay, 0], [relay + 0.35, 0.85]]);
  // Keep the room's reverb through the lift. Duck its tails for the original's held beat.
  const master = new Curve([[0, 0.7], [breath, 0.7], [breath + 0.12, 0.22], [drop - 0.006, 0.22], [drop, 0.7],
    [score.duration - 0.08, 0.7], [score.duration, 0]]);
  // The showcase blends this bus into the trailer on its media clock. Only
  // de-click the PCM boundary here; a second long fade would hollow out that blend.
  // On Sound Check the same closing chord releases here, on the score clock,
  // so pause, resume and chapter jumps keep the standalone ending intact.
  st.set('master', handoff ? master : (t) => master.at(t)
    * Math.cos(smoothstep(score.marks.cadence, score.duration, t) * Math.PI / 2));
  playNotes(st, score);
  for (const e of score.events) {
    if (e.inst !== 'keys') continue;
    const end = e.muteAt ?? score.duration;
    st.note(e.t, Modal, {
      freq: mtof(e.n), modes: FELT, vel: e.vel, t60: 1.45 + e.dur, hard: 0.34, noise: 0.07, seed: e.n,
    }, { spk: e.spk, rev: 0.26, gain: (t) => 0.78 * (1 - smoothstep(end - 0.06, end, t)) });
  }
}
