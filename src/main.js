import './styles.css';
import { GAME_CONFIG } from './game/config.js';
import {
  AGE_BANDS,
  clearStoredAgeBand,
  createParentalGateChallenge,
  getAdComplianceParams,
  needsAgeScreen,
  SAFE_EMOTES,
  setStoredAgeBand,
} from './game/compliance.js';
import { BOARD_THEMES, PUCK_THEMES, TRAIL_THEMES, getBoardTheme, getPuckTheme, getTrailTheme } from './game/catalog.js';
import { MonetizationStore } from './game/monetization.js';
import { SoundEngine } from './game/audio.js';
import { BOARD, SlingPuckSimulation } from './game/physics.js';
import { AI_DIFFICULTIES, SlingAI } from './game/ai.js';
import { BoardRenderer3D } from './game/renderer3d.js';
import {
  OnlineMultiplayerAdapter,
  buildInviteUrl,
  normalizeRoomCode,
} from './game/net/onlineAdapter.js';

/**
 * Fast Sling Puck 3D — Main App Controller
 * Coordinates fixed-timestep physics, single-WebGL-context 3D renderer,
 * simultaneous multi-touch gestures, AI, WebRTC/Firebase multiplayer,
 * theme shop with freebies & trials, compliance gates, and QA Admin Lab.
 */
class FastSlingApp {
  constructor() {
    this.canvas = document.getElementById('game-canvas');
    this.hudLayer = document.getElementById('hud-layer');
    this.overlayLayer = document.getElementById('overlay-layer');
    this.root = document.getElementById('game-root');

    this.store = new MonetizationStore();
    this.sound = new SoundEngine(this.store);

    this.screen = 'menu'; // 'menu' | 'playing' | 'shop'
    this.mode = 'solo_ai'; // 'solo_ai' | 'local_split' | 'online' | 'demo_ai'
    this.aiDifficulty = 'rival';
    this.onlineRole = 'host'; // 'host' | 'guest'
    this.localSide = 1; // 1 for solo/host, 2 for guest

    this.modal = null; // null | 'age' | 'parental' | 'online' | 'settings' | 'admin_login' | 'paused' | 'gameover' | 'ad_sim'
    this.parentalPending = null;
    this.shopTab = 'boards'; // 'boards' | 'pucks' | 'trails' | 'bundles'
    this.shopPreview = null; // { board, pucks, trail } live on 3D board!
    this.qaDrawerOpen = false;
    this.emoteMenuFor = null; // null | 1 | 2
    this.showGestureHint = true;
    this.lastToast = null;
    this.toastTimer = null;
    this.lastGameOverReward = 0;
    this.fps = 60;
    this._fpsFrames = 0;
    this._fpsTimer = 0;

    // Ad simulation promise resolver
    this._adResolve = null;
    this._adOverlayData = null;

    this.store.onAdOverlay = (data) =>
      new Promise((resolve) => {
        this._adOverlayData = data;
        this._adResolve = resolve;
        this.modal = 'ad_sim';
        this.renderUI();
      });

    // Build physics sim (avoid TDZ: use local helper closure passing event args)
    this.sim = new SlingPuckSimulation((ev) => this._handleSimEvent(ev));
    this.renderer = new BoardRenderer3D(this.canvas, this.sim);
    this.aiTop = new SlingAI(this.sim, 2, this.aiDifficulty);
    this.aiBottom = new SlingAI(this.sim, 1, 'rival');

    // Online WebRTC / Firebase adapter
    this.net = new OnlineMultiplayerAdapter({
      onStatus: () => this.renderUI(),
      onPeerConnected: ({ role }) => {
        this.onlineRole = role;
        this.localSide = role === 'host' ? 1 : 2;
        this.mode = 'online';
        this.modal = null;
        this.sound.playCountdown(true);
        this.startMatch('online');
        this.toast(role === 'host' ? 'Player 2 joined! Game on!' : 'Connected! You play from bottom!');
      },
      onPeerDisconnected: () => {
        for (const [tok] of Array.from(this.sim.grabs.entries())) {
          if (tok.startsWith('net_')) this.sim.releaseGrab(tok);
        }
        if (this.mode === 'online' && this.screen === 'playing') {
          this.toast('Opponent left the match.');
          this.sim.setPaused(true);
          this.modal = 'paused';
          this.renderUI();
        }
      },
      onMessage: (msg) => this._handleNetMessage(msg),
      onError: (msg) => {
        this.toast(msg);
        this.renderUI();
      },
    });

    this.activePointers = new Map(); // pointerId -> { side, token }
    this.pendingInviteCode = '';
    try {
      const rawRoom = new URLSearchParams(window.location.search).get('room');
      const norm = normalizeRoomCode(rawRoom);
      if (norm.length >= 4) {
        this.pendingInviteCode = norm;
      }
    } catch {
      // ignore invalid URL search params
    }
    this.lastTouchEndAt = 0;
    this._accum = 0;
    this._snapAccum = 0;
    this._lastFrameTs = performance.now();
    this._lastEmotePop = null;

    this._bindGlobalGuards();
    this._bindPointerGestures();
    this.store.subscribe(() => {
      this._syncEquippedThemes();
      this.renderUI();
    });

    this._syncEquippedThemes();

    if (needsAgeScreen()) {
      this.modal = 'age';
    } else if (this.pendingInviteCode) {
      this._openPendingInvite();
    }

    this.renderUI();
    this._loop(performance.now());
  }

  _openPendingInvite() {
    const code = this.pendingInviteCode;
    if (!code) return;
    this.pendingInviteCode = '';
    try {
      const url = new URL(window.location.href);
      url.searchParams.delete('room');
      window.history.replaceState({}, '', url.toString());
    } catch {
      // ignore history errors
    }
    this.modal = 'online';
    this._prefillRoomCode = code;
    this.renderUI();
    this.net.joinRoom(code).then((res) => {
      if (!res.ok) this.toast(res.error);
      this.renderUI();
    });
  }

  _bindGlobalGuards() {
    window.addEventListener('resize', () => this.renderer.resize());

    // iPadOS / iOS Safari pinch & double-tap zoom hardening
    ['gesturestart', 'gesturechange', 'gestureend'].forEach((evt) => {
      document.addEventListener(evt, (e) => e.preventDefault(), { passive: false });
    });

    document.addEventListener(
      'touchmove',
      (e) => {
        const insideScrollable = e.target?.closest?.('.scrollable');
        if (e.touches.length > 1 || !insideScrollable) {
          e.preventDefault();
        }
      },
      { passive: false }
    );

    document.addEventListener(
      'touchend',
      (e) => {
        const now = Date.now();
        const tag = e.target?.tagName;
        if (now - this.lastTouchEndAt <= 320 && tag !== 'INPUT' && tag !== 'TEXTAREA' && tag !== 'SELECT') {
          e.preventDefault();
        }
        this.lastTouchEndAt = now;
      },
      { passive: false }
    );

    this.root.addEventListener('dblclick', (e) => e.preventDefault());

    // Auto-pause active solo/split game when tab or app goes background
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.screen === 'playing' && this.sim.phase === 'playing' && this.mode !== 'online') {
        this.sim.setPaused(true);
        this.modal = 'paused';
        this.renderUI();
      }
    });

    // Unlock audio on first gesture anywhere
    const unlockOnce = () => {
      this.sound.unlock();
    };
    window.addEventListener('pointerdown', unlockOnce, { passive: true });
    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && this.screen === 'playing') {
        if (this.modal === 'paused') {
          this.modal = null;
          this.sim.setPaused(false);
        } else if (!this.modal) {
          this.sim.setPaused(true);
          this.modal = 'paused';
        }
        this.renderUI();
      }
    });
  }

  _bindPointerGestures() {
    this.canvas.addEventListener('pointerdown', (e) => {
      this.sound.unlock();
      if (this.screen !== 'playing' || this.modal || this.sim.phase !== 'playing') return;
      if (this.mode === 'demo_ai') return;

      const world = this.renderer.screenToBoard(e.clientX, e.clientY);
      if (!world) return;

      let side = 1;
      if (this.mode === 'local_split') {
        side = world.z >= 0 ? 1 : 2;
      } else if (this.mode === 'online') {
        side = this.localSide;
      } else {
        side = 1;
      }

      // Guard: only grab pucks on your own half
      if (this.mode !== 'local_split' && (side === 1 ? world.z < -0.25 : world.z > 0.25)) {
        return;
      }

      const puck = this.sim.findNearestPuckForSide(side, world.x, world.z, 1.55);
      if (!puck) return;

      const token = `p_${e.pointerId}`;
      try {
        this.canvas.setPointerCapture(e.pointerId);
      } catch {
        // ignore if unsupported
      }

      if (this.mode === 'online' && this.onlineRole === 'guest') {
        if (this.sim.beginGrab(token, side, puck.id, world.x, world.z)) {
          this.activePointers.set(e.pointerId, { side, token, puckId: puck.id });
          this.net.send({ type: 'grab_start', token, side, puckId: puck.id, x: world.x, z: world.z });
          if (this.showGestureHint) {
            this.showGestureHint = false;
            this.renderUI();
          }
        }
      } else {
        if (this.sim.beginGrab(token, side, puck.id, world.x, world.z)) {
          this.activePointers.set(e.pointerId, { side, token, puckId: puck.id });
          if (this.showGestureHint) {
            this.showGestureHint = false;
            this.renderUI();
          }
        }
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      const entry = this.activePointers.get(e.pointerId);
      if (!entry) return;
      const world = this.renderer.screenToBoard(e.clientX, e.clientY);
      if (!world) return;

      this.sim.updateGrab(entry.token, world.x, world.z);
      if (this.mode === 'online' && this.onlineRole === 'guest') {
        this.net.send({
          type: 'grab_move',
          token: entry.token,
          puckId: entry.puckId,
          x: world.x,
          z: world.z,
        });
      }
    });

    const endPointer = (e) => {
      const entry = this.activePointers.get(e.pointerId);
      if (!entry) return;
      this.activePointers.delete(e.pointerId);
      this.sim.releaseGrab(entry.token);
      if (this.mode === 'online' && this.onlineRole === 'guest') {
        this.net.send({ type: 'grab_end', token: entry.token, puckId: entry.puckId });
      }
    };

    this.canvas.addEventListener('pointerup', endPointer);
    this.canvas.addEventListener('pointercancel', endPointer);
  }

  _handleSimEvent(ev) {
    if (!ev || !this.renderer || !this.sound) return;

    if (ev.type === 'puck_hit') {
      this.sound.playWoodHit(ev.intensity);
      if (ev.intensity > 0.35) {
        this.renderer.spawnBurst(ev.x, ev.z, 5, '#f2ddc0', 3.4);
      }
      if (ev.intensity > 0.65) {
        this.renderer.triggerShake(ev.intensity * 0.22);
      }
    } else if (ev.type === 'wall_hit') {
      this.sound.playWallBounce(ev.intensity);
      if (ev.intensity > 0.45) {
        this.renderer.spawnBurst(ev.x, ev.z, 4, '#e6cfa8', 2.8);
      }
    } else if (ev.type === 'stretch') {
      this.sound.playStretchTick(ev.tension);
    } else if (ev.type === 'sling') {
      this.sound.playElasticSnap(ev.power);
      this.renderer.spawnBurst(ev.x, ev.z, 7, ev.side === 1 ? '#fde68a' : '#fca5a5', 4.6);
      this.renderer.triggerShake(0.12 + ev.power * 0.12);
    } else if (ev.type === 'gate_cross') {
      this.sound.playGateCross(ev.byP1);
      this.renderer.triggerGateFlash(ev.byP1);
      this.renderer.spawnBurst(ev.x, 0, 8, ev.byP1 ? '#4ade80' : '#f59e0b', 5.2);
      this.renderHUDOnly();
    } else if (ev.type === 'countdown') {
      this.sound.playCountdown(ev.value === 0);
      this.renderUI();
    } else if (ev.type === 'phase') {
      this.renderUI();
    } else if (ev.type === 'gameover') {
      this.sound.playVictory();
      this.renderer.spawnBurst(0, 0, 28, '#fde047', 8.5);
      const userWon =
        this.mode === 'solo_ai'
          ? ev.winner === 1
          : this.mode === 'online'
            ? ev.winner === this.localSide
            : true;
      this.lastGameOverReward = this.store.recordMatchResult({
        won: userWon,
        durationSec: ev.durationSec,
        mode: this.mode,
      });
      this.store.clearActiveTrialsAfterMatch();
      this.shopPreview = null;
      this._syncEquippedThemes();
      this.modal = 'gameover';
      this.renderUI();
      // Between-match interstitial hook (strictly honors !adsRemoved, cooldown, compliance, and adsEnabled!)
      this.store.maybeShowInterstitial().catch(() => {});
    }
  }

  _handleNetMessage(msg) {
    if (this.onlineRole === 'host') {
      const grabKey = msg.token ? `net_${msg.token}` : msg.puckId !== undefined ? `net_p_${msg.puckId}` : null;
      if (msg.type === 'grab_start' && grabKey && msg.puckId !== undefined) {
        this.sim.beginGrab(grabKey, 2, msg.puckId, msg.x, msg.z);
      } else if (msg.type === 'grab_move' && grabKey) {
        const updated = this.sim.updateGrab(grabKey, msg.x, msg.z);
        if (!updated && msg.puckId !== undefined) {
          this.sim.beginGrab(grabKey, 2, msg.puckId, msg.x, msg.z);
        }
      } else if (msg.type === 'grab_end' && grabKey) {
        this.sim.releaseGrab(grabKey);
      } else if (msg.type === 'rematch') {
        this.toast('Opponent wants a rematch!');
        this.startMatch('online');
      }
    } else if (this.onlineRole === 'guest') {
      if (msg.type === 'snap') {
        this.sim.applySnapshot(msg.data, 0.52);
        this.renderHUDOnly();
      } else if (msg.type === 'rematch') {
        this.startMatch('online');
      }
    }

    if (msg.type === 'emote') {
      const emote = SAFE_EMOTES.find((e) => e.id === msg.emoteId);
      if (emote) {
        this._showEmotePop(emote, msg.fromSide || (this.onlineRole === 'host' ? 2 : 1));
      }
    }
  }

  _syncEquippedThemes() {
    if (!this.renderer) return;
    const bId = this.shopPreview?.board || this.store.getEquipped('board');
    const pId = this.shopPreview?.pucks || this.store.getEquipped('pucks');
    const tId = this.shopPreview?.trail || this.store.getEquipped('trail');
    this.renderer.applyThemes(bId, pId, tId);
  }

  startMatch(mode, scenario = 'standard') {
    this.mode = mode;
    this.screen = 'playing';
    this.modal = null;
    this.emoteMenuFor = null;
    this.shopPreview = null;
    this.activePointers.clear();
    this._syncEquippedThemes();

    if (mode === 'local_split') {
      this.localSide = 1;
      this.renderer.setViewMode('local_split');
    } else if (mode === 'online' && this.onlineRole === 'guest') {
      this.localSide = 2;
      this.renderer.setViewMode('online_guest');
    } else {
      this.localSide = 1;
      this.renderer.setViewMode('solo');
    }

    this.sim.resetBoard(scenario);
    this.aiTop.setDifficulty(this.aiDifficulty);
    this.aiTop.reset();
    this.aiBottom.setDifficulty('rival');
    this.aiBottom.reset();
    this.sim.startMatch(scenario === 'standard' ? 2.4 : 1.0);
    this.renderUI();
  }

  openShop() {
    this.sound.playClick();
    this.screen = 'shop';
    this.modal = null;
    this.shopPreview = {
      board: this.store.getEquipped('board'),
      pucks: this.store.getEquipped('pucks'),
      trail: this.store.getEquipped('trail'),
    };
    this.renderer.setViewMode('shop');
    this._syncEquippedThemes();
    this.renderUI();
  }

  goHome() {
    this.sound.playClick();
    if (this.mode === 'online') {
      this.net.disconnect();
    }
    this.shopPreview = null;
    this.screen = 'menu';
    this.modal = null;
    this.emoteMenuFor = null;
    this.activePointers.clear();
    this.sim.phase = 'menu';
    this.sim.resetBoard('standard');
    this.renderer.setViewMode('menu');
    this._syncEquippedThemes();
    this.renderUI();
  }

  toast(msg) {
    this.lastToast = msg;
    if (this.toastTimer) clearTimeout(this.toastTimer);
    this.renderUI();
    this.toastTimer = setTimeout(() => {
      this.lastToast = null;
      this.renderUI();
    }, 2400);
  }

  _showEmotePop(emote, side) {
    this.sound.playEmote();
    const el = document.createElement('div');
    el.className = `emote-toast ${side === 1 ? 'p1' : 'p2'}`;
    el.textContent = `${emote.icon} ${emote.label}`;
    this.hudLayer.appendChild(el);
    setTimeout(() => el.remove(), 2200);
  }

  requireParentalGate(label, onPass) {
    this.parentalPending = {
      label,
      challenge: createParentalGateChallenge(),
      error: '',
      onPass,
    };
    this.modal = 'parental';
    this.renderUI();
  }

  _loop(ts) {
    requestAnimationFrame((next) => this._loop(next));
    const dt = Math.min(0.05, Math.max(0.001, (ts - this._lastFrameTs) / 1000));
    this._lastFrameTs = ts;

    this._fpsFrames++;
    this._fpsTimer += dt;
    if (this._fpsTimer >= 0.5) {
      this.fps = Math.round(this._fpsFrames / this._fpsTimer);
      this._fpsFrames = 0;
      this._fpsTimer = 0;
      if (this.qaDrawerOpen) this._refreshQATelemetry();
    }

    // Fixed-timestep simulation (host-authoritative in online mode)
    const isGuest = this.mode === 'online' && this.onlineRole === 'guest';
    if (!isGuest) {
      this._accum += dt;
      while (this._accum >= BOARD.fixedDt) {
        if (this.screen === 'playing' && this.sim.phase === 'playing') {
          if (this.mode === 'solo_ai') {
            this.aiTop.update(BOARD.fixedDt);
          } else if (this.mode === 'demo_ai') {
            this.aiTop.update(BOARD.fixedDt);
            this.aiBottom.update(BOARD.fixedDt);
          }
        }
        this.sim.step(BOARD.fixedDt);
        this._accum -= BOARD.fixedDt;
      }

      // Send authoritative snapshots at ~25 Hz when hosting online
      if (this.mode === 'online' && this.onlineRole === 'host' && this.net.status === 'connected') {
        this._snapAccum += dt;
        const interval = 1 / (GAME_CONFIG.multiplayer.snapshotHz || 25);
        if (this._snapAccum >= interval) {
          this._snapAccum = 0;
          this.net.send({ type: 'snap', data: this.sim.exportSnapshot() });
        }
      }
    }

    this.renderer.updateAndRender(dt);

    // Light timer update during playing
    const tEl = document.getElementById('hud-timer');
    if (tEl && this.sim.phase === 'playing') {
      const s = this.sim.matchTimeSec;
      const mins = Math.floor(s / 60);
      const secs = Math.floor(s % 60);
      tEl.textContent = `${mins}:${secs.toString().padStart(2, '0')}`;
    }
  }

  renderHUDOnly() {
    if (this.screen !== 'playing') return;
    const counts = this.sim.getSideCounts();
    const p1El = document.getElementById('p1-count');
    const p2El = document.getElementById('p2-count');
    if (p1El) p1El.textContent = String(counts.p1);
    if (p2El) p2El.textContent = String(counts.p2);
    const p1Pips = document.getElementById('p1-pips');
    const p2Pips = document.getElementById('p2-pips');
    if (p1Pips) p1Pips.innerHTML = this._pipsHTML(counts.p1, 'p1');
    if (p2Pips) p2Pips.innerHTML = this._pipsHTML(counts.p2, 'p2');
  }

  _pipsHTML(count, cls) {
    const shown = Math.min(5, count);
    let out = '';
    for (let i = 0; i < 5; i++) {
      out += `<span class="pip ${cls} ${i < shown ? 'on' : ''}"></span>`;
    }
    if (count > 5) out += `<span style="font-size:10px;font-weight:800;color:#fff">+${count - 5}</span>`;
    return out;
  }

  renderUI() {
    this._renderHUD();
    this._renderOverlay();
  }

  _renderHUD() {
    if (this.screen !== 'playing') {
      this.hudLayer.innerHTML = '';
      return;
    }

    const counts = this.sim.getSideCounts();
    const isSplit = this.mode === 'local_split';
    const isGuest = this.mode === 'online' && this.onlineRole === 'guest';
    const bottomCount = isGuest ? counts.p2 : counts.p1;
    const topCount = isGuest ? counts.p1 : counts.p2;
    const bottomLabel = isSplit ? 'P1' : this.mode === 'demo_ai' ? 'AI 1' : 'YOU';
    const topLabel = isSplit ? 'P2' : this.mode === 'solo_ai' ? 'AI' : this.mode === 'demo_ai' ? 'AI 2' : 'RIVAL';

    const s = this.sim.matchTimeSec;
    const timeStr = `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, '0')}`;

    const countdownHTML =
      this.sim.phase === 'countdown'
        ? `<div class="countdown-banner">${this.sim.countdownTimer <= 0.4 ? 'SLING!' : Math.ceil(this.sim.countdownTimer)}</div>`
        : '';

    const hintHTML =
      this.showGestureHint && this.sim.phase === 'playing' && this.mode !== 'demo_ai'
        ? `<div class="gesture-hint">Pull any puck back into the elastic cord & release — or flick!</div>`
        : '';

    const emotePickerHTML = this.emoteMenuFor
      ? `<div class="emote-picker ${this.emoteMenuFor === 2 ? 'rotated' : ''}">
          ${SAFE_EMOTES.map(
            (e) => `<button class="btn btn-sm" data-send-emote="${e.id}" data-side="${this.emoteMenuFor}">${e.icon} ${e.label}</button>`
          ).join('')}
        </div>`
      : '';

    this.hudLayer.innerHTML = `
      <div class="hud-top-bar">
        <div class="score-pill ${isSplit ? 'rotated' : ''}">
          <span class="score-label">${topLabel}</span>
          <div class="puck-pips" id="${isGuest ? 'p1-pips' : 'p2-pips'}">${this._pipsHTML(topCount, isGuest ? 'p1' : 'p2')}</div>
          <span class="score-count" id="${isGuest ? 'p1-count' : 'p2-count'}">${topCount}</span>
        </div>
        <div class="timer-pill" id="hud-timer">${timeStr}</div>
        <div class="hud-group">
          ${isSplit ? `<button class="btn btn-icon" data-emote-toggle="2" title="P2 Emote" style="transform:rotate(180deg)">💬</button>` : ''}
          ${this.store.isAdmin() ? `<button class="btn btn-icon" data-action="toggle-qa" title="QA Lab">🛠</button>` : ''}
          <button class="btn btn-icon" data-action="toggle-mute" title="Audio">${this.store.state.soundMuted ? '🔇' : '🔊'}</button>
          <button class="btn btn-icon" data-action="pause" title="Pause">⏸</button>
        </div>
      </div>

      ${countdownHTML}
      ${hintHTML}
      ${emotePickerHTML}

      <div class="hud-bottom-bar">
        <div class="hud-group">
          <div class="score-pill">
            <span class="score-label">${bottomLabel}</span>
            <div class="puck-pips" id="${isGuest ? 'p2-pips' : 'p1-pips'}">${this._pipsHTML(bottomCount, isGuest ? 'p2' : 'p1')}</div>
            <span class="score-count" id="${isGuest ? 'p2-count' : 'p1-count'}">${bottomCount}</span>
          </div>
          <button class="btn btn-icon" data-emote-toggle="1" title="Safe Emotes">💬</button>
        </div>
        <div class="hud-group">
          ${this.mode === 'online' ? `<span class="pill">Room ${this.net.roomCode}</span>` : ''}
          ${this.store.activeTrials.board || this.store.activeTrials.pucks ? `<span class="pill-badge badge-trial">FREE TRIAL</span>` : ''}
          <span class="pill">🪙 ${this.store.state.coins}</span>
        </div>
      </div>
    `;

    this._bindActionHandlers(this.hudLayer);
  }

  _renderOverlay() {
    let html = '';

    if (this.screen === 'menu') {
      html += this._titleScreenHTML();
    } else if (this.screen === 'shop') {
      html += this._shopDrawerHTML();
    }

    if (this.qaDrawerOpen && this.store.isAdmin()) {
      html += this._qaDrawerHTML();
    }

    if (this.modal === 'age') html += this._ageModalHTML();
    else if (this.modal === 'parental') html += this._parentalModalHTML();
    else if (this.modal === 'online') html += this._onlineModalHTML();
    else if (this.modal === 'settings') html += this._settingsModalHTML();
    else if (this.modal === 'admin_login') html += this._adminLoginModalHTML();
    else if (this.modal === 'paused') html += this._pausedModalHTML();
    else if (this.modal === 'gameover') html += this._gameOverModalHTML();
    else if (this.modal === 'ad_sim') html += this._adSimModalHTML();

    if (this.lastToast) {
      html += `<div class="toast-msg">${this.lastToast}</div>`;
    }

    this.overlayLayer.innerHTML = html;
    this._bindActionHandlers(this.overlayLayer);
  }

  _titleScreenHTML() {
    const isAdmin = this.store.isAdmin();
    return `
      <div class="title-screen">
        <div class="title-top-row">
          <div class="hud-group">
            <span class="pill">🪙 ${this.store.state.coins}</span>
            ${isAdmin ? `<button class="pill pill-admin" data-action="toggle-qa">🛠 ADMIN QA</button>` : ''}
          </div>
          <div class="hud-group">
            <button class="btn btn-icon" data-action="toggle-mute" title="Toggle Sound">${this.store.state.soundMuted ? '🔇' : '🔊'}</button>
            <button class="btn btn-icon" data-action="open-settings" title="Settings & Admin">⚙</button>
          </div>
        </div>

        <div class="title-hero">
          <h1>FAST SLING PUCK</h1>
          <p>3D Tabletop Slingshot Duel</p>
        </div>

        <div class="title-dock">
          <div class="mode-grid">
            <button class="mode-card primary" data-action="play-solo">
              <div class="mode-title"><span>Solo vs AI</span><span>▶</span></div>
              <div class="mode-sub">Fast smart opponent · 3 tiers</div>
            </button>
            <button class="mode-card coral" data-action="play-split">
              <div class="mode-title"><span>Split 2-Player</span><span>⇅</span></div>
              <div class="mode-sub">Shared device · multi-touch</div>
            </button>
            <button class="mode-card" data-action="open-online">
              <div class="mode-title"><span>Online / Wi-Fi</span><span>🌐</span></div>
              <div class="mode-sub">4–6 char room code · P2P</div>
            </button>
            <button class="mode-card" data-action="open-shop">
              <div class="mode-title"><span>3D Boards & Shop</span><span>🎨</span></div>
              <div class="mode-sub">Freebies, trials & themes</div>
            </button>
          </div>

          <div class="diff-row">
            <span class="score-label">AI Difficulty</span>
            <div class="diff-chips">
              ${Object.values(AI_DIFFICULTIES)
                .map(
                  (d) => `<button class="chip ${this.aiDifficulty === d.id ? 'active' : ''}" data-diff="${d.id}">${d.label}</button>`
                )
                .join('')}
            </div>
          </div>
        </div>
      </div>
    `;
  }

  _shopDrawerHTML() {
    const activeCat = this.shopTab;
    const renderItems = (list, catKey) =>
      list
        .map((item) => {
          const owned = this.store.ownsItem(catKey, item.id);
          const equipped =
            (catKey === 'board' && this.store.getEquipped('board') === item.id) ||
            (catKey === 'pucks' && this.store.getEquipped('pucks') === item.id) ||
            (catKey === 'trail' && this.store.getEquipped('trail') === item.id);
          const previewing =
            (catKey === 'board' && this.shopPreview?.board === item.id) ||
            (catKey === 'pucks' && this.shopPreview?.pucks === item.id) ||
            (catKey === 'trail' && this.shopPreview?.trail === item.id);
          const trialsLeft = this.store.getTrialsLeft(item.id);
          const swatches =
            catKey === 'board'
              ? item.previewColors
              : catKey === 'pucks'
                ? [item.p1.base, item.p2.base, item.p1.ring]
                : [item.color];

          let badgeClass = 'badge-owned';
          let badgeText = owned ? (equipped ? 'EQUIPPED' : 'OWNED') : item.badge;
          if (item.tier === 'free') {
            badgeClass = 'badge-free';
            badgeText = equipped ? 'FREE · ON' : 'FREEBIE';
          } else if (!owned) {
            badgeClass = item.tier === 'coins' ? 'badge-coins' : 'badge-pro';
          }

          let actionBtns = '';
          if (owned) {
            actionBtns = `<button class="btn btn-sm ${equipped ? 'btn-primary' : 'btn-slate'}" data-equip="${catKey}:${item.id}">${equipped ? 'Equipped' : 'Equip'}</button>`;
          } else {
            if (trialsLeft > 0) {
              actionBtns += `<button class="btn btn-sm btn-primary" data-trial="${catKey}:${item.id}">Try Free (${trialsLeft})</button>`;
            }
            if (item.tier === 'coins') {
              actionBtns += `<button class="btn btn-sm btn-slate" data-buy-coins="${catKey}:${item.id}">🪙 ${item.coinCost}</button>`;
            } else if (item.tier === 'premium') {
              actionBtns += `<button class="btn btn-sm btn-coral" data-buy-sku="proBoardsPack">Unlock Pack</button>`;
            }
          }

          return `
            <div class="item-card ${previewing ? 'active' : ''}" data-preview="${catKey}:${item.id}">
              <div class="swatch-row">
                <div class="swatches">
                  ${swatches.map((c) => `<span class="swatch" style="background:${c}"></span>`).join('')}
                </div>
                <span class="pill-badge ${badgeClass}">${badgeText}</span>
              </div>
              <div>
                <div class="item-name">${item.name}</div>
                <div class="item-sub">${item.subtitle}</div>
              </div>
              <div class="item-actions">${actionBtns}</div>
            </div>
          `;
        })
        .join('');

    const bundlesHTML = `
      <div class="bundle-grid">
        <div class="bundle-card">
          <div class="swatch-row">
            <strong>${GAME_CONFIG.skus.proBoardsPack.title}</strong>
            <span class="pill-badge badge-pro">${GAME_CONFIG.skus.proBoardsPack.priceLabel}</span>
          </div>
          <div class="item-sub">${GAME_CONFIG.skus.proBoardsPack.description}</div>
          <button class="btn btn-sm btn-coral" data-buy-sku="proBoardsPack">
            ${this.store.state.ownedSkus.includes('pro_boards_pack') || this.store.hasAdminAllAccess() ? 'Unlocked' : GAME_CONFIG.billingEnabled ? 'Buy Pack' : 'Preview Purchase (Gate)'}
          </button>
        </div>
        <div class="bundle-card">
          <div class="swatch-row">
            <strong>${GAME_CONFIG.skus.removeAds.title}</strong>
            <span class="pill-badge badge-pro">${GAME_CONFIG.skus.removeAds.priceLabel}</span>
          </div>
          <div class="item-sub">${GAME_CONFIG.skus.removeAds.description}</div>
          <button class="btn btn-sm btn-primary" data-buy-sku="removeAds">
            ${this.store.state.adsRemoved ? 'Ads Removed' : 'Remove Ads'}
          </button>
        </div>
        <div class="bundle-card">
          <div class="swatch-row">
            <strong>Free Bonus Coins</strong>
            <span class="pill-badge badge-free">+60 COINS</span>
          </div>
          <div class="item-sub">Opt-in rewarded ad bonus (simulated while ads are OFF for review).</div>
          <button class="btn btn-sm btn-slate" data-action="watch-rewarded">Watch Ad (+60)</button>
        </div>
        <div class="bundle-card">
          <div class="swatch-row">
            <strong>Restore Purchases</strong>
            <span class="pill-badge badge-coins">FAMILY SAFE</span>
          </div>
          <div class="item-sub">Real-money store actions are protected by our Parental Gate.</div>
          <button class="btn btn-sm" data-action="restore-purchases">Restore Purchases</button>
        </div>
      </div>
    `;

    return `
      <div class="shop-overlay">
        <div class="shop-top-bar">
          <button class="btn btn-pill btn-slate" data-action="go-home">← Back</button>
          <div class="hud-group">
            ${this.store.isAdmin() ? `<button class="pill pill-admin" data-action="toggle-qa">🛠 QA</button>` : ''}
            <span class="pill">🪙 ${this.store.state.coins}</span>
          </div>
        </div>

        <div class="shop-drawer">
          <div class="tab-row">
            <button class="chip ${activeCat === 'boards' ? 'active' : ''}" data-shop-tab="boards">3D Boards (6)</button>
            <button class="chip ${activeCat === 'pucks' ? 'active' : ''}" data-shop-tab="pucks">Puck Sets (6)</button>
            <button class="chip ${activeCat === 'trails' ? 'active' : ''}" data-shop-tab="trails">Trails (4)</button>
            <button class="chip ${activeCat === 'bundles' ? 'active' : ''}" data-shop-tab="bundles">Packs & Freebies</button>
          </div>
          <div class="scrollable">
            ${
              activeCat === 'boards'
                ? `<div class="catalog-strip">${renderItems(BOARD_THEMES, 'board')}</div>`
                : activeCat === 'pucks'
                  ? `<div class="catalog-strip">${renderItems(PUCK_THEMES, 'pucks')}</div>`
                  : activeCat === 'trails'
                    ? `<div class="catalog-strip">${renderItems(TRAIL_THEMES, 'trail')}</div>`
                    : bundlesHTML
            }
          </div>
        </div>
      </div>
    `;
  }

  _ageModalHTML() {
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>Welcome to Fast Sling Puck</h2>
          <p>Select your age group so we can apply family-safe settings. Saved locally on this device only.</p>
          <div class="age-buttons">
            <button class="age-btn" data-age="${AGE_BANDS.UNDER_13}">Under 13</button>
            <button class="age-btn" data-age="${AGE_BANDS.TEEN}">13 – 17</button>
            <button class="age-btn" data-age="${AGE_BANDS.ADULT}">18+</button>
          </div>
        </div>
      </div>
    `;
  }

  _parentalModalHTML() {
    const p = this.parentalPending;
    if (!p) return '';
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>Parental Gate</h2>
          <p>Ask a parent or guardian to answer before opening <strong>${p.label}</strong>:</p>
          <div class="room-code-display" style="font-size:24px;letter-spacing:0.06em;">${p.challenge.question}</div>
          <div class="field">
            <input id="parental-input" class="text-input" type="number" inputmode="numeric" placeholder="Enter answer" />
          </div>
          ${p.error ? `<div class="inline-error">${p.error}</div>` : ''}
          <div class="modal-actions">
            <button class="btn btn-primary" data-action="parental-submit">Continue</button>
            <button class="btn" data-action="close-modal">Cancel</button>
          </div>
        </div>
      </div>
    `;
  }

  _onlineModalHTML() {
    const st = this.net.status;
    const providerLabel = this.net.activeProvider === 'firebase_rtdb' ? 'Firebase RTDB' : 'WebRTC P2P (Zero-Config)';
    const inviteUrl = this.net.roomCode ? buildInviteUrl(this.net.roomCode) : '';
    const prefill = this._prefillRoomCode || '';
    const turnCount = Array.isArray(GAME_CONFIG.multiplayer.turnServers) ? GAME_CONFIG.multiplayer.turnServers.length : 0;
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-header">
            <h2>Online / Wi-Fi Room</h2>
            <button class="btn btn-icon btn-sm" data-action="close-modal">✕</button>
          </div>
          <p>Play across the internet or same Wi-Fi with anonymous room codes, invite links, and preset safe emotes only.</p>
          <div class="inline-note">
            Relay: <strong>${providerLabel}</strong> · Sync: <strong>${GAME_CONFIG.multiplayer.snapshotHz} Hz</strong>${turnCount > 0 ? ` · TURN: <strong>${turnCount}</strong>` : ' · STUN'}
          </div>
          ${
            st === 'waiting'
              ? `
                <div class="room-code-display">${this.net.roomCode}</div>
                <div class="inline-ok">Waiting for Player 2! Share the code or one-tap invite link:</div>
                ${inviteUrl ? `<div class="inline-note" style="margin-top:6px;word-break:break-all;font-size:11px;user-select:text;-webkit-user-select:text;">${inviteUrl}</div>` : ''}
                <div class="modal-actions">
                  <button class="btn btn-primary" data-action="share-invite">Share Invite</button>
                  <button class="btn btn-slate" data-action="copy-invite">Copy Link</button>
                  <button class="btn btn-slate" data-action="copy-room">Copy Code</button>
                  <button class="btn" data-action="net-cancel">Cancel</button>
                </div>
              `
              : st === 'connecting'
                ? `
                  <div class="room-code-display" style="font-size:18px;letter-spacing:0.08em;">CONNECTING…</div>
                  <div class="inline-note">Negotiating direct peer-to-peer WebRTC link…</div>
                  <div class="modal-actions">
                    <button class="btn btn-block" data-action="net-cancel">Cancel</button>
                  </div>
                `
                : `
                  <div class="modal-actions" style="margin-bottom:10px;">
                    <button class="btn btn-primary" style="flex:1;" data-action="quick-match">⚡ Quick Match</button>
                    <button class="btn btn-slate" style="flex:1;" data-action="host-room">Create Room</button>
                  </div>
                  <div class="field">
                    <label for="room-join-input">Or join a friend's room code</label>
                    <input id="room-join-input" class="text-input" maxlength="6" value="${prefill}" placeholder="e.g. K7P4W" autocapitalize="characters" />
                  </div>
                  <div class="modal-actions">
                    <button class="btn btn-coral btn-block" data-action="join-room">Join Room</button>
                  </div>
                `
          }
        </div>
      </div>
    `;
  }

  _settingsModalHTML() {
    const compliance = getAdComplianceParams();
    const isAdmin = this.store.isAdmin();
    return `
      <div class="modal-backdrop">
        <div class="modal-card scrollable">
          <div class="modal-header">
            <h2>Settings & Account</h2>
            <button class="btn btn-icon btn-sm" data-action="close-modal">✕</button>
          </div>

          <div class="inline-note" style="margin-bottom:10px;">
            <strong>Account:</strong> ${isAdmin ? '🛠 Admin Tester (Local QA Sandbox)' : 'Player (Standard)'}<br/>
            <strong>Stats:</strong> ${this.store.state.wins}W / ${this.store.state.losses}L · Best: ${this.store.state.bestTimeSec ? `${this.store.state.bestTimeSec}s` : '—'}<br/>
            <strong>Active Board:</strong> ${getBoardTheme(this.store.getEquipped('board')).name}<br/>
            <strong>Active Pucks:</strong> ${getPuckTheme(this.store.getEquipped('pucks')).name}
          </div>

          <div class="inline-note" style="margin-bottom:10px;">
            <strong>Privacy & Compliance:</strong><br/>
            Age band: <code>${compliance.ageBand}</code> · TFCD: <code>${compliance.tagForChildDirectedTreatment}</code> · TFUA: <code>${compliance.tagForUnderAgeOfConsent}</code> · Max Rating: <code>${compliance.maxAdContentRating}</code> · NPA: <code>${compliance.npa}</code>
          </div>

          <div class="modal-actions">
            <button class="btn btn-primary" data-action="toggle-mute">${this.store.state.soundMuted ? 'Unmute Sound' : 'Mute Sound'}</button>
            <button class="btn btn-slate" data-action="open-shop">3D Shop</button>
            ${
              GAME_CONFIG.adminSandboxAllowed
                ? isAdmin
                  ? `<button class="btn btn-coral" data-action="admin-logout">Exit Admin QA</button>`
                  : `<button class="btn btn-coral" data-action="open-admin-login">Admin QA Sign-In</button>`
                : ''
            }
            <button class="btn" data-action="open-privacy">Privacy Policy</button>
            <button class="btn" data-action="reset-age">Age Screen</button>
          </div>

          <p style="margin-top:12px;font-size:11px;opacity:0.75;">
            Fast Sling Puck 3D v${GAME_CONFIG.appVersion} · Ads: ${GAME_CONFIG.adsEnabled ? GAME_CONFIG.adProvider : 'OFF'} · Billing: ${GAME_CONFIG.billingEnabled ? 'ON' : 'OFF'}
          </p>
        </div>
      </div>
    `;
  }

  _adminLoginModalHTML() {
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <div class="modal-header">
            <h2>Admin / QA Sign-In</h2>
            <button class="btn btn-icon btn-sm" data-action="close-modal">✕</button>
          </div>
          <p>Local-only QA sandbox account with instant access to all 3D boards, themes, trials, ad/compliance previews, debug vectors, and test scenarios.</p>
          <div class="inline-note" style="margin-bottom:10px;">
            Demo QA Credentials: username <code>${GAME_CONFIG.adminAccount.username}</code> · passcode <code>${GAME_CONFIG.adminAccount.passcodeHint}</code>
          </div>
          <div class="field">
            <label for="admin-user">Username</label>
            <input id="admin-user" class="text-input" value="admin" autocomplete="off" />
          </div>
          <div class="field">
            <label for="admin-pass">Tester Passcode</label>
            <input id="admin-pass" class="text-input" type="password" value="${GAME_CONFIG.adminAccount.passcodeHint}" autocomplete="off" />
          </div>
          <div class="modal-actions">
            <button class="btn btn-coral" data-action="admin-submit">Sign In as Admin QA</button>
            <button class="btn" data-action="close-modal">Cancel</button>
          </div>
        </div>
      </div>
    `;
  }

  _qaDrawerHTML() {
    const netDiag = this.net.getDiagnostics();
    return `
      <div class="qa-drawer scrollable">
        <div class="modal-header" style="margin-bottom:2px;">
          <strong style="font-size:13px;">🛠 ADMIN QA LAB (Local Only)</strong>
          <button class="btn btn-sm" data-action="toggle-qa">✕</button>
        </div>
        <div class="qa-kv"><span>FPS / Substeps</span><strong id="qa-fps">${this.fps} / ${BOARD.substeps}</strong></div>
        <div class="qa-kv"><span>Gate Clearance</span><strong>${BOARD.gateClearanceRatio.toFixed(2)}x</strong></div>
        <div class="qa-kv"><span>Net / RTT / Hz</span><strong id="qa-net">${netDiag.status} / ${netDiag.rttMs} / ${netDiag.snapshotHz}</strong></div>
        <div class="qa-kv"><span>Collisions / Passes</span><strong id="qa-phys">${this.sim.stats.collisions} / ${this.sim.stats.gatePasses}</strong></div>

        <div class="qa-grid">
          <button class="btn btn-sm ${this.store.state.adminUnlockAll ? 'btn-primary' : ''}" data-action="qa-toggle-unlock">${this.store.state.adminUnlockAll ? 'All Unlocked: ON' : 'All Unlocked: OFF'}</button>
          <button class="btn btn-sm ${this.renderer.debugEnabled ? 'btn-primary' : ''}" data-action="qa-toggle-debug">${this.renderer.debugEnabled ? 'Debug Vectors: ON' : 'Debug Vectors: OFF'}</button>
          <button class="btn btn-sm" data-action="qa-add-coins">+500 Coins</button>
          <button class="btn btn-sm" data-action="qa-reset-coins">Reset Coins</button>
          <button class="btn btn-sm ${this.store.state.adsRemoved ? 'btn-primary' : ''}" data-action="qa-toggle-ads-removed">Ads Off: ${this.store.state.adsRemoved ? 'YES' : 'NO'}</button>
          <button class="btn btn-sm" data-action="qa-sim-interstitial">Preview Interstitial</button>
          <button class="btn btn-sm" data-action="qa-sim-rewarded">Preview Rewarded</button>
          <button class="btn btn-sm" data-action="qa-test-parental">Test Parental Gate</button>
        </div>

        <strong style="font-size:11px;color:var(--text-dim);margin-top:4px;">SCENARIOS</strong>
        <div class="qa-grid">
          <button class="btn btn-sm btn-slate" data-scenario="standard">Standard 5v5</button>
          <button class="btn btn-sm btn-slate" data-scenario="match_point">Match Point 1v9</button>
          <button class="btn btn-sm btn-slate" data-scenario="gate_jam">Gate Jam Test</button>
          <button class="btn btn-sm btn-slate" data-scenario="chaos_rally">Chaos Rally</button>
          <button class="btn btn-sm btn-coral" data-action="qa-demo-bots" style="grid-column:span 2;">Bot vs Bot Live Demo</button>
        </div>

        <button class="btn btn-sm" data-action="admin-logout">Switch Back to Player Account</button>
      </div>
    `;
  }

  _refreshQATelemetry() {
    const fpsEl = document.getElementById('qa-fps');
    const netEl = document.getElementById('qa-net');
    const physEl = document.getElementById('qa-phys');
    if (fpsEl) fpsEl.textContent = `${this.fps} / ${BOARD.substeps}`;
    if (netEl) {
      const d = this.net.getDiagnostics();
      netEl.textContent = `${d.status} / ${d.rttMs} / ${d.snapshotHz}`;
    }
    if (physEl) physEl.textContent = `${this.sim.stats.collisions} / ${this.sim.stats.gatePasses}`;
  }

  _pausedModalHTML() {
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>Paused</h2>
          <p>Ready to jump back into the fast sling action?</p>
          <div class="modal-actions">
            <button class="btn btn-primary btn-block" data-action="resume">Resume Match</button>
            <button class="btn btn-slate" data-action="restart">Restart</button>
            <button class="btn" data-action="open-shop">Switch Board</button>
            <button class="btn btn-coral" data-action="go-home">Main Menu</button>
          </div>
        </div>
      </div>
    `;
  }

  _gameOverModalHTML() {
    const w = this.sim.winner;
    let headline = `Player ${w} Wins!`;
    if (this.mode === 'solo_ai') headline = w === 1 ? 'You Win!' : 'AI Wins!';
    else if (this.mode === 'online') headline = w === this.localSide ? 'Victory!' : 'Rival Wins!';
    else if (this.mode === 'demo_ai') headline = `AI ${w} Wins Demo!`;

    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>${headline}</h2>
          <p>
            Cleared in <strong>${this.sim.matchTimeSec.toFixed(1)}s</strong> · Gate passes: <strong>${this.sim.stats.gatePasses}</strong><br/>
            Reward earned: <strong>+${this.lastGameOverReward} Wood Coins</strong>
          </p>
          <div class="modal-actions">
            <button class="btn btn-primary btn-block" data-action="rematch">Rematch</button>
            <button class="btn btn-slate" data-action="open-shop">3D Shop</button>
            <button class="btn" data-action="go-home">Menu</button>
          </div>
        </div>
      </div>
    `;
  }

  _adSimModalHTML() {
    const d = this._adOverlayData || { kind: 'interstitial', compliance: getAdComplianceParams() };
    const c = d.compliance;
    return `
      <div class="modal-backdrop">
        <div class="modal-card">
          <h2>${d.kind === 'rewarded' ? 'Simulated Rewarded Ad' : 'Simulated Interstitial Ad'}</h2>
          <p>Preview only — zero external ad scripts load while <code>adsEnabled: false</code>.</p>
          <div class="inline-note">
            COPPA TFCD: <code>${c.tagForChildDirectedTreatment}</code><br/>
            GDPR-K TFUA: <code>${c.tagForUnderAgeOfConsent}</code><br/>
            Max Rating: <code>${c.maxAdContentRating}</code> · Non-Personalized: <code>${c.npa}</code>
          </div>
          <div class="modal-actions">
            <button class="btn btn-primary btn-block" data-action="ad-sim-close">
              ${d.kind === 'rewarded' ? `Claim +${d.rewardCoins || 60} Coins` : 'Close Test Ad'}
            </button>
          </div>
        </div>
      </div>
    `;
  }

  _bindActionHandlers(container) {
    container.querySelectorAll('[data-action]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        this._runAction(el.getAttribute('data-action'));
      });
    });

    container.querySelectorAll('[data-diff]').forEach((el) => {
      el.addEventListener('click', () => {
        this.sound.playClick();
        this.aiDifficulty = el.getAttribute('data-diff');
        this.aiTop.setDifficulty(this.aiDifficulty);
        this.renderUI();
      });
    });

    container.querySelectorAll('[data-age]').forEach((el) => {
      el.addEventListener('click', () => {
        this.sound.playClick();
        setStoredAgeBand(el.getAttribute('data-age'));
        this.modal = null;
        if (this.pendingInviteCode) {
          this._openPendingInvite();
          return;
        }
        this.renderUI();
      });
    });

    container.querySelectorAll('[data-emote-toggle]').forEach((el) => {
      el.addEventListener('click', () => {
        const s = Number(el.getAttribute('data-emote-toggle'));
        this.emoteMenuFor = this.emoteMenuFor === s ? null : s;
        this.renderUI();
      });
    });

    container.querySelectorAll('[data-send-emote]').forEach((el) => {
      el.addEventListener('click', () => {
        const id = el.getAttribute('data-send-emote');
        const fromSide = Number(el.getAttribute('data-side'));
        const emote = SAFE_EMOTES.find((x) => x.id === id);
        if (emote) {
          this._showEmotePop(emote, fromSide);
          if (this.mode === 'online') {
            this.net.send({ type: 'emote', emoteId: id, fromSide: this.localSide });
          }
        }
        this.emoteMenuFor = null;
        this.renderUI();
      });
    });

    container.querySelectorAll('[data-shop-tab]').forEach((el) => {
      el.addEventListener('click', () => {
        this.sound.playClick();
        this.shopTab = el.getAttribute('data-shop-tab');
        this.renderUI();
      });
    });

    container.querySelectorAll('[data-preview]').forEach((el) => {
      el.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const [cat, id] = el.getAttribute('data-preview').split(':');
        if (!this.shopPreview) this.shopPreview = {};
        this.shopPreview[cat] = id;
        this.sound.playClick();
        this._syncEquippedThemes();
        this.renderUI();
      });
    });

    container.querySelectorAll('[data-equip]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const [cat, id] = el.getAttribute('data-equip').split(':');
        this.store.equipItem(cat, id);
        if (this.shopPreview) this.shopPreview[cat] = id;
        this.sound.playClick();
        this._syncEquippedThemes();
        this.toast('Equipped on your 3D board!');
      });
    });

    container.querySelectorAll('[data-trial]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const [cat, id] = el.getAttribute('data-trial').split(':');
        const res = this.store.startTrial(cat, id);
        if (res.ok) {
          if (this.shopPreview) this.shopPreview[cat] = id;
          this.sound.playCountdown(true);
          this._syncEquippedThemes();
          this.toast('Free 1-Match Trial Activated!');
        }
      });
    });

    container.querySelectorAll('[data-buy-coins]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const [cat, id] = el.getAttribute('data-buy-coins').split(':');
        const res = this.store.buyWithCoins(cat, id);
        if (res.ok) {
          if (this.shopPreview) this.shopPreview[cat] = id;
          this.sound.playVictory();
          this._syncEquippedThemes();
          this.toast('Unlocked with coins!');
        } else {
          this.toast(res.error);
        }
      });
    });

    container.querySelectorAll('[data-buy-sku]').forEach((el) => {
      el.addEventListener('click', (e) => {
        e.stopPropagation();
        const skuKey = el.getAttribute('data-buy-sku');
        const sku = GAME_CONFIG.skus[skuKey];
        if (!sku) return;
        this.requireParentalGate(sku.title, async () => {
          const res = await this.store.purchaseSku(skuKey);
          if (res.ok) {
            this.sound.playVictory();
            this.toast(res.simulated ? `QA Sandbox unlocked ${sku.title}!` : `Unlocked ${sku.title}!`);
          } else {
            this.toast(res.error);
          }
          this.renderUI();
        });
      });
    });

    container.querySelectorAll('[data-scenario]').forEach((el) => {
      el.addEventListener('click', () => {
        const sc = el.getAttribute('data-scenario');
        this.qaDrawerOpen = false;
        this.startMatch(this.mode === 'online' ? 'solo_ai' : this.mode, sc);
        this.toast(`Scenario: ${sc}`);
      });
    });
  }

  _runAction(action) {
    this.sound.unlock();
    switch (action) {
      case 'play-solo':
        this.startMatch('solo_ai');
        break;
      case 'play-split':
        this.startMatch('local_split');
        break;
      case 'open-online':
        this.modal = 'online';
        this.renderUI();
        break;
      case 'open-shop':
        this.openShop();
        break;
      case 'go-home':
        this.goHome();
        break;
      case 'toggle-mute':
        this.store.toggleMute();
        break;
      case 'open-settings':
        this.modal = 'settings';
        this.renderUI();
        break;
      case 'open-admin-login':
        this.modal = 'admin_login';
        this.renderUI();
        break;
      case 'admin-submit': {
        const u = document.getElementById('admin-user')?.value;
        const p = document.getElementById('admin-pass')?.value;
        const res = this.store.loginAdmin(u, p);
        if (res.ok) {
          this.modal = null;
          this.qaDrawerOpen = true;
          this.toast('Admin QA Sandbox Activated — All Features Unlocked!');
        } else {
          this.toast(res.error);
        }
        break;
      }
      case 'admin-logout':
        this.store.logoutAdmin();
        this.qaDrawerOpen = false;
        this.renderer.setDebugEnabled(false);
        this.toast('Switched back to standard Player account.');
        this.renderUI();
        break;
      case 'toggle-qa':
        this.qaDrawerOpen = !this.qaDrawerOpen;
        this.renderUI();
        break;
      case 'qa-toggle-unlock':
        this.store.setAdminUnlockAll(!this.store.state.adminUnlockAll);
        break;
      case 'qa-toggle-debug':
        this.renderer.setDebugEnabled(!this.renderer.debugEnabled);
        this.renderUI();
        break;
      case 'qa-add-coins':
        this.store.addCoins(500);
        this.toast('+500 QA test coins added.');
        break;
      case 'qa-reset-coins':
        this.store.resetCoins();
        this.toast('Coins reset to 120.');
        break;
      case 'qa-toggle-ads-removed':
        this.store.setAdsRemoved(!this.store.state.adsRemoved);
        break;
      case 'qa-sim-interstitial':
        this.qaDrawerOpen = false;
        this.store.maybeShowInterstitial({ forcePreview: true });
        break;
      case 'qa-sim-rewarded':
        this.qaDrawerOpen = false;
        this.store.showRewardedAd({ rewardCoins: 60, forcePreview: true });
        break;
      case 'qa-test-parental':
        this.qaDrawerOpen = false;
        this.requireParentalGate('Parental Gate Preview', () => this.toast('Parental Gate passed!'));
        break;
      case 'qa-demo-bots':
        this.qaDrawerOpen = false;
        this.startMatch('demo_ai');
        break;
      case 'ad-sim-close': {
        this.modal = null;
        const r = this._adResolve;
        this._adResolve = null;
        r?.();
        this.renderUI();
        break;
      }
      case 'close-modal':
        this.modal = null;
        this.parentalPending = null;
        this.renderUI();
        break;
      case 'pause':
        this.sim.setPaused(true);
        this.modal = 'paused';
        this.renderUI();
        break;
      case 'resume':
        this.modal = null;
        this.sim.setPaused(false);
        this.renderUI();
        break;
      case 'restart':
      case 'rematch':
        if (this.mode === 'online') {
          this.net.send({ type: 'rematch' });
        }
        this.startMatch(this.mode);
        break;
      case 'quick-match':
        this.net.quickMatch().then((res) => {
          if (!res.ok) this.toast(res.error);
          else if (res.action === 'hosting') {
            this.toast(`Waiting in Quick Match (${res.roomCode})…`);
          }
          this.renderUI();
        });
        break;
      case 'host-room':
        this.net.hostRoom().then((res) => {
          if (!res.ok) this.toast(res.error);
          this.renderUI();
        });
        break;
      case 'join-room': {
        const val = normalizeRoomCode(document.getElementById('room-join-input')?.value);
        this.net.joinRoom(val).then((res) => {
          if (!res.ok) this.toast(res.error);
          this.renderUI();
        });
        break;
      }
      case 'copy-room':
        navigator.clipboard?.writeText(this.net.roomCode).catch(() => {});
        this.toast(`Copied room code: ${this.net.roomCode}`);
        break;
      case 'copy-invite': {
        const inviteUrl = buildInviteUrl(this.net.roomCode);
        navigator.clipboard?.writeText(inviteUrl).catch(() => {});
        this.toast('Invite link copied!');
        break;
      }
      case 'share-invite': {
        const inviteUrl = buildInviteUrl(this.net.roomCode);
        if (navigator.share) {
          navigator
            .share({
              title: 'Fast Sling Puck 3D',
              text: `Join my Fast Sling Puck match! Room: ${this.net.roomCode}`,
              url: inviteUrl,
            })
            .catch(() => {});
        } else {
          navigator.clipboard?.writeText(inviteUrl).catch(() => {});
          this.toast('Invite link copied!');
        }
        break;
      }
      case 'net-cancel':
        this._prefillRoomCode = '';
        this.net.disconnect();
        this.renderUI();
        break;
      case 'parental-submit': {
        const input = document.getElementById('parental-input')?.value;
        if (this.parentalPending?.challenge.check(input)) {
          const cb = this.parentalPending.onPass;
          this.parentalPending = null;
          this.modal = null;
          this.renderUI();
          cb?.();
        } else if (this.parentalPending) {
          this.parentalPending.error = 'Incorrect answer — please try again.';
          this.renderUI();
        }
        break;
      }
      case 'watch-rewarded':
        if (GAME_CONFIG.adsEnabled || this.store.isAdmin()) {
          this.store.showRewardedAd({ rewardCoins: 60, forcePreview: !GAME_CONFIG.adsEnabled });
        } else {
          this.store.showRewardedAd({ rewardCoins: 60, forcePreview: true });
        }
        break;
      case 'restore-purchases':
        this.requireParentalGate('Restore Purchases', async () => {
          const res = await this.store.restorePurchases();
          this.toast(res.ok ? `Restored ${res.restoredCount} purchase(s).` : res.error);
        });
        break;
      case 'reset-age':
        clearStoredAgeBand();
        this.modal = 'age';
        this.renderUI();
        break;
      case 'open-privacy':
        this.requireParentalGate('Privacy Policy', () => {
          window.open(GAME_CONFIG.privacyPolicyUrl, '_blank', 'noopener,noreferrer');
        });
        break;
      default:
        break;
    }
  }
}

window.addEventListener('DOMContentLoaded', () => {
  new FastSlingApp();
});
