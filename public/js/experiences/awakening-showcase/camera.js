import { clamp, lerp } from '../core/timeline.js';

export const ARRIVAL_SECONDS = 10;

/** Capture the displayed pose, including a user orbit or an unfinished preset move. */
export function currentPose(room) {
  const c = room.camOverride;
  return {
    eye: c ? c.eye.slice() : room.eye(),
    target: (c ? c.target : room.cam.target).slice(),
    fov: c?.fov || 0.75, lensShiftY: c?.lensShiftY || 0,
  };
}

/** A slow arrival with zero velocity and acceleration at both ends. */
export function arrivalPose(from, to, seconds) {
  const u = clamp(seconds / ARRIVAL_SECONDS, 0, 1);
  const k = u * u * u * (u * (u * 6 - 15) + 10);
  return {
    eye: from.eye.map((v, i) => lerp(v, to.eye[i], k)),
    target: from.target.map((v, i) => lerp(v, to.target[i], k)),
    fov: lerp(from.fov, to.fov, k), lensShiftY: lerp(from.lensShiftY, to.lensShiftY, k),
  };
}
