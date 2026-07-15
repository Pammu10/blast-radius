# Blast Radius — 2-Player Arena Duel with Real Netcode

**Date:** 2026-07-15
**Status:** Approved design, pending implementation plan

## Goal

A tiny but real multiplayer game: two players in a top-down arena duel, synced over
WebSockets with the full server-authoritative netcode stack — fixed-timestep server tick
loop as the source of truth, client-side prediction, server reconciliation, and snapshot
interpolation — so movement feels instant even at 200ms ping.

**V1 finish line:** fully playable on localhost/LAN, structured so a live web deploy is a
config step and an Android (Capacitor) wrap needs no rewrite. Live deployment and Play
Store packaging are separate follow-up phases with their own specs.

## Decisions Made

| Question | Decision |
|---|---|
| Game type | Top-down arena duel (move, aim, shoot, dodge) |
| Stack | TypeScript everywhere: Node.js + `ws` server, Vite + canvas client, shared sim package |
| Netcode model | Server-authoritative + client prediction/reconciliation (not lockstep/rollback) |
| Matchmaking | Room codes (create → share code → join). No accounts. |
| AI | Rule-based server-side bot as second player for practice/solo; ML policy is a future swap-in |
| V1 scope | Game + netcode, deploy-ready; actual deployment is phase 2 |

## Game Design

- **Arena:** one fixed rectangular arena (~1600×900 logical units) with 4–6 static
  rectangular obstacles blocking movement and projectiles. One hardcoded map.
- **Movement:** 8-directional, velocity-based with light acceleration/friction.
  Keyboard (WASD/arrows) on desktop; virtual joystick on touch — touch controls are v1,
  not an afterthought, because of the Play Store goal.
- **Combat:** on desktop, aim with the mouse and fire with click/hold; on touch, a right
  virtual stick aims, and pushing it past ~60% deflection fires (twin-stick convention).
  Projectiles travel in a straight line at fixed speed, ~3 shots/sec cooldown. Fired with local muzzle-flash
  prediction, but hits are decided only by the server.
- **Health & rounds:** 3 HP, 1 damage per hit. Death ends the round; players reset to
  opposite corners after a 2s countdown. First to 5 round wins takes the match; the room
  then shows a rematch screen.
- **Bot:** fills the second slot in practice mode. Seeks line-of-sight, strafes, shoots
  with randomized aim error. Submits `InputCommand`s through the same input pipeline as a
  real client, so it exercises the netcode and can later be replaced by an ML policy.
- **Rendering:** HTML5 canvas 2D, simple shapes plus juice (screen shake, hit flash,
  trails). No sprite-art dependency.

## Architecture

pnpm monorepo, three packages:

```
multiplayer/
├── packages/
│   ├── shared/     # THE simulation. Pure, deterministic, zero-dependency TS
│   │   ├── sim.ts        # step(state, inputsByPlayer, tick) -> state
│   │   ├── state.ts      # GameState, PlayerState, Projectile + serialization
│   │   ├── input.ts      # InputCommand {seq, tick, buttons, aimAngle, fire}
│   │   ├── constants.ts  # tick rate, speeds, arena + obstacle layout
│   │   └── protocol.ts   # all client<->server messages as discriminated unions
│   ├── server/     # Node 22 + ws
│   │   ├── index.ts      # HTTP server + WS upgrade; also serves built client statics
│   │   ├── room.ts       # 2 slots, 30Hz tick loop, per-player input queues, snapshots
│   │   ├── lobby.ts      # room-code create/join, collision-checked codes
│   │   └── bot.ts        # rule-based bot emitting InputCommands into a room slot
│   └── client/     # Vite + TS, no framework
│       ├── net.ts        # WS client, input send, snapshot receive, fake-lag shim
│       ├── predict.ts    # prediction + reconciliation (pending-input replay)
│       ├── interp.ts     # remote-entity interpolation buffer (~100ms behind)
│       ├── render.ts     # canvas draw + debug overlay
│       ├── controls.ts   # keyboard + virtual joystick
│       └── screens.ts    # menu / lobby / game / rematch
```

**Load-bearing boundaries:**

- `shared/sim.ts` is a **pure function**: no `Date.now()`, no unseeded randomness, no DOM
  or Node APIs. Server calls it to advance truth; client calls the same function to
  predict. Any client/server divergence is therefore a unit-testable bug.
- The server is authoritative for everything gameplay: positions, hits, damage, deaths,
  wins. Clients send only raw inputs, never outcomes.
- The server serves the built client's static files: one Node process, one port, so
  hosting/WSS in phase 2 is configuration, not code.

**Timing:**

- Server: fixed-timestep **30 Hz** tick loop; catch-up capped at 5 ticks per wake
  (discard lost time beyond that — no spiral of death).
- Client: renders at display rate via `requestAnimationFrame`; samples and sends input at
  30 Hz aligned to server ticks.
- Snapshots: **15 Hz** (every 2nd tick), full state — delta compression is YAGNI at
  2 players + a handful of projectiles.

## Protocol & Data Flow

All messages are JSON over a single WebSocket, typed in `shared/protocol.ts`.
Binary encoding is a possible later optimization, not v1.

**Client → server**

- `create_room {vsBot}` / `join_room {code}`
- `input {seq, tick, buttons, aimAngle, fire}` at 30 Hz, with the last few inputs bundled
  redundantly in each packet so one late/dropped message doesn't stall the server.

**Server → client**

- `room_created {code}`, `joined {playerId, roomState}`, `opponent_joined`,
  `opponent_left`
- `snapshot {serverTick, lastProcessedSeq: {playerId: seq}, state}` at 15 Hz
- `round_over`, `match_over` (explicit events for trivial UI, though derivable from state)

**Core loop**

1. Client samples input for its tick, stamps `seq`, applies it immediately to its local
   predicted state via `sim.step()` (prediction — zero perceived latency), stores it in a
   pending-input ring buffer, sends it.
2. Server queues inputs per player. Each tick it consumes one input per player (reuses
   the last input if the queue is empty; drains extras beyond a 1–2 deep jitter buffer)
   and advances truth with the same `sim.step()`.
3. Every 2nd tick the server broadcasts a snapshot with `lastProcessedSeq` per player.
4. On snapshot receipt the client drops pending inputs with `seq ≤ lastProcessedSeq`,
   resets predicted state to the snapshot, and replays remaining pending inputs through
   `sim.step()`. Correct prediction lands exactly where the player already is; divergence
   is smoothed over ~100ms rather than snapped — reconciliation without rubber-banding.
5. Remote player and projectiles are **not** predicted: they sit in an interpolation
   buffer rendered ~100ms in the past, blending between the snapshots that straddle
   render time.

**Lag lab:** `net.ts` includes an artificial latency/jitter/packet-loss shim on send and
receive, toggled from a debug overlay showing ping, snapshot age, pending-input count,
and a visible flash whenever reconciliation corrects by more than a pixel. This is the
proof mechanism for the netcode.

## Error Handling & Edge Cases

- **Disconnects:** WS ping/pong heartbeat (5s interval, 15s timeout). Mid-match drop
  pauses the game with a "reconnecting…" banner for 30s. A rejoin token issued at join
  (kept in `sessionStorage`) lets a refresh or network blip resume the same match with
  full state. After 30s, remaining player wins by forfeit.
- **Rooms:** reaped after 5 minutes with no connections. Codes are two words, no
  ambiguous characters, collision-checked at creation.
- **Input validation:** hand-rolled type guards on every inbound message; malformed →
  disconnect. Server clamps inputs (aim normalized, booleans enforced, `seq` strictly
  increasing, rate-limited to ~2× tick rate) so a hacked client cannot move or shoot
  faster than the sim allows.
- **Clock/tick drift:** client tracks server tick from snapshots and slews its input-send
  rate ±5% to hold the server-side input queue at depth 1–2. Handles throttled tabs and
  skewed clocks.
- **Tick overrun:** catch-up cap as above; a momentary slow-motion blip instead of a
  death spiral.

## Testing

- **Unit (Vitest, `shared/`):** determinism (same inputs → byte-identical state),
  movement/collision, projectile hits, round/match state machine.
- **Netcode-in-one-process:** run server sim and client prediction in a single test with
  a scripted 200ms-delay message queue; assert zero correction when prediction is right
  and bounded, smoothed correction when it isn't.
- **Integration:** real server on an ephemeral port, two `ws` clients, scripted inputs,
  assert consistent snapshots and a declared winner.
- **Manual acceptance:** playable at 200ms simulated ping with the correction-flash
  indicator staying quiet during normal movement.

## Out of Scope for V1 (future phases)

1. **Phase 2 — Web deploy:** host (e.g. Fly.io/Railway), WSS/TLS, domain.
2. **Phase 3 — Play Store:** Capacitor wrap, store assets, signing, listing.
3. **Later ideas:** ML-trained bot (self-play policy replacing `bot.ts` logic),
   quick-match queue, multiple maps, binary protocol, spectators.
