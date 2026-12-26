import assert from 'node:assert/strict';
import { BOARD, SlingPuckSimulation, computeSlingshotVector } from '../src/game/physics.js';
import { SlingAI } from '../src/game/ai.js';

console.log('Running Fast Sling Puck physics invariant tests...');

// 1. Gate clearance invariant from game-ship-pipeline: gateWidth >= puckDiameter * 2.2
assert.ok(
  BOARD.gateClearanceRatio >= 2.2,
  `Gate clearance ratio ${BOARD.gateClearanceRatio.toFixed(3)} must be >= 2.2`
);
console.log(`  PASS: Gate clearance = ${BOARD.gateWidth.toFixed(2)} / ${BOARD.puckDiameter.toFixed(2)} = ${BOARD.gateClearanceRatio.toFixed(2)}x`);

// 2. Starting board invariant: 5 pucks per side, 10 total, zero overlap
const sim = new SlingPuckSimulation();
assert.equal(sim.pucks.length, 10, 'Must have exactly 10 pucks');
const startCounts = sim.getSideCounts();
assert.equal(startCounts.p1, 5, 'P1 must start with 5 pucks');
assert.equal(startCounts.p2, 5, 'P2 must start with 5 pucks');
for (let i = 0; i < sim.pucks.length; i++) {
  for (let j = i + 1; j < sim.pucks.length; j++) {
    const a = sim.pucks[i];
    const b = sim.pucks[j];
    const d = Math.hypot(b.x - a.x, b.z - a.z);
    assert.ok(d >= BOARD.puckDiameter - 1e-4, `Initial overlap between puck ${a.id} and ${b.id}: ${d}`);
  }
}
console.log('  PASS: Starting formation has 5v5 pucks with zero overlap');

// 3. Elastic slingshot launch aims straight through center gate
const shot = computeSlingshotVector(1, 0, 7.1, 'elastic');
assert.ok(shot.active, 'Pulling behind P1 elastic band must activate shot');
assert.ok(shot.vz < -10, `P1 shot must fire toward -Z (got vz=${shot.vz})`);
assert.ok(Math.abs(shot.vx) < 0.01, `Centered pull must shoot straight (got vx=${shot.vx})`);
console.log('  PASS: Slingshot vector geometry aims cleanly forward');

// 4. High-speed tunneling check (max velocity fired straight at solid divider wall)
sim.startMatch(0);
const p = sim.pucks[0];
p.x = -3.0; // aimed straight into solid left divider wall
p.z = 2.0;
sim.applyDirectShot(1, p.id, 0, -BOARD.maxSpeed, 1.0);
for (let i = 0; i < 60; i++) {
  sim.step(BOARD.fixedDt);
  assert.ok(Number.isFinite(p.x) && Number.isFinite(p.z), 'Puck coordinates must stay finite');
  assert.ok(Math.abs(p.x) <= BOARD.halfWidth - BOARD.puckRadius + 0.02, `Puck escaped X rail: ${p.x}`);
  assert.ok(Math.abs(p.z) <= BOARD.halfLength - BOARD.puckRadius + 0.02, `Puck escaped Z rail: ${p.z}`);
}
assert.ok(p.z > BOARD.dividerHalfThick, `Puck tunneled through solid divider wall! z=${p.z}`);
console.log('  PASS: Zero tunneling through solid divider at max launch speed');

// 5. Straight center-gate pass check
sim.resetBoard('standard');
sim.startMatch(0);
const cp = sim.pucks[2]; // center puck at x=0
cp.x = 0;
cp.z = 3.2;
sim.applyDirectShot(1, cp.id, 0, -24, 0.9);
for (let i = 0; i < 40; i++) sim.step(BOARD.fixedDt);
assert.ok(cp.z < -BOARD.dividerHalfThick, `Center shot should pass cleanly through gate! z=${cp.z}`);
console.log('  PASS: Centered shot passes cleanly through narrow gate');

// 6. Simultaneous dual-AI full match simulation completes without NaNs or escape
sim.resetBoard('standard');
sim.startMatch(0);
const ai1 = new SlingAI(sim, 1, 'turbo');
const ai2 = new SlingAI(sim, 2, 'turbo');
let safetyTicks = 0;
while (sim.phase === 'playing' && safetyTicks < 60 * 120) {
  ai1.update(BOARD.fixedDt);
  ai2.update(BOARD.fixedDt);
  sim.step(BOARD.fixedDt);
  for (const puck of sim.pucks) {
    assert.ok(Number.isFinite(puck.x) && Number.isFinite(puck.z), 'No NaN puck positions');
    assert.ok(Math.abs(puck.x) <= BOARD.halfWidth - BOARD.puckRadius + 0.05, 'Within X walls');
    assert.ok(Math.abs(puck.z) <= BOARD.halfLength - BOARD.puckRadius + 0.05, 'Within Z walls');
  }
  safetyTicks++;
}
assert.ok(sim.phase === 'gameover', `Expected AI match to finish within 120s, phase=${sim.phase}`);
assert.ok(sim.winner === 1 || sim.winner === 2, 'Winner must be 1 or 2');
console.log(`  PASS: Full dual-AI match completed in ${(safetyTicks / 60).toFixed(1)}s (Winner: P${sim.winner}, gatePasses=${sim.stats.gatePasses}, collisions=${sim.stats.collisions})`);
console.log('All physics invariant tests PASSED!');
