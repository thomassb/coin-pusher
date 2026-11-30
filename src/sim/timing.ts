import { machineConfig } from '../config/machineConfig';

/** How far the pusher face travels while a coin falls from the drop height. */
export function fallTravel(): number {
  const { drop, pusher, gravity } = machineConfig;
  const fallTime = Math.sqrt((2 * drop.height) / Math.abs(gravity));
  const maxFaceSpeed = (pusher.stroke / 2) * ((Math.PI * 2) / pusher.cycleSec);
  return maxFaceSpeed * fallTime + 0.005;
}

/**
 * A coin is safe when the face will still be behind its landing spot; the
 * radius makes giant placements stricter.
 */
export function isDropSafe(faceZ: number, radius: number): boolean {
  return faceZ + fallTravel() < machineConfig.drop.z - radius;
}
