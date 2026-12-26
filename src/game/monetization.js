import { GAME_CONFIG } from './config.js';
import { getAdComplianceParams } from './compliance.js';
import { BOARD_THEMES, PUCK_THEMES, TRAIL_THEMES } from './catalog.js';

const DEFAULT_SAVE = {
  coins: 120, // starter welcome coins so players can try unlocking soon
  adsRemoved: false,
  ownedSkus: [],
  ownedBoards: BOARD_THEMES.filter((b) => b.tier === 'free').map((b) => b.id),
  ownedPucks: PUCK_THEMES.filter((p) => p.tier === 'free').map((p) => p.id),
  ownedTrails: TRAIL_THEMES.filter((t) => t.tier === 'free').map((t) => t.id),
  trialsRemaining: {
    // Every non-free item grants 1 free trial match!
    ...Object.fromEntries(
      [...BOARD_THEMES, ...PUCK_THEMES, ...TRAIL_THEMES]
        .filter((item) => item.tier !== 'free' && item.trialable)
        .map((item) => [`${item.id}`, 1])
    ),
  },
  equippedBoard: 'moopok_classic',
  equippedPucks: 'classic_wood',
  equippedTrail: 'chalk_dust',
  matchesPlayed: 0,
  wins: 0,
  losses: 0,
  bestTimeSec: null,
  soundMuted: false,
  lastInterstitialAt: 0,
  // Admin / QA Tester sandbox state (local-only)
  adminActive: false,
  adminUnlockAll: true,
};

function cloneDefaults() {
  return JSON.parse(JSON.stringify(DEFAULT_SAVE));
}

export class MonetizationStore {
  constructor() {
    this.state = this._load();
    this.activeTrials = { board: null, pucks: null, trail: null };
    this._listeners = new Set();
    this.onAdOverlay = null; // optional UI hook for simulated ad preview
  }

  _load() {
    try {
      const raw = localStorage.getItem(GAME_CONFIG.storageKey);
      if (!raw) return cloneDefaults();
      const parsed = JSON.parse(raw);
      const base = cloneDefaults();
      return {
        ...base,
        ...parsed,
        ownedBoards: Array.from(new Set([...base.ownedBoards, ...(parsed.ownedBoards || [])])),
        ownedPucks: Array.from(new Set([...base.ownedPucks, ...(parsed.ownedPucks || [])])),
        ownedTrails: Array.from(new Set([...base.ownedTrails, ...(parsed.ownedTrails || [])])),
        trialsRemaining: { ...base.trialsRemaining, ...(parsed.trialsRemaining || {}) },
      };
    } catch {
      return cloneDefaults();
    }
  }

  _save() {
    try {
      localStorage.setItem(GAME_CONFIG.storageKey, JSON.stringify(this.state));
    } catch {
      // ignore storage quota errors
    }
    this._emit();
  }

  subscribe(fn) {
    this._listeners.add(fn);
    return () => this._listeners.delete(fn);
  }

  _emit() {
    for (const fn of this._listeners) fn(this.state);
  }

  isAdmin() {
    return Boolean(GAME_CONFIG.adminSandboxAllowed && this.state.adminActive);
  }

  hasAdminAllAccess() {
    return this.isAdmin() && this.state.adminUnlockAll;
  }

  loginAdmin(username, passcode) {
    if (!GAME_CONFIG.adminSandboxAllowed) {
      return { ok: false, error: 'QA Admin mode is disabled in this production build.' };
    }
    const u = String(username || '').trim().toLowerCase();
    const p = String(passcode || '').trim();
    if (u === GAME_CONFIG.adminAccount.username.toLowerCase() && p === GAME_CONFIG.adminAccount.passcodeCheck) {
      this.state.adminActive = true;
      this.state.adminUnlockAll = true;
      this._save();
      return { ok: true };
    }
    return { ok: false, error: 'Invalid tester username or passcode.' };
  }

  logoutAdmin() {
    this.state.adminActive = false;
    this.activeTrials = { board: null, pucks: null, trail: null };
    // Ensure equipped items fall back to genuinely owned items
    if (!this.ownsItem('board', this.state.equippedBoard)) this.state.equippedBoard = 'moopok_classic';
    if (!this.ownsItem('pucks', this.state.equippedPucks)) this.state.equippedPucks = 'classic_wood';
    if (!this.ownsItem('trail', this.state.equippedTrail)) this.state.equippedTrail = 'chalk_dust';
    this._save();
  }

  setAdminUnlockAll(flag) {
    if (!this.isAdmin()) return;
    this.state.adminUnlockAll = Boolean(flag);
    this._save();
  }

  ownsItem(category, id) {
    if (this.hasAdminAllAccess()) return true;
    const list = this._getCatalog(category);
    const item = list.find((x) => x.id === id);
    if (!item) return false;
    if (item.tier === 'free') return true;
    if (item.skuId && this.state.ownedSkus.includes(item.skuId)) return true;
    if (category === 'board') return this.state.ownedBoards.includes(id);
    if (category === 'pucks') return this.state.ownedPucks.includes(id);
    if (category === 'trail') return this.state.ownedTrails.includes(id);
    return false;
  }

  getTrialsLeft(id) {
    return Number(this.state.trialsRemaining[id] || 0);
  }

  _getCatalog(category) {
    if (category === 'board') return BOARD_THEMES;
    if (category === 'pucks') return PUCK_THEMES;
    return TRAIL_THEMES;
  }

  getEquipped(category) {
    if (category === 'board') return this.activeTrials.board || this.state.equippedBoard;
    if (category === 'pucks') return this.activeTrials.pucks || this.state.equippedPucks;
    return this.activeTrials.trail || this.state.equippedTrail;
  }

  equipItem(category, id) {
    if (!this.ownsItem(category, id)) return { ok: false, reason: 'locked' };
    this.activeTrials[category] = null;
    if (category === 'board') this.state.equippedBoard = id;
    else if (category === 'pucks') this.state.equippedPucks = id;
    else this.state.equippedTrail = id;
    this._save();
    return { ok: true };
  }

  startTrial(category, id) {
    if (this.ownsItem(category, id)) return this.equipItem(category, id);
    const left = this.getTrialsLeft(id);
    if (left <= 0) return { ok: false, reason: 'no_trials' };
    this.state.trialsRemaining[id] = left - 1;
    this.activeTrials[category] = id;
    this._save();
    return { ok: true, trial: true };
  }

  clearActiveTrialsAfterMatch() {
    let changed = false;
    for (const k of ['board', 'pucks', 'trail']) {
      if (this.activeTrials[k]) {
        this.activeTrials[k] = null;
        changed = true;
      }
    }
    if (changed) this._emit();
  }

  buyWithCoins(category, id) {
    const item = this._getCatalog(category).find((x) => x.id === id);
    if (!item || item.tier !== 'coins') return { ok: false, error: 'Item is not sold for coins.' };
    if (this.ownsItem(category, id)) return { ok: true, alreadyOwned: true };
    if (this.state.coins < item.coinCost) {
      return { ok: false, error: `Need ${item.coinCost - this.state.coins} more coins.` };
    }
    this.state.coins -= item.coinCost;
    if (category === 'board') this.state.ownedBoards.push(id);
    else if (category === 'pucks') this.state.ownedPucks.push(id);
    else this.state.ownedTrails.push(id);
    this._save();
    this.equipItem(category, id);
    return { ok: true };
  }

  addCoins(amount) {
    this.state.coins = Math.max(0, Math.floor(this.state.coins + amount));
    this._save();
  }

  resetCoins() {
    this.state.coins = 120;
    this._save();
  }

  toggleMute() {
    this.state.soundMuted = !this.state.soundMuted;
    this._save();
    return this.state.soundMuted;
  }

  recordMatchResult({ won, durationSec, mode }) {
    this.state.matchesPlayed += 1;
    let rewardCoins = mode === 'solo_ai' ? (won ? 45 : 15) : 35;
    if (won) {
      this.state.wins += 1;
      if (this.state.bestTimeSec === null || durationSec < this.state.bestTimeSec) {
        this.state.bestTimeSec = Number(durationSec.toFixed(1));
      }
    } else if (mode === 'solo_ai' || mode === 'online') {
      this.state.losses += 1;
    }
    this.state.coins += rewardCoins;
    this._save();
    return rewardCoins;
  }

  /**
   * Real-money SKU purchase stub.
   * Gated behind Parental Gate in UI + billingEnabled flag (or Admin Sandbox preview).
   */
  async purchaseSku(skuKey) {
    const sku = GAME_CONFIG.skus[skuKey];
    if (!sku) return { ok: false, error: 'Unknown SKU.' };

    if (!GAME_CONFIG.billingEnabled && !this.isAdmin()) {
      return {
        ok: false,
        disabled: true,
        error: 'Real-money purchases are currently OFF (awaiting Play Billing approval). Try the FREE trial match or unlock coin themes!',
      };
    }

    // Admin QA Sandbox or billingSandboxMode simulated fulfillment
    if (sku.id === 'remove_ads') {
      this.state.adsRemoved = true;
      if (!this.state.ownedSkus.includes('remove_ads')) this.state.ownedSkus.push('remove_ads');
    } else if (sku.id === 'pro_boards_pack') {
      if (!this.state.ownedSkus.includes('pro_boards_pack')) this.state.ownedSkus.push('pro_boards_pack');
    } else if (sku.id === 'coin_pack_small') {
      this.state.coins += sku.coins || 500;
    }
    this._save();
    return { ok: true, simulated: !GAME_CONFIG.billingEnabled || GAME_CONFIG.billingSandboxMode };
  }

  async restorePurchases() {
    if (!GAME_CONFIG.billingEnabled && !this.isAdmin()) {
      return {
        ok: false,
        error: 'No live Play Store billing connected yet. Local unlocks and coins are always preserved on this device.',
      };
    }
    this._emit();
    return { ok: true, restoredCount: this.state.ownedSkus.length };
  }

  setAdsRemoved(val) {
    this.state.adsRemoved = Boolean(val);
    this._save();
  }

  /**
   * Interstitial ad hook — strictly between matches, never mid-gameplay.
   * Zero external ad scripts load while GAME_CONFIG.adsEnabled === false.
   */
  async maybeShowInterstitial({ forcePreview = false } = {}) {
    const compliance = getAdComplianceParams();
    if (!forcePreview) {
      if (this.state.adsRemoved || this.hasAdminAllAccess()) return { shown: false, reason: 'ads_removed' };
      if (!GAME_CONFIG.adsEnabled || GAME_CONFIG.adProvider === 'none') {
        return { shown: false, reason: 'ads_disabled' };
      }
      if (this.state.matchesPlayed < GAME_CONFIG.interstitialMinMatch) {
        return { shown: false, reason: 'min_match' };
      }
      const nowSec = Date.now() / 1000;
      if (nowSec - this.state.lastInterstitialAt < GAME_CONFIG.interstitialCooldownSec) {
        return { shown: false, reason: 'cooldown' };
      }
    }

    if (forcePreview || GAME_CONFIG.adsTestMode) {
      if (typeof this.onAdOverlay === 'function') {
        await this.onAdOverlay({ kind: 'interstitial', compliance });
      }
      this.state.lastInterstitialAt = Date.now() / 1000;
      this._save();
      return { shown: true, simulated: true, compliance };
    }

    // Production adapter placeholder:
    // - Android: @capacitor-community/admob
    // - Web: window.adBreak (AdSense H5 Games Ads)
    return { shown: false, reason: 'adapter_pending', compliance };
  }

  /**
   * Opt-in rewarded ad hook (player taps button for bonus coins).
   */
  async showRewardedAd({ rewardCoins = 60, forcePreview = false } = {}) {
    const compliance = getAdComplianceParams();
    if (!forcePreview && (!GAME_CONFIG.adsEnabled || GAME_CONFIG.adProvider === 'none')) {
      return { rewarded: false, reason: 'ads_disabled', compliance };
    }
    if (forcePreview || GAME_CONFIG.adsTestMode) {
      if (typeof this.onAdOverlay === 'function') {
        await this.onAdOverlay({ kind: 'rewarded', rewardCoins, compliance });
      }
      this.addCoins(rewardCoins);
      return { rewarded: true, simulated: true, rewardCoins, compliance };
    }
    return { rewarded: false, reason: 'adapter_pending', compliance };
  }
}
