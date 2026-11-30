import { machineConfig } from '../config/machineConfig';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface Quat {
  x: number;
  y: number;
  z: number;
  w: number;
}

/** The whole machine is built flat, then tilted toward the player. */
export const slopeRad = (machineConfig.bed.slopeDeg * Math.PI) / 180;

const sinSlope = Math.sin(slopeRad);
const cosSlope = Math.cos(slopeRad);

export const groupQuaternion: Quat = {
  x: Math.sin(slopeRad / 2),
  y: 0,
  z: 0,
  w: Math.cos(slopeRad / 2),
};

/** Local machine frame -> world frame. The group sits at the origin. */
export function localToWorld(local: Vec3): Vec3 {
  return {
    x: local.x,
    y: local.y * cosSlope - local.z * sinSlope,
    z: local.y * sinSlope + local.z * cosSlope,
  };
}

/** World frame -> local machine frame. */
export function worldToLocal(world: Vec3): Vec3 {
  return {
    x: world.x,
    y: world.y * cosSlope + world.z * sinSlope,
    z: -world.y * sinSlope + world.z * cosSlope,
  };
}
