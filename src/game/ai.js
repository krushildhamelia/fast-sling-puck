import { BOARD } from './physics.js';

/**
 * Engaging human-like AI controller for Solo mode and Admin Bot-vs-Bot demo.
 * Physically grabs a puck, pulls it back behind the elastic cord, aims toward
 * the gate (with realistic jitter per difficulty), and releases!
 */
export const AI_DIFFICULTIES = {
  chill: {
    id: 'chill',
    label: 'Chill',
    thinkInterval: 1.05,
    pullDuration: 0.42,
    aimJitter: 0.56,
    powerRange: [0.58, 0.84],
  },
  rival: {
    id: 'rival',
    label: 'Rival',
    thinkInterval: 0.62,
    pullDuration: 0.30,
    aimJitter: 0.28,
    powerRange: [0.72, 0.96],
  },
  turbo: {
    id: 'turbo',
    label: 'Turbo',
    thinkInterval: 0.34,
    pullDuration: 0.21,
    aimJitter: 0.12,
    powerRange: [0.85, 1.0],
  },
};

export class SlingAI {
  constructor(sim, side = 2, difficulty = 'rival') {
    this.sim = sim;
    this.side = side;
    this.token = `ai_${side}`;
    this.setDifficulty(difficulty);
    this.state = 'idle'; // 'idle' | 'pulling'
    this.timer = 0.55;
    this.activePuckId = null;
    this.startPullX = 0;
    this.startPullZ = 0;
    this.targetPullX = 0;
    this.targetPullZ = 0;
    this.targetShot = null;
  }

  setDifficulty(difficulty) {
    this.diff = AI_DIFFICULTIES[difficulty] || AI_DIFFICULTIES.rival;
  }

  reset() {
    this.state = 'idle';
    this.timer = 0.45 + Math.random() * 0.4;
    this.activePuckId = null;
    this.targetShot = null;
    this.sim.releaseGrab(this.token);
  }

  update(dt) {
    if (this.sim.phase !== 'playing') {
      if (this.state === 'pulling') {
        this.sim.releaseGrab(this.token);
        this.state = 'idle';
      }
      return;
    }

    if (this.state === 'idle') {
      this.timer -= dt;
      if (this.timer > 0) return;

      const candidates = this.sim.pucks.filter(
        (p) => (p.z >= 0 ? 1 : 2) === this.side && p.grabbedBy === null
      );
      if (candidates.length === 0) {
        this.timer = 0.2;
        return;
      }

      // Prefer pucks closest to the center gate line or slowest pucks
      candidates.sort((a, b) => {
        const sa = Math.hypot(a.x, a.z) + Math.hypot(a.vx, a.vz) * 0.25;
        const sb = Math.hypot(b.x, b.z) + Math.hypot(b.vx, b.vz) * 0.25;
        return sa - sb;
      });
      const chosen = candidates[Math.random() < 0.72 ? 0 : Math.floor(Math.random() * candidates.length)];

      const sign = this.side === 1 ? 1 : -1;
      const aimX = (Math.random() - 0.5) * this.diff.aimJitter * 1.9;
      const targetX = aimX; // gate x
      const targetZ = -sign * 0.5;

      // Compute clean pull-back position behind elastic band
      const dx = targetX - chosen.x;
      const dz = targetZ - chosen.z;
      const len = Math.hypot(dx, dz) || 1;
      const nx = dx / len;
      const nz = dz / len;

      const pullDepth = 1.05 + Math.random() * 0.72;
      const pullZ = sign * (BOARD.bandZ + pullDepth);
      // Offset puck horizontally so the band vector shoots right through targetX!
      const pullX = clamp(
        -aimX * 0.85 - (Math.random() - 0.5) * this.diff.aimJitter * 0.55,
        -BOARD.halfWidth + BOARD.puckRadius * 1.25,
        BOARD.halfWidth - BOARD.puckRadius * 1.25
      );

      if (!this.sim.beginGrab(this.token, this.side, chosen.id, chosen.x, chosen.z)) {
        this.timer = 0.15;
        return;
      }

      const [minPow, maxPow] = this.diff.powerRange;
      const power = minPow + Math.random() * (maxPow - minPow);
      const speed = BOARD.minLaunchSpeed + power * (BOARD.maxLaunchSpeed - BOARD.minLaunchSpeed);

      this.activePuckId = chosen.id;
      this.startPullX = chosen.x;
      this.startPullZ = chosen.z;
      this.targetPullX = pullX;
      this.targetPullZ = pullZ;
      this.targetShot = { vx: nx * speed, vz: nz * speed, power };
      this.timer = this.diff.pullDuration;
      this.state = 'pulling';
      return;
    }

    if (this.state === 'pulling') {
      this.timer -= dt;
      const t = clamp(1 - this.timer / this.diff.pullDuration, 0, 1);
      const ease = 1 - Math.pow(1 - t, 3);
      const cx = this.startPullX + (this.targetPullX - this.startPullX) * ease;
      const cz = this.startPullZ + (this.targetPullZ - this.startPullZ) * ease;
      this.sim.updateGrab(this.token, cx, cz);

      if (this.timer <= 0) {
        const res = this.sim.releaseGrab(this.token);
        if (!res.launched && this.activePuckId !== null && this.targetShot) {
          this.sim.applyDirectShot(
            this.side,
            this.activePuckId,
            this.targetShot.vx,
            this.targetShot.vz,
            this.targetShot.power
          );
        }
        this.state = 'idle';
        this.activePuckId = null;
        this.targetShot = null;
        this.timer = this.diff.thinkInterval * (0.72 + Math.random() * 0.56);
      }
    }
  }
}

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}
