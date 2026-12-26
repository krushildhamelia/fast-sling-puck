# Fast Sling Puck 3D

A tactile, fast-paced 3D tabletop slingshot puck game inspired by the classic moopok Fast Sling Puck board — built with **Three.js**, **fixed-timestep sub-stepped physics**, **WebRTC peer-to-peer room-code multiplayer**, **live 3D board themes & freebies**, **all-ages compliance**, and **Capacitor Android packaging**.

- **Live Web App:** https://krushildhamelia.github.io/fast-sling-puck/
- **Release Guide:** [RELEASING.md](./RELEASING.md)
- **Compliance & Monetization:** [COMPLIANCE_AND_MONETIZATION.md](./COMPLIANCE_AND_MONETIZATION.md)
- **Multiplayer Relay Notes:** [src/game/net/RELAY_NOTES.md](./src/game/net/RELAY_NOTES.md)

## Play Modes

- **Solo vs Smart AI** — 3 difficulty tiers (`Chill`, `Rival`, `Turbo`) where the AI visibly pulls back the elastic cord and aims through the gate.
- **Split 2-Player (Same Device)** — Symmetrical overhead camera, Player 2 UI rotated 180°, independent simultaneous `pointerId` multi-touch so both players sling rapidly at the exact same time.
- **Online / Same Wi-Fi Room Codes** — 4–6 character anonymous room codes powered by **zero-config WebRTC DataChannel (PeerJS WSS + STUN)** with host-authoritative physics and **25 Hz** state snapshots. Includes a pluggable **Firebase Realtime Database** adapter in `src/game/config.js`.
- **All-Ages Safe Emotes Only** — Zero free-text chat, voice chat, or public profiles. Preset safe emotes only (`GG!`, `Nice shot!`, `Whoa!`, `So fast!`, `Rematch?`, `Have fun!`).

## Controls & Gestures

- **Elastic Slingshot Pull:** Touch/click any puck on your side and drag back behind the braided elastic cord to stretch it with a live dotted bounce/gate-alignment preview, then release to **SNAP** launch.
- **Quick Flick Assist:** Swipe/flick a puck forward toward the gate for instant rapid shots.
- **Reposition / Clear Blockers:** Drag any puck sideways/forward in front of the band to line up angles or clear a jammed gate.

## 3D Boards, Freebies & Store

Every board, puck set, and trail previews **live on the single WebGL 3D board**:
- **6 3D Boards:** Classic Moopok Birch (`FREEBIE`), Sunlit Picnic Pine (`FREEBIE`), Midnight Walnut (`180 coins`), Glacier Hockey Rink (`320 coins`), Tournament Slate Pro (`PRO PACK` — 1 free trial), Kyoto Hinoki (`PRO PACK` — 1 free trial).
- **6 Puck Sets:** Moopok Cream & Walnut (`FREEBIE`), Coral & Cobalt (`FREEBIE`), Emerald & Amber (`140 coins`), Ivory & Obsidian (`240 coins`), Brass & Titanium (`PRO PACK` — 1 free trial), Lacquer Crimson & Jade (`PRO PACK` — 1 free trial).
- **4 Trail FX:** Pure Wood (`FREEBIE`), Air Chalk (`FREEBIE`), Golden Streak (`160 coins`), Glacier Comet (`PRO PACK` — 1 free trial).

## Admin / QA Tester Sandbox

For testing all themes, compliance flows, and physics scenarios locally:
1. Open **Settings (⚙) → Admin QA Sign-In**.
2. Sign in with `admin` / `SLING-QA-2026` (configured in `src/game/config.js`; set `adminSandboxAllowed: false` before final Play Store production release).
3. Use the floating **🛠 QA Lab** drawer to unlock/lock all boards & themes, grant/reset coins, toggle `adsRemoved`, preview COPPA/GDPR-K simulated ads, test the Parental Gate, enable **3D Debug Velocity Vectors**, inspect live WebRTC diagnostics, or jump straight into `Match Point`, `Gate Jam Test`, `Chaos Rally`, or `Bot vs Bot Live Demo`.

## Local Development

```bash
npm install
npm run test:physics   # Deterministic physics & gate-clearance invariants
npm run dev            # Local Vite dev server
npm run build          # Self-contained single-file bundle in dist/index.html
```

## GitHub Actions Workflows

- `pages.yml` — Runs physics tests, builds `dist/index.html`, and auto-deploys to GitHub Pages on every push to `main`.
- `build-apk.yml` — Manual or callable Android APK build (signed release when keystore secrets exist; installable debug APK fallback out of the box).
- `bump-and-release.yml` — Manual semver bump across `package.json` and `android/app/build.gradle`, tags `vX.Y.Z`, creates a GitHub Release, and chains `build-apk.yml`.

## Quick Commit & Push

```bash
git add -A
git commit -m "feat: describe change"
git push origin main
```
