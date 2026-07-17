# Blast Radius

A 2-player top-down arena duel with real netcode: authoritative 30 Hz server, client-side prediction, server reconciliation, and 100 ms snapshot interpolation - playable and smooth at 200 ms simulated ping.

## Run it

    pnpm install
    pnpm dev:server   # terminal 1 → ws://localhost:8080
    pnpm dev:client   # terminal 2 → http://localhost:5173

Open two browser windows, Create Room in one, Join with the code in the other.
Or hit **Practice vs Bot** and play solo.

Production build: `pnpm build && pnpm start` - one Node process serves the built client and the WebSocket endpoint on `PORT` (default 8080).

## The lag lab

In-game, press `` ` `` for the debug overlay, then:

- `1` - artificial lag off
- `2` - 100 ms round-trip
- `3` - 200 ms round-trip + 40 ms jitter + 2% loss

Watch the overlay: your own movement never lags (prediction), the `correction` readout stays near zero while free-moving (reconciliation agrees with the server), and the enemy ship stays smooth (interpolation).
The red border flash marks any reconciliation correction over one pixel.

## Architecture

    packages/shared   pure deterministic sim (step, state, protocol) - runs on BOTH sides
    packages/server   rooms, fixed-timestep tick loop, snapshots, bot, lobby
    packages/client   prediction, reconciliation, interpolation, canvas renderer

Clients send sequence-numbered inputs (bundled ×3 against loss); the server consumes one per tick, steps the shared sim, and broadcasts 15 Hz snapshots with per-player `lastProcessedSeq`.
Clients replay unacknowledged inputs on top of each snapshot; divergence is smoothed over ~100 ms.
Disconnects pause the match for up to 30 s (token rejoin), then forfeit.

Tests: `pnpm test` - sim determinism, movement/combat, room input queueing, prediction/reconciliation, interpolation, lobby, websocket app, end-to-end.

## Next phases (separate specs)

1. Web deploy: Fly.io/Railway, WSS behind TLS, custom domain.
2. Play Store: Capacitor wrap of `packages/client`, store assets, signing.
3. ML bot: swap `bot.ts` think() for a learned policy - the input pipeline is already identical to a human's.
