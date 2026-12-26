import { GAME_CONFIG } from './config.js';

const AGE_KEY = 'fast_sling_puck_age_band_v1';

/**
 * Valid age bands stored strictly on device only.
 * Unknown/unset always fails safe to 'under13'.
 */
export const AGE_BANDS = {
  UNDER_13: 'under13',
  TEEN: 'teen13_17',
  ADULT: 'adult18',
};

export function getStoredAgeBand() {
  try {
    const val = localStorage.getItem(AGE_KEY);
    if (val === AGE_BANDS.UNDER_13 || val === AGE_BANDS.TEEN || val === AGE_BANDS.ADULT) {
      return val;
    }
  } catch {
    // ignore storage errors
  }
  return null;
}

export function setStoredAgeBand(band) {
  if (!Object.values(AGE_BANDS).includes(band)) return;
  try {
    localStorage.setItem(AGE_KEY, band);
  } catch {
    // ignore storage errors
  }
}

export function clearStoredAgeBand() {
  try {
    localStorage.removeItem(AGE_KEY);
  } catch {
    // ignore
  }
}

export function needsAgeScreen() {
  return getStoredAgeBand() === null;
}

/**
 * COPPA / GDPR-K / PIPEDA / Google Play Families safe ad parameters.
 * Always fails safe to under13 when unset or when forceChildSafeAds is enabled.
 */
export function getAdComplianceParams() {
  const band = getStoredAgeBand() || AGE_BANDS.UNDER_13;
  const strict = GAME_CONFIG.forceChildSafeAds || band === AGE_BANDS.UNDER_13 || band === AGE_BANDS.TEEN;

  return {
    ageBand: band,
    tagForChildDirectedTreatment: strict || band === AGE_BANDS.UNDER_13, // COPPA / TFCD
    tagForUnderAgeOfConsent: strict || band === AGE_BANDS.TEEN, // GDPR-K / TFUA
    maxAdContentRating: strict ? 'G' : 'PG',
    nonPersonalizedAdsOnly: true, // npa: 1 across all bands for safe family play
    npa: 1,
  };
}

/**
 * Generates a randomized arithmetic Parental Gate challenge required before:
 * - real-money purchases / Remove Ads / Restore Purchases
 * - external links (privacy policy, Amazon reference, repo)
 */
export function createParentalGateChallenge() {
  const a = 4 + Math.floor(Math.random() * 8); // 4..11
  const b = 3 + Math.floor(Math.random() * 7); // 3..9
  const op = Math.random() < 0.5 ? '+' : '×';
  const answer = op === '+' ? a + b : a * b;
  const question = `What is ${a} ${op} ${b}?`;
  return {
    question,
    answer,
    check(input) {
      const parsed = Number.parseInt(String(input).trim(), 10);
      return Number.isFinite(parsed) && parsed === answer;
    },
  };
}

/**
 * Safe preset emotes only (zero free-text chat, zero voice chat, zero public profiles).
 */
export const SAFE_EMOTES = [
  { id: 'gg', label: 'GG!', icon: '🤝' },
  { id: 'nice', label: 'Nice shot!', icon: '🎯' },
  { id: 'whoa', label: 'Whoa!', icon: '⚡' },
  { id: 'fast', label: 'So fast!', icon: '💨' },
  { id: 'rematch', label: 'Rematch?', icon: '🔄' },
  { id: 'glhf', label: 'Have fun!', icon: '✨' },
];
