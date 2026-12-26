import Peer from 'peerjs';
import { GAME_CONFIG } from '../config.js';

const ROOM_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const PEER_PREFIX = 'fsp3d-room-';

export function generateRoomCode(len = GAME_CONFIG.multiplayer.roomCodeLength || 5) {
  let out = '';
  for (let i = 0; i < len; i++) {
    out += ROOM_ALPHABET[Math.floor(Math.random() * ROOM_ALPHABET.length)];
  }
  return out;
}

export function normalizeRoomCode(input) {
  return String(input || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function buildInviteUrl(roomCode) {
  const code = normalizeRoomCode(roomCode);
  if (!code || typeof window === 'undefined') return '';
  const url = new URL(window.location.href);
  url.search = '';
  url.hash = '';
  url.searchParams.set('room', code);
  return url.toString();
}

function buildPeerOptions() {
  const base = GAME_CONFIG.multiplayer.peerjs || {};
  const extraTurns = Array.isArray(GAME_CONFIG.multiplayer.turnServers)
    ? GAME_CONFIG.multiplayer.turnServers
    : [];
  return {
    ...base,
    config: {
      ...(base.config || {}),
      iceServers: [...(base.config?.iceServers || []), ...extraTurns],
    },
  };
}

/**
 * Unified multiplayer room adapter supporting:
 * 1. WebRTC DataChannel via PeerJS WSS signaling (default, zero-config, HTTPS-safe)
 * 2. Pluggable Firebase Realtime DB signaling/relay stub (drop in firebase config anytime)
 */
export class OnlineMultiplayerAdapter {
  constructor(handlers = {}) {
    this.handlers = handlers; // { onStatus, onPeerConnected, onPeerDisconnected, onMessage, onError }
    this.peer = null;
    this.conn = null;
    this.role = null; // 'host' | 'guest' | null
    this.roomCode = '';
    this.status = 'idle'; // 'idle' | 'connecting' | 'waiting' | 'connected' | 'error'
    this.rttMs = null;
    this.rxCount = 0;
    this.snapshotHz = 0;
    this._pingTimer = null;
    this._hzTimer = null;
    this._firebasePollTimer = null;
    this.activeProvider = GAME_CONFIG.multiplayer.firebase.enabled ? 'firebase_rtdb' : 'webrtc_peerjs';
  }

  _setStatus(status, detail = '') {
    this.status = status;
    this.handlers.onStatus?.({ status, detail, role: this.role, roomCode: this.roomCode });
  }

  async hostRoom(customCode = null, { silent = false } = {}) {
    this.disconnect();
    this.role = 'host';
    this.roomCode = normalizeRoomCode(customCode) || generateRoomCode();
    this._setStatus('connecting', 'Opening room...');

    if (this.activeProvider === 'firebase_rtdb') {
      return this._hostFirebase();
    }

    return new Promise((resolve) => {
      try {
        const peerId = `${PEER_PREFIX}${this.roomCode}`;
        this.peer = new Peer(peerId, buildPeerOptions());

        this.peer.on('open', () => {
          this._setStatus('waiting', `Room ${this.roomCode} ready — waiting for Player 2`);
          resolve({ ok: true, roomCode: this.roomCode, provider: 'webrtc_peerjs' });
        });

        this.peer.on('connection', (incoming) => {
          if (this.conn && this.conn.open) {
            incoming.close();
            return;
          }
          this._attachConnection(incoming);
        });

        this.peer.on('error', (err) => {
          const msg =
            err?.type === 'unavailable-id'
              ? `Room code ${this.roomCode} is already taken. Try again!`
              : `Connection error: ${err?.message || err?.type || 'network unavailable'}`;
          if (!silent) {
            this._setStatus('error', msg);
            this.handlers.onError?.(msg);
          }
          resolve({ ok: false, errorType: err?.type, error: msg });
        });
      } catch (err) {
        const msg = `Could not start WebRTC room: ${err.message}`;
        if (!silent) this._setStatus('error', msg);
        resolve({ ok: false, error: msg });
      }
    });
  }

  async joinRoom(codeInput, { silent = false, timeoutMs = 9000 } = {}) {
    const code = normalizeRoomCode(codeInput);
    if (code.length < 4) {
      return { ok: false, error: 'Enter a 4–6 character room code.' };
    }
    this.disconnect();
    this.role = 'guest';
    this.roomCode = code;
    this._setStatus('connecting', `Joining ${code}...`);

    if (this.activeProvider === 'firebase_rtdb') {
      return this._joinFirebase();
    }

    return new Promise((resolve) => {
      try {
        this.peer = new Peer(undefined, buildPeerOptions());
        let settled = false;

        const fail = (msg, errorType = '') => {
          if (settled) return;
          settled = true;
          if (!silent) {
            this._setStatus('error', msg);
            this.handlers.onError?.(msg);
          }
          resolve({ ok: false, errorType, error: msg });
        };

        this.peer.on('open', () => {
          const conn = this.peer.connect(`${PEER_PREFIX}${code}`, {
            reliable: true,
            serialization: 'json',
          });
          this._attachConnection(conn, () => {
            if (!settled) {
              settled = true;
              resolve({ ok: true, roomCode: code, provider: 'webrtc_peerjs' });
            }
          });
          setTimeout(() => {
            if (!settled) fail(`Room ${code} timed out — check the code or Wi-Fi.`, 'timeout');
          }, timeoutMs);
        });

        this.peer.on('error', (err) => {
          const msg =
            err?.type === 'peer-unavailable'
              ? `Room ${code} not found. Double-check the code.`
              : `Could not join room: ${err?.message || err?.type || 'offline'}`;
          fail(msg, err?.type);
        });
      } catch (err) {
        resolve({ ok: false, error: err.message });
      }
    });
  }

  /**
   * Quick Match across anonymous public lobby slots.
   * Tries joining an occupied slot first; if all are empty, hosts the first free slot!
   */
  async quickMatch() {
    const slots = GAME_CONFIG.multiplayer.quickMatchSlots || ['LOBBY1', 'LOBBY2', 'LOBBY3', 'LOBBY4'];
    this._setStatus('connecting', 'Finding open Quick Match player...');

    for (const slot of slots) {
      const joined = await this.joinRoom(slot, { silent: true, timeoutMs: 2800 });
      if (joined.ok) {
        return { ok: true, action: 'joined', roomCode: slot };
      }
    }

    for (const slot of slots) {
      const hosted = await this.hostRoom(slot, { silent: true });
      if (hosted.ok) {
        this._setStatus('waiting', `Quick Match slot ${slot} open — waiting for rival...`);
        return { ok: true, action: 'hosting', roomCode: slot };
      }
    }

    return this.hostRoom();
  }

  _attachConnection(conn, onOpenCb) {
    this.conn = conn;
    conn.on('open', () => {
      this._setStatus('connected', `Connected to room ${this.roomCode}`);
      this._startMetrics();
      this.handlers.onPeerConnected?.({ role: this.role, roomCode: this.roomCode });
      onOpenCb?.();
    });

    conn.on('data', (data) => {
      if (!data || typeof data !== 'object') return;
      if (data.type === 'ping') {
        this.send({ type: 'pong', ts: data.ts });
        return;
      }
      if (data.type === 'pong') {
        this.rttMs = Math.max(0, Math.round(performance.now() - data.ts));
        return;
      }
      if (data.type === 'snap') {
        this.rxCount++;
      }
      this.handlers.onMessage?.(data);
    });

    conn.on('close', () => {
      this._stopMetrics();
      this._setStatus('idle', 'Opponent disconnected');
      this.handlers.onPeerDisconnected?.();
    });

    conn.on('error', (err) => {
      this.handlers.onError?.(err?.message || 'Peer channel error');
    });
  }

  send(payload) {
    if (this.activeProvider === 'firebase_rtdb') {
      this._sendFirebase(payload);
      return;
    }
    if (this.conn && this.conn.open) {
      try {
        this.conn.send(payload);
      } catch {
        // ignore transient send error
      }
    }
  }

  _startMetrics() {
    this._stopMetrics();
    this._pingTimer = setInterval(() => {
      this.send({ type: 'ping', ts: performance.now() });
    }, 1500);
    this._hzTimer = setInterval(() => {
      this.snapshotHz = this.rxCount;
      this.rxCount = 0;
    }, 1000);
  }

  _stopMetrics() {
    if (this._pingTimer) clearInterval(this._pingTimer);
    if (this._hzTimer) clearInterval(this._hzTimer);
    this._pingTimer = null;
    this._hzTimer = null;
  }

  // --- Pluggable Firebase Realtime DB REST adapter (optional alternative to PeerJS) ---
  async _hostFirebase() {
    const { databaseURL, apiKey } = GAME_CONFIG.multiplayer.firebase;
    if (!databaseURL) {
      const msg = 'Set GAME_CONFIG.multiplayer.firebase.databaseURL to use Firebase RTDB.';
      this._setStatus('error', msg);
      return { ok: false, error: msg };
    }
    const base = `${databaseURL.replace(/\/$/, '')}/rooms/${this.roomCode}`;
    const q = apiKey ? `?auth=${encodeURIComponent(apiKey)}` : '';
    try {
      await fetch(`${base}/meta.json${q}`, {
        method: 'PUT',
        body: JSON.stringify({ createdAt: Date.now(), hostOnline: true }),
      });
      this._setStatus('waiting', `Firebase Room ${this.roomCode} ready`);
      this._startFirebasePolling(base, q, 'guestMsg');
      return { ok: true, roomCode: this.roomCode, provider: 'firebase_rtdb' };
    } catch (e) {
      const msg = `Firebase error: ${e.message}`;
      this._setStatus('error', msg);
      return { ok: false, error: msg };
    }
  }

  async _joinFirebase() {
    const { databaseURL, apiKey } = GAME_CONFIG.multiplayer.firebase;
    if (!databaseURL) {
      const msg = 'Set GAME_CONFIG.multiplayer.firebase.databaseURL to use Firebase RTDB.';
      this._setStatus('error', msg);
      return { ok: false, error: msg };
    }
    const base = `${databaseURL.replace(/\/$/, '')}/rooms/${this.roomCode}`;
    const q = apiKey ? `?auth=${encodeURIComponent(apiKey)}` : '';
    try {
      const res = await fetch(`${base}/meta.json${q}`);
      const meta = await res.json();
      if (!meta || !meta.hostOnline) {
        return { ok: false, error: `Firebase room ${this.roomCode} not found.` };
      }
      await fetch(`${base}/guestMsg.json${q}`, {
        method: 'PUT',
        body: JSON.stringify({ type: 'hello', ts: Date.now() }),
      });
      this._setStatus('connected', `Connected via Firebase to ${this.roomCode}`);
      this._startFirebasePolling(base, q, 'hostMsg');
      this.handlers.onPeerConnected?.({ role: 'guest', roomCode: this.roomCode });
      return { ok: true, roomCode: this.roomCode, provider: 'firebase_rtdb' };
    } catch (e) {
      return { ok: false, error: `Firebase error: ${e.message}` };
    }
  }

  _startFirebasePolling(base, q, channel) {
    if (this._firebasePollTimer) clearInterval(this._firebasePollTimer);
    let lastTs = 0;
    this._firebasePollTimer = setInterval(async () => {
      try {
        const res = await fetch(`${base}/${channel}.json${q}`);
        const msg = await res.json();
        if (!msg || !msg.ts || msg.ts <= lastTs) return;
        lastTs = msg.ts;
        if (this.status === 'waiting' && msg.type === 'hello') {
          this._setStatus('connected', `Player 2 joined ${this.roomCode}`);
          this.handlers.onPeerConnected?.({ role: 'host', roomCode: this.roomCode });
        } else {
          this.handlers.onMessage?.(msg);
        }
      } catch {
        // retry silently
      }
    }, 80);
  }

  _sendFirebase(payload) {
    const { databaseURL, apiKey } = GAME_CONFIG.multiplayer.firebase;
    if (!databaseURL || !this.roomCode) return;
    const channel = this.role === 'host' ? 'hostMsg' : 'guestMsg';
    const url = `${databaseURL.replace(/\/$/, '')}/rooms/${this.roomCode}/${channel}.json${apiKey ? `?auth=${encodeURIComponent(apiKey)}` : ''}`;
    fetch(url, {
      method: 'PUT',
      body: JSON.stringify({ ...payload, ts: Date.now() }),
    }).catch(() => {});
  }

  getDiagnostics() {
    return {
      provider: this.activeProvider,
      status: this.status,
      role: this.role || 'none',
      roomCode: this.roomCode || '—',
      peerId: this.peer?.id || '—',
      rttMs: this.rttMs !== null ? `${this.rttMs} ms` : '—',
      snapshotHz: `${this.snapshotHz} Hz`,
    };
  }

  disconnect() {
    this._stopMetrics();
    if (this._firebasePollTimer) {
      clearInterval(this._firebasePollTimer);
      this._firebasePollTimer = null;
    }
    try {
      this.conn?.close();
    } catch {
      // ignore
    }
    try {
      this.peer?.destroy();
    } catch {
      // ignore
    }
    this.conn = null;
    this.peer = null;
    this.role = null;
    this.rttMs = null;
    this.snapshotHz = 0;
    this._setStatus('idle', '');
  }
}
