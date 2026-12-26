/**
 * Pure deterministic fixed-timestep Fast Sling Puck physics simulation.
 * Zero DOM/Three.js dependencies so it runs identically in Node invariant tests,
 * browser main loop, and host-authoritative multiplayer.
 */

export const BOARD = {
  halfWidth: 4.8,
  halfLength: 8.0,
  dividerHalfThick: 0.28,
  puckRadius: 0.56,
  puckHeight: 0.24,
  gateHalfWidth: 1.32, // gateWidth = 2.64 >= 2.2 * (2 * 0.56 = 1.12) => 2.357x clearance!
  bandZ: 5.85,         // elastic anchor line (P1 = +bandZ, P2 = -bandZ)
  minPullDist: 0.35,   // minimum drag distance behind band to trigger launch
  maxPullDist: 2.35,   // cap elastic stretch distance
  maxLaunchSpeed: 31.0,
  minLaunchSpeed: 6.5,
  puckRestitution: 0.88,
  wallRestitution: 0.8,
  jambRestitution: 0.78,
  frictionLinear: 0.989, // per 1/60s step equivalent (applied exponentially)
  dragDamp: 4.6,         // extra viscous damping on very slow pucks
  maxSpeed: 34.0,
  sleepSpeed: 0.04,
  fixedDt: 1 / 60,
  substeps: 6,
  pucksPerSide: 5,
};

// Derived invariants
BOARD.puckDiameter = BOARD.puckRadius * 2;
BOARD.gateWidth = BOARD.gateHalfWidth * 2;
BOARD.gateClearanceRatio = BOARD.gateWidth / BOARD.puckDiameter;

function clamp(v, min, max) {
  return v < min ? min : v > max ? max : v;
}

/**
 * Computes elastic slingshot launch velocity given which side owns the band and
 * where the puck is currently pulled. Works intuitively like a real rubber band:
 * pull puck back & sideways to aim opposite through the gate or bank off rails.
 */
export function computeSlingshotVector(side, px, pz, mode = 'elastic', flickVx = 0, flickVz = 0) {
  const bandSign = side === 1 ? 1 : -1;
  if (mode === 'flick') {
    const mag = Math.hypot(flickVx, flickVz);
    if (mag < 1e-4) return { active: false, vx: 0, vz: 0, power: 0, pullDist: 0 };
    const clampedMag = clamp(mag, BOARD.minLaunchSpeed, BOARD.maxLaunchSpeed);
    const scale = clampedMag / mag;
    return {
      active: true,
      vx: flickVx * scale,
      vz: flickVz * scale,
      power: clampedMag / BOARD.maxLaunchSpeed,
      pullDist: (clampedMag / BOARD.maxLaunchSpeed) * BOARD.maxPullDist,
    };
  }

  const anchorZ = bandSign * BOARD.bandZ;
  const pullBackZ = (pz - anchorZ) * bandSign; // > 0 when pulled behind band toward own wall
  if (pullBackZ < 0.08) {
    return { active: false, vx: 0, vz: 0, power: 0, pullDist: 0 };
  }

  // Pull vector relative to elastic band midpoint (0, anchorZ)
  const rawDx = -px * 0.92;
  const rawDz = anchorZ - pz;
  const rawDist = Math.hypot(rawDx, rawDz);
  if (rawDist < BOARD.minPullDist) {
    return { active: false, vx: 0, vz: 0, power: 0, pullDist: rawDist };
  }

  const normDist = clamp(pullBackZ / 1.55, 0, 1);
  const power = clamp(Math.pow(normDist, 0.88), 0.14, 1.0);
  const speed = BOARD.minLaunchSpeed + power * (BOARD.maxLaunchSpeed - BOARD.minLaunchSpeed);

  // Direction points forward through the center zone scaled slightly by lateral offset
  const dirLen = Math.hypot(rawDx, rawDz) || 1;
  const nx = rawDx / dirLen;
  const nz = rawDz / dirLen;

  return {
    active: true,
    vx: nx * speed,
    vz: nz * speed,
    power,
    pullDist: Math.min(rawDist, BOARD.maxPullDist),
  };
}

/**
 * Predicts puck shot path (including up to 1 wall bounce and gate alignment test)
 * so the 3D aim line and AI opponent share the exact same geometry.
 */
export function predictShotPath(startX, startZ, vx, vz, maxSteps = 44, stepDt = 1 / 60) {
  const points = [{ x: startX, z: startZ }];
  let x = startX;
  let z = startZ;
  let cvx = vx;
  let cvz = vz;
  const minX = -BOARD.halfWidth + BOARD.puckRadius;
  const maxX = BOARD.halfWidth - BOARD.puckRadius;
  const minZ = -BOARD.halfLength + BOARD.puckRadius;
  const maxZ = BOARD.halfLength - BOARD.puckRadius;
  let hitsGate = false;
  let bounces = 0;

  for (let i = 0; i < maxSteps; i++) {
    const prevZ = z;
    x += cvx * stepDt;
    z += cvz * stepDt;
    const damp = Math.pow(BOARD.frictionLinear, stepDt * 60);
    cvx *= damp;
    cvz *= damp;

    if (x < minX) {
      x = minX;
      cvx = Math.abs(cvx) * BOARD.wallRestitution;
      bounces++;
    } else if (x > maxX) {
      x = maxX;
      cvx = -Math.abs(cvx) * BOARD.wallRestitution;
      bounces++;
    }

    if (z < minZ || z > maxZ) {
      break;
    }

    // Check divider plane crossing
    const divFront = prevZ >= 0 ? BOARD.dividerHalfThick : -BOARD.dividerHalfThick;
    if ((prevZ > divFront && z <= divFront) || (prevZ < divFront && z >= divFront)) {
      if (Math.abs(x) <= BOARD.gateHalfWidth - BOARD.puckRadius * 0.85) {
        hitsGate = true;
      } else {
        // Hits divider wall
        points.push({ x, z: prevZ > 0 ? divFront + BOARD.puckRadius : divFront - BOARD.puckRadius });
        break;
      }
    }

    points.push({ x, z });
    if (bounces >= 2 || Math.hypot(cvx, cvz) < 2.2) break;
  }

  return { points, hitsGate, bounces };
}

export class SlingPuckSimulation {
  constructor(onEvent = () => {}) {
    this.onEvent = onEvent;
    this.pucks = [];
    this.winner = null; // 1 | 2 | null
    this.phase = 'menu'; // 'menu' | 'countdown' | 'playing' | 'paused' | 'gameover'
    this.countdownTimer = 0;
    this.lastCountdownInt = 4;
    this.matchTimeSec = 0;
    this.tickCount = 0;

    // Visual elastic band spring states for P1 (bottom, +Z) and P2 (top, -Z)
    this.bands = {
      1: {
        grabbedPuckId: null,
        pullX: 0,
        pullZ: BOARD.bandZ,
        twangAmp: 0,
        twangPhase: 0,
        twangX: 0,
        tension: 0,
      },
      2: {
        grabbedPuckId: null,
        pullX: 0,
        pullZ: -BOARD.bandZ,
        twangAmp: 0,
        twangPhase: 0,
        twangX: 0,
        tension: 0,
      },
    };

    // Active pointer grabs keyed by unique grab token (e.g. pointerId or 'ai')
    this.grabs = new Map();

    // Stats for HUD & QA telemetry
    this.stats = {
      shotsP1: 0,
      shotsP2: 0,
      gatePasses: 0,
      collisions: 0,
      lastSubsteps: BOARD.substeps,
      maxObservedSpeed: 0,
    };

    this.resetBoard('standard');
  }

  resetBoard(scenario = 'standard') {
    this.pucks = [];
    this.grabs.clear();
    this.winner = null;
    this.matchTimeSec = 0;
    this.tickCount = 0;
    this.stats.shotsP1 = 0;
    this.stats.shotsP2 = 0;
    this.stats.gatePasses = 0;
    this.stats.collisions = 0;
    this.stats.maxObservedSpeed = 0;

    for (const s of [1, 2]) {
      this.bands[s].grabbedPuckId = null;
      this.bands[s].pullX = 0;
      this.bands[s].pullZ = (s === 1 ? 1 : -1) * BOARD.bandZ;
      this.bands[s].twangAmp = 0;
      this.bands[s].twangPhase = 0;
      this.bands[s].twangX = 0;
      this.bands[s].tension = 0;
    }

    const addPuck = (id, owner, x, z, vx = 0, vz = 0) => {
      this.pucks.push({
        id,
        owner, // original color/team: 1 = P1 light cream, 2 = P2 dark walnut
        side: z >= 0 ? 1 : 2, // current board half
        x,
        z,
        vx,
        vz,
        angle: (id * 1.1) % (Math.PI * 2),
        omega: 0,
        grabbedBy: null,
        lastSlingAt: -10,
        hitFlash: 0,
      });
    };

    if (scenario === 'match_point') {
      // 1 puck left on P1 side, 1 on P2 side — instant nail-biter!
      addPuck(0, 1, -0.3, 6.4);
      addPuck(1, 2, 0.35, -6.4);
      // Rest tucked neatly on sides so total stays 10
      addPuck(2, 1, -3.2, -2.5);
      addPuck(3, 1, 3.2, -2.5);
      addPuck(4, 1, -2.1, -4.1);
      addPuck(5, 1, 2.1, -4.1);
      addPuck(6, 2, -3.2, 2.5);
      addPuck(7, 2, 3.2, 2.5);
      addPuck(8, 2, -2.1, 4.1);
      addPuck(9, 2, 2.1, 4.1);
      this.pucks.forEach((p) => {
        p.side = p.z >= 0 ? 1 : 2;
      });
      // Actually place 9 of team 1? No, keep fair 1 vs 9? Wait for instant match point let's make P1 have 1 and P2 have 1?
      // A real game always has 10 pucks total — if P1 has 1 on their side, P2 MUST have 9 on their side!
      this.pucks = [];
      addPuck(0, 1, 0, 6.6);
      const positions = [
        [-3.2, -1.9], [-1.9, -1.9], [1.9, -1.9], [3.2, -1.9],
        [-3.2, -3.4], [-1.1, -3.2], [1.1, -3.2], [3.2, -3.4],
        [0.0, -4.6],
      ];
      positions.forEach(([x, z], i) => {
        addPuck(i + 1, i < 4 ? 1 : 2, x, z);
      });
      return;
    }

    if (scenario === 'gate_jam') {
      // Stress-test gate clearance & cluster collisions right around the gate
      addPuck(0, 1, -0.78, 1.35);
      addPuck(1, 1, 0.78, 1.35);
      addPuck(2, 1, 0.0, 2.75);
      addPuck(3, 1, -1.8, 5.2);
      addPuck(4, 1, 1.8, 5.2);
      addPuck(5, 2, -0.72, -1.35);
      addPuck(6, 2, 0.72, -1.35);
      addPuck(7, 2, 0.0, -2.75);
      addPuck(8, 2, -1.8, -5.2);
      addPuck(9, 2, 1.8, -5.2);
      return;
    }

    if (scenario === 'chaos_rally') {
      for (let i = 0; i < 5; i++) {
        addPuck(i, 1, (i - 2) * 1.45, 3.6, (i - 2) * 3.1, -11.5 - (i % 2) * 3);
        addPuck(i + 5, 2, (i - 2) * 1.45, -3.6, (2 - i) * 3.1, 11.5 + (i % 2) * 3);
      }
      return;
    }

    // Authentic moopok Fast Sling Puck starting formation:
    // 5 pucks lined cleanly across each half with generous spacing
    const xs = [-3.0, -1.5, 0.0, 1.5, 3.0];
    xs.forEach((x, idx) => {
      const zOff = idx % 2 === 0 ? 4.35 : 3.55;
      addPuck(idx, 1, x, zOff);
      addPuck(idx + 5, 2, x, -zOff);
    });
  }

  startMatch(countdownSec = 2.4) {
    this.winner = null;
    this.matchTimeSec = 0;
    this.countdownTimer = countdownSec;
    this.lastCountdownInt = Math.ceil(countdownSec);
    this.phase = countdownSec > 0 ? 'countdown' : 'playing';
    this.onEvent({ type: 'phase', phase: this.phase });
  }

  setPaused(paused) {
    if (paused && this.phase === 'playing') {
      this.phase = 'paused';
      this.grabs.clear();
      this.pucks.forEach((p) => { p.grabbedBy = null; });
      this.bands[1].grabbedPuckId = null;
      this.bands[2].grabbedPuckId = null;
      this.onEvent({ type: 'phase', phase: 'paused' });
    } else if (!paused && this.phase === 'paused') {
      this.phase = 'playing';
      this.onEvent({ type: 'phase', phase: 'playing' });
    }
  }

  getPuckById(id) {
    return this.pucks.find((p) => p.id === id) || null;
  }

  getSideCounts() {
    let p1 = 0;
    let p2 = 0;
    for (const p of this.pucks) {
      if (p.z >= 0) p1++;
      else p2++;
    }
    return { p1, p2 };
  }

  /**
   * Finds nearest grabbable puck on a player's half within touch radius.
   */
  findNearestPuckForSide(side, x, z, maxRadius = 1.25) {
    let best = null;
    let bestD = maxRadius;
    for (const p of this.pucks) {
      if (p.grabbedBy !== null) continue;
      const pSide = p.z >= 0 ? 1 : 2;
      if (pSide !== side) continue;
      const d = Math.hypot(p.x - x, p.z - z);
      if (d < bestD) {
        bestD = d;
        best = p;
      }
    }
    return best;
  }

  beginGrab(token, side, puckId, x, z) {
    if (this.phase !== 'playing') return false;
    const puck = this.getPuckById(puckId);
    if (!puck || puck.grabbedBy !== null) return false;
    const puckSide = puck.z >= 0 ? 1 : 2;
    if (puckSide !== side) return false;

    puck.grabbedBy = token;
    puck.vx = 0;
    puck.vz = 0;
    const now = this.tickCount * BOARD.fixedDt;

    this.grabs.set(token, {
      token,
      side,
      puckId,
      startX: puck.x,
      startZ: puck.z,
      targetX: puck.x,
      targetZ: puck.z,
      prevX: x,
      prevZ: z,
      prevTime: now,
      velHistory: [],
      elasticActive: false,
      shotPreview: null,
    });
    return true;
  }

  updateGrab(token, x, z) {
    const g = this.grabs.get(token);
    if (!g) return false;
    const puck = this.getPuckById(g.puckId);
    if (!puck) {
      this.grabs.delete(token);
      return false;
    }

    const r = BOARD.puckRadius;
    const minX = -BOARD.halfWidth + r;
    const maxX = BOARD.halfWidth - r;
    const minZ = g.side === 1 ? BOARD.dividerHalfThick + r : -BOARD.halfLength + r;
    const maxZ = g.side === 1 ? BOARD.halfLength - r : -(BOARD.dividerHalfThick + r);

    const cx = clamp(x, minX, maxX);
    const cz = clamp(z, minZ, maxZ);

    const now = this.tickCount * BOARD.fixedDt;
    const dt = Math.max(0.008, now - g.prevTime);
    g.velHistory.push({
      vx: (cx - g.prevX) / dt,
      vz: (cz - g.prevZ) / dt,
      t: now,
    });
    if (g.velHistory.length > 6) g.velHistory.shift();
    g.prevX = cx;
    g.prevZ = cz;
    g.prevTime = now;

    // Gentle move toward pointer keeping grabbed puck constrained to own side
    g.targetX = cx;
    g.targetZ = cz;

    // Check elastic band engagement
    const shot = computeSlingshotVector(g.side, cx, cz, 'elastic');
    const band = this.bands[g.side];
    if (shot.active) {
      g.elasticActive = true;
      g.shotPreview = {
        ...shot,
        path: predictShotPath(cx, cz, shot.vx, shot.vz, 44, BOARD.fixedDt),
      };
      band.grabbedPuckId = puck.id;
      band.pullX = cx;
      band.pullZ = cz;
      const prevTension = band.tension;
      band.tension = shot.power;
      if (Math.abs(shot.power - prevTension) > 0.06) {
        this.onEvent({ type: 'stretch', side: g.side, tension: shot.power });
      }
    } else {
      g.elasticActive = false;
      g.shotPreview = null;
      if (band.grabbedPuckId === puck.id) {
        band.grabbedPuckId = null;
        band.tension = 0;
        band.pullX = 0;
        band.pullZ = (g.side === 1 ? 1 : -1) * BOARD.bandZ;
      }
    }
    return true;
  }

  releaseGrab(token) {
    const g = this.grabs.get(token);
    if (!g) return { released: false };
    this.grabs.delete(token);

    const puck = this.getPuckById(g.puckId);
    const band = this.bands[g.side];
    if (band.grabbedPuckId === g.puckId) {
      band.grabbedPuckId = null;
    }

    if (!puck) return { released: false };
    puck.grabbedBy = null;

    // 1) Primary gesture: Elastic band pull-back release
    const elastic = computeSlingshotVector(g.side, puck.x, puck.z, 'elastic');
    if (elastic.active) {
      return this.launchPuck(puck, g.side, elastic.vx, elastic.vz, elastic.power, 'elastic');
    }

    // 2) Secondary gesture: Quick forward flick/swipe assist
    const now = this.tickCount * BOARD.fixedDt;
    const recent = g.velHistory.filter((s) => now - s.t <= 0.14);
    if (recent.length > 0) {
      let avx = 0;
      let avz = 0;
      for (const s of recent) {
        avx += s.vx;
        avz += s.vz;
      }
      avx /= recent.length;
      avz /= recent.length;
      const forwardSign = g.side === 1 ? -1 : 1;
      const forwardSpeed = avz * forwardSign;
      const totalSpeed = Math.hypot(avx, avz);

      if (forwardSpeed > 4.2 && totalSpeed > 5.0) {
        const flickScale = clamp(totalSpeed * 1.45, 7.5, 25.0) / totalSpeed;
        return this.launchPuck(
          puck,
          g.side,
          avx * flickScale,
          avz * flickScale,
          clamp(totalSpeed / 18, 0.25, 0.85),
          'flick'
        );
      } else {
        // Gentle reposition drop velocity
        puck.vx = clamp(avx * 0.35, -10, 10);
        puck.vz = clamp(avz * 0.35, -10, 10);
      }
    }

    band.tension = 0;
    return { released: true, launched: false };
  }

  launchPuck(puck, side, vx, vz, power, kind = 'elastic') {
    const speed = Math.hypot(vx, vz);
    const maxS = BOARD.maxSpeed;
    if (speed > maxS) {
      const s = maxS / speed;
      vx *= s;
      vz *= s;
    }
    puck.vx = vx;
    puck.vz = vz;
    puck.lastSlingAt = this.tickCount * BOARD.fixedDt;
    puck.omega = (Math.random() - 0.5) * 6 * power;

    if (side === 1) this.stats.shotsP1++;
    else this.stats.shotsP2++;

    const band = this.bands[side];
    if (kind === 'elastic') {
      band.twangAmp = 0.45 + power * 0.72;
      band.twangPhase = 0;
      band.twangX = clamp(puck.x, -BOARD.halfWidth * 0.75, BOARD.halfWidth * 0.75);
    }
    band.tension = 0;
    band.pullX = 0;
    band.pullZ = (side === 1 ? 1 : -1) * BOARD.bandZ;

    this.onEvent({
      type: 'sling',
      side,
      puckId: puck.id,
      x: puck.x,
      z: puck.z,
      power,
      kind,
    });

    return { released: true, launched: true, power, kind };
  }

  /**
   * Direct shot command (used by network remote clients or AI).
   */
  applyDirectShot(side, puckId, vx, vz, power = 0.8) {
    if (this.phase !== 'playing') return false;
    const puck = this.getPuckById(puckId);
    if (!puck || puck.grabbedBy !== null) return false;
    const pSide = puck.z >= 0 ? 1 : 2;
    if (pSide !== side) return false;
    this.launchPuck(puck, side, vx, vz, clamp(power, 0.2, 1.0), 'elastic');
    return true;
  }

  step(dt = BOARD.fixedDt) {
    this.tickCount++;

    // Always animate elastic band twang decay
    for (const s of [1, 2]) {
      const band = this.bands[s];
      if (band.twangAmp > 0.005) {
        band.twangPhase += dt * 42;
        band.twangAmp *= Math.pow(0.06, dt);
      } else {
        band.twangAmp = 0;
      }
    }

    if (this.phase === 'countdown') {
      this.countdownTimer -= dt;
      const ceilVal = Math.max(0, Math.ceil(this.countdownTimer));
      if (ceilVal < this.lastCountdownInt) {
        this.lastCountdownInt = ceilVal;
        this.onEvent({ type: 'countdown', value: ceilVal });
      }
      if (this.countdownTimer <= 0) {
        this.phase = 'playing';
        this.onEvent({ type: 'countdown', value: 0 });
        this.onEvent({ type: 'phase', phase: 'playing' });
      }
      return;
    }

    if (this.phase !== 'playing') {
      // Gently decay flashes/idle motion outside active play
      for (const p of this.pucks) {
        if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt * 4);
      }
      return;
    }

    this.matchTimeSec += dt;

    // Move grabbed pucks smoothly toward their pointer target before substepping
    for (const g of this.grabs.values()) {
      const puck = this.getPuckById(g.puckId);
      if (!puck) continue;
      const follow = 0.58;
      puck.x += (g.targetX - puck.x) * follow;
      puck.z += (g.targetZ - puck.z) * follow;
      puck.vx = 0;
      puck.vz = 0;
    }

    const subDt = dt / BOARD.substeps;
    const dampSub = Math.pow(BOARD.frictionLinear, (subDt * 60));

    for (let stepIdx = 0; stepIdx < BOARD.substeps; stepIdx++) {
      this._substep(subDt, dampSub);
    }

    // Track side crossings, hit flashes, and win condition
    for (const p of this.pucks) {
      if (p.hitFlash > 0) p.hitFlash = Math.max(0, p.hitFlash - dt * 5);
      const speed = Math.hypot(p.vx, p.vz);
      if (speed > this.stats.maxObservedSpeed) this.stats.maxObservedSpeed = speed;

      const newSide = p.z >= 0 ? 1 : 2;
      if (newSide !== p.side) {
        const crossedIntoP2 = p.side === 1 && newSide === 2;
        p.side = newSide;
        this.stats.gatePasses++;
        // If puck was grabbed when pushed across (safety guard), release grab
        if (p.grabbedBy !== null) {
          this.grabs.delete(p.grabbedBy);
          p.grabbedBy = null;
        }
        this.onEvent({
          type: 'gate_cross',
          puckId: p.id,
          toSide: newSide,
          byP1: crossedIntoP2,
          x: p.x,
          z: p.z,
          speed,
        });
      }
    }

    // Victory check: first player to have 0 pucks on their side wins!
    const counts = this.getSideCounts();
    if (counts.p1 === 0 || counts.p2 === 0) {
      this.winner = counts.p1 === 0 ? 1 : 2;
      this.phase = 'gameover';
      this.grabs.clear();
      this.pucks.forEach((p) => { p.grabbedBy = null; });
      this.bands[1].grabbedPuckId = null;
      this.bands[2].grabbedPuckId = null;
      this.onEvent({
        type: 'gameover',
        winner: this.winner,
        durationSec: this.matchTimeSec,
        counts,
      });
    }
  }

  _substep(dt, dampSub) {
    const r = BOARD.puckRadius;
    const minX = -BOARD.halfWidth + r;
    const maxX = BOARD.halfWidth - r;
    const minZ = -BOARD.halfLength + r;
    const maxZ = BOARD.halfLength - r;
    const divT = BOARD.dividerHalfThick;
    const gateW = BOARD.gateHalfWidth;

    // 1. Integrate free pucks
    for (const p of this.pucks) {
      if (p.grabbedBy !== null) continue;
      p.x += p.vx * dt;
      p.z += p.vz * dt;
      p.angle += p.omega * dt;

      // Apply deck friction + subtle low-speed settle damping
      p.vx *= dampSub;
      p.vz *= dampSub;
      p.omega *= dampSub;

      const sp = Math.hypot(p.vx, p.vz);
      if (sp > BOARD.maxSpeed) {
        const s = BOARD.maxSpeed / sp;
        p.vx *= s;
        p.vz *= s;
      } else if (sp < 2.2 && sp > 0) {
        const extra = Math.max(0, 1 - BOARD.dragDamp * dt * 0.25);
        p.vx *= extra;
        p.vz *= extra;
      }
      if (sp < BOARD.sleepSpeed) {
        p.vx = 0;
        p.vz = 0;
      }

      // 2. Outer board rails
      if (p.x < minX) {
        p.x = minX;
        const impact = Math.abs(p.vx);
        p.vx = Math.abs(p.vx) * BOARD.wallRestitution;
        p.omega -= p.vz * 0.14;
        if (impact > 2.2) this._emitWallHit(p, impact);
      } else if (p.x > maxX) {
        p.x = maxX;
        const impact = Math.abs(p.vx);
        p.vx = -Math.abs(p.vx) * BOARD.wallRestitution;
        p.omega += p.vz * 0.14;
        if (impact > 2.2) this._emitWallHit(p, impact);
      }

      if (p.z < minZ) {
        p.z = minZ;
        const impact = Math.abs(p.vz);
        p.vz = Math.abs(p.vz) * BOARD.wallRestitution;
        if (impact > 2.2) this._emitWallHit(p, impact);
      } else if (p.z > maxZ) {
        p.z = maxZ;
        const impact = Math.abs(p.vz);
        p.vz = -Math.abs(p.vz) * BOARD.wallRestitution;
        if (impact > 2.2) this._emitWallHit(p, impact);
      }

      // 3. Center divider walls (left segment [-halfWidth, -gateW], right segment [gateW, halfWidth])
      // Exact closest-point-on-AABB resolution prevents corner sticking and tunneling!
      this._resolveAABB(p, -BOARD.halfWidth - 0.5, -gateW, -divT, divT);
      this._resolveAABB(p, gateW, BOARD.halfWidth + 0.5, -divT, divT);
    }

    // 4. Puck-puck elastic collisions (2 relaxation iterations prevent overlap jitter in jams)
    const minDist = r * 2;
    const minDistSq = minDist * minDist;
    const n = this.pucks.length;
    for (let iter = 0; iter < 2; iter++) {
      for (let i = 0; i < n; i++) {
        const a = this.pucks[i];
        for (let j = i + 1; j < n; j++) {
          const b = this.pucks[j];
          const dx = b.x - a.x;
          const dz = b.z - a.z;
          const dSq = dx * dx + dz * dz;
          if (dSq >= minDistSq) continue;

          const d = Math.sqrt(dSq) || 0.0001;
          const nx = dx / d;
          const nz = dz / d;
          const overlap = minDist - d;

          const aStatic = a.grabbedBy !== null;
          const bStatic = b.grabbedBy !== null;

          if (aStatic && bStatic) continue;
          if (aStatic) {
            b.x += nx * overlap;
            b.z += nz * overlap;
          } else if (bStatic) {
            a.x -= nx * overlap;
            a.z -= nz * overlap;
          } else {
            const half = overlap * 0.5;
            a.x -= nx * half;
            a.z -= nz * half;
            b.x += nx * half;
            b.z += nz * half;
          }

          if (iter === 0) {
            const rvx = b.vx - a.vx;
            const rvz = b.vz - a.vz;
            const relNormal = rvx * nx + rvz * nz;
            if (relNormal < 0) {
              const jImp = -(1 + BOARD.puckRestitution) * relNormal * (aStatic || bStatic ? 1 : 0.5);
              if (!aStatic) {
                a.vx -= jImp * nx;
                a.vz -= jImp * nz;
              }
              if (!bStatic) {
                b.vx += jImp * nx;
                b.vz += jImp * nz;
              }
              const impact = Math.abs(relNormal);
              if (impact > 1.8) {
                a.hitFlash = Math.min(1, impact / 18);
                b.hitFlash = Math.min(1, impact / 18);
                this.stats.collisions++;
                this.onEvent({
                  type: 'puck_hit',
                  x: (a.x + b.x) * 0.5,
                  z: (a.z + b.z) * 0.5,
                  intensity: clamp(impact / 20, 0.12, 1.0),
                });
              }
            }
          }
        }
      }
    }

    // 5. Final boundary clamp pass so puck-puck depenetration can never squeeze a puck outside rails or into divider
    for (const p of this.pucks) {
      if (p.x < minX) p.x = minX;
      else if (p.x > maxX) p.x = maxX;
      if (p.z < minZ) p.z = minZ;
      else if (p.z > maxZ) p.z = maxZ;
      this._resolveAABB(p, -BOARD.halfWidth - 0.5, -gateW, -divT, divT);
      this._resolveAABB(p, gateW, BOARD.halfWidth + 0.5, -divT, divT);
    }
  }

  _resolveAABB(p, left, right, top, bottom) {
    const cx = clamp(p.x, left, right);
    const cz = clamp(p.z, top, bottom);
    let dx = p.x - cx;
    let dz = p.z - cz;
    const dSq = dx * dx + dz * dz;
    const r = BOARD.puckRadius;

    if (dSq >= r * r) return;

    let nx = 0;
    let nz = 0;
    let pen = 0;

    if (dSq > 1e-8) {
      const d = Math.sqrt(dSq);
      nx = dx / d;
      nz = dz / d;
      pen = r - d;
    } else {
      // Center fell inside box (rare extreme safeguard) — push to nearest face
      const dl = Math.abs(p.x - left);
      const dr = Math.abs(right - p.x);
      const dt = Math.abs(p.z - top);
      const db = Math.abs(bottom - p.z);
      const m = Math.min(dl, dr, dt, db);
      if (m === dt) { nz = -1; pen = dt + r; }
      else if (m === db) { nz = 1; pen = db + r; }
      else if (m === dl) { nx = -1; pen = dl + r; }
      else { nx = 1; pen = dr + r; }
    }

    p.x += nx * pen;
    p.z += nz * pen;

    const vn = p.vx * nx + p.vz * nz;
    if (vn < 0) {
      const isCorner = Math.abs(nx) > 0.25 && Math.abs(nz) > 0.25;
      const e = isCorner ? BOARD.jambRestitution : BOARD.wallRestitution;
      const imp = -(1 + e) * vn;
      p.vx += imp * nx;
      p.vz += imp * nz;
      const impact = Math.abs(vn);
      if (impact > 2.2) {
        p.hitFlash = Math.min(1, impact / 18);
        this.stats.collisions++;
        this.onEvent({
          type: 'wall_hit',
          x: cx,
          z: cz,
          intensity: clamp(impact / 20, 0.1, 1.0),
        });
      }
    }
  }

  _emitWallHit(p, impact) {
    p.hitFlash = Math.min(1, impact / 18);
    this.stats.collisions++;
    this.onEvent({
      type: 'wall_hit',
      x: p.x,
      z: p.z,
      intensity: clamp(impact / 20, 0.1, 1.0),
    });
  }

  /**
   * Compact network snapshot (~25 Hz) for WebRTC / Firebase multiplayer.
   */
  exportSnapshot() {
    return {
      t: this.tickCount,
      ph: this.phase,
      cd: Number(this.countdownTimer.toFixed(2)),
      mt: Number(this.matchTimeSec.toFixed(2)),
      w: this.winner,
      p: this.pucks.map((p) => [
        p.id,
        Number(p.x.toFixed(3)),
        Number(p.z.toFixed(3)),
        Number(p.vx.toFixed(2)),
        Number(p.vz.toFixed(2)),
        Number(p.angle.toFixed(2)),
      ]),
      b: [
        [
          this.bands[1].grabbedPuckId,
          Number(this.bands[1].pullX.toFixed(2)),
          Number(this.bands[1].pullZ.toFixed(2)),
          Number(this.bands[1].tension.toFixed(2)),
          Number(this.bands[1].twangAmp.toFixed(2)),
          Number(this.bands[1].twangPhase.toFixed(2)),
          Number(this.bands[1].twangX.toFixed(2)),
        ],
        [
          this.bands[2].grabbedPuckId,
          Number(this.bands[2].pullX.toFixed(2)),
          Number(this.bands[2].pullZ.toFixed(2)),
          Number(this.bands[2].tension.toFixed(2)),
          Number(this.bands[2].twangAmp.toFixed(2)),
          Number(this.bands[2].twangPhase.toFixed(2)),
          Number(this.bands[2].twangX.toFixed(2)),
        ],
      ],
    };
  }

  /**
   * Applies authoritative host snapshot smoothly on guest client and emits
   * local transition events (countdown, gate_cross, sling, phase, gameover)
   * so the guest gets matching SFX, flashes, particles, and modals.
   */
  applySnapshot(snap, lerpFactor = 0.55) {
    if (!snap || !Array.isArray(snap.p)) return;
    const prevPhase = this.phase;
    const prevCountdownCeil = Math.ceil(this.countdownTimer);
    const prevWinner = this.winner;

    this.tickCount = snap.t;
    this.phase = snap.ph;
    this.countdownTimer = snap.cd;
    this.matchTimeSec = snap.mt;
    this.winner = snap.w;

    const newCountdownCeil = Math.max(0, Math.ceil(this.countdownTimer));
    if (this.phase === 'countdown' && newCountdownCeil !== prevCountdownCeil && newCountdownCeil > 0) {
      this.lastCountdownInt = newCountdownCeil;
      this.onEvent({ type: 'countdown', value: newCountdownCeil });
    } else if (prevPhase === 'countdown' && this.phase === 'playing') {
      this.lastCountdownInt = 0;
      this.onEvent({ type: 'countdown', value: 0 });
    }

    for (const arr of snap.p) {
      const [id, x, z, vx, vz, angle] = arr;
      const p = this.getPuckById(id);
      if (!p) continue;
      const prevSide = p.side;
      const dist = Math.hypot(x - p.x, z - p.z);
      const alpha = dist > 1.8 ? 1.0 : lerpFactor;
      p.x += (x - p.x) * alpha;
      p.z += (z - p.z) * alpha;
      p.vx = vx;
      p.vz = vz;
      p.angle = angle;
      const newSide = p.z >= 0 ? 1 : 2;
      p.side = newSide;

      if (this.phase === 'playing' && prevSide !== newSide && dist < 3.5) {
        const speed = Math.hypot(vx, vz);
        this.stats.gatePasses++;
        this.onEvent({
          type: 'gate_cross',
          puckId: p.id,
          toSide: newSide,
          byP1: prevSide === 1 && newSide === 2,
          x: p.x,
          z: p.z,
          speed,
        });
      }
    }

    if (Array.isArray(snap.b) && snap.b.length === 2) {
      [1, 2].forEach((side, idx) => {
        const [gp, px, pz, ten, ta, tp, tx] = snap.b[idx];
        const band = this.bands[side];
        const prevTwang = band.twangAmp;
        band.grabbedPuckId = gp;
        band.pullX = px;
        band.pullZ = pz;
        band.tension = ten;
        if (ta > band.twangAmp) {
          band.twangAmp = ta;
          band.twangPhase = tp;
          band.twangX = tx;
          if (this.phase === 'playing' && ta - prevTwang > 0.28) {
            this.onEvent({
              type: 'sling',
              side,
              puckId: gp,
              x: tx,
              z: (side === 1 ? 1 : -1) * BOARD.bandZ,
              power: clamp((ta - 0.45) / 0.72, 0.2, 1.0),
              kind: 'elastic',
            });
          }
        }
      });
    }

    if (this.phase !== prevPhase) {
      if (this.phase === 'gameover' && (this.winner === 1 || this.winner === 2) && prevWinner !== this.winner) {
        this.grabs.clear();
        this.pucks.forEach((p) => { p.grabbedBy = null; });
        this.onEvent({
          type: 'gameover',
          winner: this.winner,
          durationSec: this.matchTimeSec,
          counts: this.getSideCounts(),
        });
      } else {
        this.onEvent({ type: 'phase', phase: this.phase });
      }
    }
  }
}
