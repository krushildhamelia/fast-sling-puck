# Multiplayer Relay, Invite Links & Firebase Setup Notes

Fast Sling Puck 3D ships with **zero-config WebRTC DataChannel multiplayer** enabled by default via PeerJS public WSS signaling + Google STUN servers. That works out of the box on **GitHub Pages (HTTPS)** and **Android Capacitor WebView** with zero backend deployment and no mixed-content errors.

## Features Built In

- **Room Codes + One-Tap Invite Links (`?room=CODE`)**: Share the URL directly; tapping it opens the app, completes the Neutral Age Screen if needed, pre-fills the code, and connects automatically.
- **Quick Match Lobby**: Tries joining anonymous public slots (`LOBBY1`–`LOBBY4` in `GAME_CONFIG.multiplayer.quickMatchSlots`), or opens the first free slot to wait for the next player.
- **Explicit Token Grab Tracking**: Guest pointer grabs include explicit `token` and `puckId` fields so rapid multi-touch inputs stay isolated on the host.
- **Guest Event Reconstruction**: `applySnapshot()` detects countdown ticks, `sling` snaps, `gate_cross` passes, phase changes, and `gameover` transitions so guests get matching audio, gate flashes, particles, coin rewards, and modals.

## Optional: Add TURN Relay Servers (Mobile / Strict NATs)

Add your TURN relay credentials (e.g., Cloudflare Calls or Metered.ca) to `src/game/config.js`:

```js
multiplayer: {
  turnServers: [
    {
      urls: 'turn:relay.example.com:3478',
      username: 'your-turn-user',
      credential: 'your-turn-credential',
    },
  ],
}
```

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
4. For production ultra-low latency (<25ms) behind strict cellular NATs, pair WebRTC with a **TURN server** or host a tiny **PartyKit / Cloudflare Worker / Google Cloud Run WebSocket relay**.
5. For Vercel: Vercel serverless functions are stateless HTTP and do not hold long-lived WebSockets, so use **WebRTC + Vercel Edge signaling endpoint** or **Firebase RTDB / PartyKit / Cloud Run** for real-time 25 Hz puck relays.
