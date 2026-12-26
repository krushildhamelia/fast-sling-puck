# Compliance & Monetization Guide

> **Note:** This document provides engineering guidance only and is **not legal advice**. Review requirements with qualified counsel before publishing to app stores or enabling real-money billing.

See also: [README.md](./README.md) and [RELEASING.md](./RELEASING.md).

## Current Default State (Safe Review Mode)

All external monetization is **OFF by default** inside [`src/game/config.js`](./src/game/config.js):
- `adsEnabled: false`
- `adProvider: 'none'`
- `adsTestMode: true`
- `forceChildSafeAds: true`
- `billingEnabled: false`
- Zero third-party ad or tracking scripts load on the page.

## Ad Platform Split: Android vs. Web

- **Android / Google Play Store:** Must use **Google AdMob** (`@capacitor-community/admob`). Never embed standard AdSense inside a native WebView.
- **Web / GitHub Pages:** Use **AdSense H5 Games Ads** (`window.adBreak`) once approved.

## 4-Layer Child-Safety Defense (All-Ages Friendly)

1. **Neutral Age Screen (`src/game/compliance.js`):** Equal-sized `Under 13`, `13–17`, `18+` buttons with zero nudging, stored locally on the device only.
2. **Fail-Safe Ad Compliance Flags (`getAdComplianceParams()`):** Always defaults to `under13` if unset and emits:
   - `tagForChildDirectedTreatment: true` (COPPA / TFCD)
   - `tagForUnderAgeOfConsent: true` (GDPR-K / TFUA)
   - `maxAdContentRating: 'G'`
   - `nonPersonalizedAdsOnly: true` (`npa: 1`)
3. **AdMob / AdSense Console Blocking:** After approval, cap ad content rating at **`G`** and block sensitive categories (gambling, dating, alcohol, weapons, mature games, politics, etc.).
4. **All-Ages UX & Multiplayer Rules:**
   - **No free-text chat, voice chat, or public profiles.**
   - **Preset safe emotes only** (`GG!`, `Nice shot!`, `Whoa!`, `So fast!`, `Rematch?`, `Have fun!`).
   - Interstitials strictly **between matches** (never mid-gameplay), honoring `!adsRemoved` and `interstitialCooldownSec`.
   - Rewarded ads strictly **opt-in** for bonus Wood Coins.
   - **Parental Gate** (randomized arithmetic prompt) required before real-money SKUs, `Remove Ads`, `Restore Purchases`, and external links.

## Regulatory Summary

- **COPPA (US):** Local-only age screen, no personal data collected from children under 13, `TFCD` flag, non-personalized ads only.
- **GDPR-K (EU/UK):** `TFUA` flag, no behavioral profiling, no cross-app identifiers.
- **PIPEDA (Canada):** Clear plain-language privacy notice, data minimization (zero server-side accounts required).
- **Google Play Families Policy:** Family-safe `G`-rated ads, verified ad SDKs only, Parental Gate before purchases/links, neutral age screen.

## Store SKUs & Earned-Currency Fairness

- **Freebies immediately playable:** 2 boards (`Classic Moopok Birch`, `Sunlit Picnic Pine`), 2 puck sets (`Moopok Cream & Walnut`, `Coral & Cobalt`), 2 trails (`Pure Wood`, `Air Chalk`).
- **Always earnable free with Wood Coins:** `Midnight Walnut`, `Glacier Hockey Rink`, `Emerald & Amber`, `Ivory & Obsidian`, `Golden Streak`.
- **Premium pack (`pro_boards_pack`):** Includes 1 **free trial match** per item before purchase.
- **Non-consumable `remove_ads`:** Permanently disables interstitial ads + protected by **Restore Purchases** button behind Parental Gate.
- **Admin QA Sandbox:** Local-only testing account (`admin` / `SLING-QA-2026`). **Flip `adminSandboxAllowed: false` before final Play Store production upload.**

## Post-Approval Activation Playbook

1. Install `@capacitor-community/admob` (and Play Billing plugin) and run `npx cap sync android`.
2. Add your AdMob App ID to `android/app/src/main/AndroidManifest.xml` (or approved H5 script to `index.html`).
3. Populate public IDs in `src/game/config.js`, set `adsEnabled: true` & `adProvider`, keep `adsTestMode: true` and `forceChildSafeAds: true` during QA.
4. Set `maxAdContentRating = G` and block sensitive categories in AdMob/AdSense Console.
5. Verify test ads on physical devices (never click live ads), flip `adsTestMode: false`, and run **Bump Version & Release**.
6. Publish your hosted Privacy Policy URL and complete Play Console **Data safety** & **Ads** forms.
