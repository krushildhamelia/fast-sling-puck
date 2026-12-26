/**
 * Central feature-flag configuration for Fast Sling Puck 3D.
 * ALL monetization and external ad scripts remain OFF until explicitly approved.
 */
export const GAME_CONFIG = {
  appName: 'Fast Sling Puck 3D',
  appVersion: '1.0.0',
  storageKey: 'fast_sling_puck_save_v1',

  // --- Monetization & Ads (ALL OFF BY DEFAULT) ---
  adsEnabled: false,
  adProvider: 'none', // 'none' | 'admob' | 'adsense_h5'
  adsTestMode: true,
  forceChildSafeAds: true,
  interstitialCooldownSec: 120,
  interstitialMinMatch: 2,

  // --- Google Play / Store Billing (OFF BY DEFAULT) ---
  billingEnabled: false,
  billingSandboxMode: true,

  // --- Public placeholder IDs (replace only after approval) ---
  adsenseClientId: 'ca-pub-XXXXXXXXXXXXXXXX',
  admob: {
    androidAppId: 'ca-app-pub-XXXXXXXXXXXXXXXX~YYYYYYYYYY',
    interstitialUnitId: 'ca-app-pub-XXXXXXXXXXXXXXXX/1111111111',
    rewardedUnitId: 'ca-app-pub-XXXXXXXXXXXXXXXX/2222222222',
  },

  // --- Store SKUs ---
  skus: {
    removeAds: {
      id: 'remove_ads',
      title: 'Remove Ads',
      priceLabel: '$2.99',
      type: 'non_consumable',
      description: 'Permanently removes between-match interstitial ads.',
    },
    proBoardsPack: {
      id: 'pro_boards_pack',
      title: 'Master Artisans Pack',
      priceLabel: '$3.99',
      type: 'non_consumable',
      description: 'Unlocks Pro Slate & Kyoto Hinoki 3D boards, Brass & Crimson Jade pucks, and Glacier Comet trail.',
    },
    coinPackSmall: {
      id: 'coin_pack_small',
      title: '500 Wood Coins',
      priceLabel: '$1.99',
      type: 'consumable',
      coins: 500,
      description: 'Instantly add 500 earned-style coins to unlock boards and pucks.',
    },
  },

  // --- Local-only QA / Admin Tester Sandbox ---
  // Set adminSandboxAllowed: false before final Play Store production release.
  adminSandboxAllowed: true,
  adminAccount: {
    username: 'admin',
    passcodeHint: 'SLING-QA-2026',
    // Simple SHA-256 hex digest of "SLING-QA-2026" is verified locally (fallback hash check for non-secure contexts)
    passcodeCheck: 'SLING-QA-2026',
    displayLabel: 'Admin Tester (Local QA)',
  },

  // --- Optional Online Multiplayer Relay Configuration ---
  // By default, WebRTC room codes work zero-config via PeerJS public WSS signaling.
  // Supply your own Firebase Realtime DB or custom PeerJS/TURN config anytime.
  multiplayer: {
    provider: 'webrtc_peerjs', // 'webrtc_peerjs' | 'firebase_rtdb'
    snapshotHz: 25,
    roomCodeLength: 5,
    quickMatchSlots: ['LOBBY1', 'LOBBY2', 'LOBBY3', 'LOBBY4'],
    firebase: {
      enabled: false,
      databaseURL: '', // e.g. 'https://your-project-default-rtdb.firebaseio.com'
      apiKey: '',
    },
    // Optional TURN relays for strict cellular/corporate NATs (e.g. Cloudflare Calls or Metered.ca).
    // Example entry: { urls: 'turn:relay.example.com:3478', username: '...', credential: '...' }
    turnServers: [],
    peerjs: {
      // Uses PeerJS cloud WSS broker when host is omitted.
      debug: 0,
      config: {
        iceServers: [
          { urls: 'stun:stun.l.google.com:19302' },
          { urls: 'stun:stun1.l.google.com:19302' },
        ],
      },
    },
  },

  privacyPolicyUrl: 'https://krushildhamelia.github.io/fast-sling-puck/#privacy',
  repoUrl: 'https://github.com/krushildhamelia/fast-sling-puck',
};
