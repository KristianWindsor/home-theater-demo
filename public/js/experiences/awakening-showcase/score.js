import { Score } from '../core/timeline.js';
import { compose as originalAwakening } from '../room-wakes-up/score.js';

export function compose() {
  // Five short solo phrases in three, then the original ensemble in four.
  const s = new Score({ duration: 30, bpm: 108, beatsPerBar: 3, offset: 0.45 });
  const T = s.tempo;
  const original = originalAwakening();
  // Let the center solo release into the original's accelerating pickup. From there the
  // groove, sub line and held beat all run on the original four-beat, 90 BPM clock.
  const relay = T.t(5);
  const pickup = original.tempo.t(9);
  const offset = relay - pickup;
  const sub = original.marks.C + offset;
  const build = original.marks.build + offset;
  const breath = original.marks.breath + offset;
  const drop = original.marks.drop + offset;
  // Two complete bars after the impact, then the ensemble lands together on D.
  // Its ringing release overlaps Broadway instead of fading an unfinished phrase.
  const bassEnd = original.tempo.t(16);
  const cadence = bassEnd + offset;
  const screen = s.duration - 4.95;
  s.chapter(0, 'Call and answer');
  s.chapter(relay, 'Around the couch');
  s.chapter(sub, 'The bass line');
  s.chapter(build, 'The drop');
  s.chapter(cadence, 'Resolution');
  for (const [name, time] of Object.entries({ relay, sub, build, breath, drop, screen, cadence })) s.mark(name, time);

  const voices = { FL: 'keys', FR: 'glass', SR: 'box', SL: 'air', C: 'hum' };
  const note = (bar, beat, spk, n, beats, vel, extra = {}) => s.add({
    t: T.t(bar, beat), inst: voices[spk], spk, n, dur: beats * T.beat, vel, ...extra,
  });

  // Each bar is still a discrete channel ID. The last two eighth notes lead into the next voice.
  const solos = [
    ['FL', 'felt keys', [[0, 62, 1], [1.5, 69, 0.5], [2, 73, 0.5], [2.5, 76, 0.5]]],
    ['FR', 'bowed glass', [[0, 78, 1.7], [2, 76, 0.55], [2.65, 73, 0.3]]],
    ['SR', 'music box', [[0, 81, 0.8], [1, 85, 0.5], [1.75, 83, 0.5], [2.5, 78, 0.4]]],
    ['SL', 'breath', [[0, 76, 1.3], [1.5, 73, 0.6], [2.25, 69, 0.65]]],
    ['C', 'hum', [[0, 62, 2.65], [1, 69, 1.65]]],
  ];
  solos.forEach(([spk, label, phrase], bar) => {
    const muteAt = T.t(bar + 1) - 0.04;
    s.callout(T.t(bar), spk === 'C' ? 'FC' : spk, label, T.bar - 0.05);
    for (const [beat, n, dur] of phrase) note(bar, beat, spk, n, dur, 0.8, { intro: true, muteAt });
  });

  // Keep the ensemble around the bass, including the groove's return after the
  // held beat. Muting it at the build leaves only an isolated rumble after the slam.
  for (const e of original.events) {
    if (e.t < pickup || e.t >= bassEnd) continue;
    const t = e.t + offset;
    s.add({ ...e, t, relay: !!e.hocket });
  }
  s.callout(sub, 'LFE', 'the bass line', original.tempo.bar);
  s.callout(build, 'LFE', 'the build', breath - build);
  s.callout(drop, 'LFE', 'low D, 37 Hz', original.tempo.bar);

  // A single home chord on the next downbeat, in the voices already playing.
  // The melody settles from F# to D; the pulse stops and the chord releases.
  for (const [inst, spk, n, dur, vel, extra] of [
    ['pluck', 'FL', 74, 1.05, 0.5, { arp: true }],
    ['glass', 'FR', 78, 0.85, 0.4],
    ['box', 'SR', 81, 0.6, 0.28],
    ['air', 'SL', 74, 1.0, 0.48],
    ['hum', 'C', 50, 1.0, 0.4],
    ['hum', 'C', 57, 1.0, 0.25],
    ['sub', 'LFE', 26, 1.2, 0.42, { swell: true }],
  ]) s.add({ t: cadence, inst, spk, n, dur, vel, ...extra, cadence: true });

  return s.done();
}
