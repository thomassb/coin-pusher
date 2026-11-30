import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { machineConfig } from '../config/machineConfig';
import { createMachineMeshes } from '../render/MachineMeshes';

describe('machine VFX meshes', () => {
  it('raises both gutter gates with the shield amount', () => {
    const machine = createMachineMeshes();
    const gates = machine.group.children.filter(
      (child): child is THREE.Mesh =>
        child instanceof THREE.Mesh && child.name === 'shield-gate',
    );

    expect(gates).toHaveLength(2);
    for (const gate of gates) {
      expect(gate.visible).toBe(false);
      expect(gate.scale.y).toBe(1);
    }

    const gateHeight = machineConfig.bonus.shield.gateHeight;
    machine.updateShield(1);
    for (const gate of gates) {
      expect(gate.visible).toBe(true);
      expect(gate.scale.y).toBeCloseTo(1);
      expect(gate.position.y).toBeCloseTo(gateHeight / 2);
    }

    machine.updateShield(0.5);
    for (const gate of gates) {
      expect(gate.scale.y).toBeCloseTo(0.5);
      expect(gate.position.y).toBeCloseTo(gateHeight / 4);
    }

    machine.updateShield(0);
    for (const gate of gates) expect(gate.visible).toBe(false);

    machine.dispose();
  });
});
