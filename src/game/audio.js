/**
 * Zero-asset procedural Web Audio SFX engine unlocked on first user gesture.
 * Synthesizes authentic wooden puck clacks, wall thuds, elastic stretch creaks,
 * slingshot snap twangs, center-gate chimes, emote pops, and victory fanfares.
 */
export class SoundEngine {
  constructor(store) {
    this.store = store;
    this.ctx = null;
    this._lastStretchAt = 0;
  }

  unlock() {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') this.ctx.resume().catch(() => {});
      return;
    }
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    try {
      this.ctx = new AudioCtx();
    } catch {
      this.ctx = null;
    }
  }

  get muted() {
    return Boolean(this.store?.state?.soundMuted);
  }

  _ready() {
    return this.ctx && this.ctx.state === 'running' && !this.muted;
  }

  playWoodHit(intensity = 0.5, pitchShift = 1.0) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const vol = Math.min(0.45, Math.max(0.03, intensity * 0.35));

    // Short resonant wood knock
    const osc = this.ctx.createOscillator();
    const osc2 = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'triangle';
    osc2.type = 'sine';
    const base = (310 + Math.random() * 65) * pitchShift;
    osc.frequency.setValueAtTime(base * 1.4, now);
    osc.frequency.exponentialRampToValueAtTime(base * 0.72, now + 0.055);
    osc2.frequency.setValueAtTime(base * 2.55, now);
    osc2.frequency.exponentialRampToValueAtTime(base * 1.15, now + 0.035);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.075);

    osc.connect(gain);
    osc2.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc2.start(now);
    osc.stop(now + 0.08);
    osc2.stop(now + 0.06);
  }

  playWallBounce(intensity = 0.4) {
    this.playWoodHit(intensity * 0.85, 0.74);
  }

  playStretchTick(tension = 0.5) {
    if (!this._ready()) return;
    const nowMs = performance.now();
    if (nowMs - this._lastStretchAt < 85) return;
    this._lastStretchAt = nowMs;

    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    const freq = 140 + tension * 210;
    osc.frequency.setValueAtTime(freq, now);
    osc.frequency.linearRampToValueAtTime(freq + 28, now + 0.035);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.04 + tension * 0.04, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playElasticSnap(power = 0.7) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sawtooth';
    const filter = this.ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(950 + power * 1200, now);
    filter.frequency.exponentialRampToValueAtTime(220, now + 0.16);

    const base = 115 + power * 95;
    osc.frequency.setValueAtTime(base * 2.2, now);
    osc.frequency.exponentialRampToValueAtTime(base, now + 0.06);
    osc.frequency.exponentialRampToValueAtTime(base * 1.12, now + 0.11);
    osc.frequency.exponentialRampToValueAtTime(base * 0.92, now + 0.17);

    const vol = 0.14 + power * 0.16;
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(vol, now + 0.006);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.19);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.2);

    // Layer crisp puck release tap
    this.playWoodHit(0.35 + power * 0.3, 1.15);
  }

  playGateCross(isPlayer1SideScored) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const notes = isPlayer1SideScored ? [587.33, 880] : [493.88, 392];
    notes.forEach((freq, idx) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + idx * 0.045;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.11, t + 0.008);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.18);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.2);
    });
  }

  playCountdown(go = false) {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = go ? 'triangle' : 'sine';
    osc.frequency.setValueAtTime(go ? 784 : 440, now);
    if (go) osc.frequency.exponentialRampToValueAtTime(1046.5, now + 0.16);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(go ? 0.2 : 0.12, now + 0.01);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + (go ? 0.34 : 0.18));
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + (go ? 0.36 : 0.2));
  }

  playVictory() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const chord = [523.25, 659.25, 783.99, 1046.5];
    chord.forEach((freq, i) => {
      const osc = this.ctx.createOscillator();
      const gain = this.ctx.createGain();
      osc.type = 'triangle';
      const t = now + i * 0.075;
      osc.frequency.setValueAtTime(freq, t);
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.linearRampToValueAtTime(0.14, t + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.52);
      osc.connect(gain);
      gain.connect(this.ctx.destination);
      osc.start(t);
      osc.stop(t + 0.55);
    });
  }

  playClick() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(680, now);
    osc.frequency.exponentialRampToValueAtTime(420, now + 0.035);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.06, now + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.04);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.045);
  }

  playEmote() {
    if (!this._ready()) return;
    const now = this.ctx.currentTime;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, now);
    osc.frequency.exponentialRampToValueAtTime(780, now + 0.08);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(0.08, now + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(now);
    osc.stop(now + 0.15);
  }
}
