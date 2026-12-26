# Multiplayer Relay & Firebase Setup Notes

Fast Sling Puck 3D ships with **zero-config WebRTC DataChannel multiplayer** enabled by default via PeerJS public WSS signaling + Google STUN servers. That works out of the box on **GitHub Pages (HTTPS)** and **Android Capacitor WebView** with zero backend deployment and no mixed-content errors.

## Optional: Switch to Firebase Realtime Database

If you want persistent room discovery backed by your own free Firebase project:

1. Create a Firebase project (Spark no-cost plan) and enable **Realtime Database**.
2. Set database rules for anonymous room codes (no free-text chat, ephemeral room TTL).
3. Open `src/game/config.js` and update:
   ```js
   multiplayer: {
     provider: 'firebase_rtdb',
     firebase: {
       enabled: true,
       databaseURL: 'https://YOUR-PROJECT-default-rtdb.firebaseio.com',
       apiKey: '',
     },
   }
   ```
4. For production ultra-low latency (<25ms) behind strict cellular NATs, pair WebRTC with a **TURN server** (e.g., Metered / Cloudflare Calls) or host a tiny **PartyKit / Cloudflare Worker / Google Cloud Run WebSocket relay**.
5. For Vercel: Vercel serverless functions are stateless HTTP and do not hold long-lived WebSockets, so use **WebRTC + Vercel Edge signaling endpoint** or **Firebase RTDB / PartyKit / Cloud Run** for real-time 25 Hz puck relays.
