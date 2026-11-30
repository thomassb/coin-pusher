import { machineConfig } from '../config/machineConfig';
import type { Vec3 } from './layout';

/** Cosine cam face position for a pusher phase in radians. */
export function faceZFromPhase(phase: number): number {
  const { faceMinZ, stroke } = machineConfig.pusher;
  return faceMinZ + (stroke / 2) * (1 - Math.cos(phase));
}

/** Cosine cam: retracted at t = 0, fully extended at half the cycle. */
export function pusherFaceZ(timeSeconds: number): number {
  const { cycleSec } = machineConfig.pusher;
  return faceZFromPhase((2 * Math.PI * timeSeconds) / cycleSec);
}

/** Body centre in the flat local machine frame. */
export function pusherCenterLocal(timeSeconds: number): Vec3 {
  const { height, depth, cycleSec } = machineConfig.pusher;
  const phase = (2 * Math.PI * timeSeconds) / cycleSec;
  return { x: 0, y: height / 2, z: faceZFromPhase(phase) - depth / 2 };
}

/** Body centre for an explicit phase, used by the phase-based simulation. */
export function pusherCenterFromPhase(phase: number): Vec3 {
  const { height, depth } = machineConfig.pusher;
  return { x: 0, y: height / 2, z: faceZFromPhase(phase) - depth / 2 };
}

/**
 * Body-local hull with a flat rear top and a bevel down toward the front face.
 * The face stays near 0.11 m high; the bevel sheds coins that ride up.
 */
export function pusherHullPoints(): Float32Array {
  const { width, height, depth, topRampDeg } = machineConfig.pusher;
  const hx = width / 2;
  const yBottom = -height / 2;
  const yTop = height / 2;
  const zRear = -depth / 2;
  const zFront = depth / 2;
  const bevelDepth = 0.05;
  const zBevel = zFront - bevelDepth;
  const yBevel = yTop - bevelDepth * Math.tan((topRampDeg * Math.PI) / 180);

  return new Float32Array([
    -hx, yBottom, zRear,
    hx, yBottom, zRear,
    -hx, yBottom, zFront,
    hx, yBottom, zFront,
    -hx, yTop, zRear,
    hx, yTop, zRear,
    -hx, yTop, zBevel,
    hx, yTop, zBevel,
    -hx, yBevel, zFront,
    hx, yBevel, zFront,
  ]);
}
