# FLOP Farmer — testnet agent scoreboard

Live scoreboard for our FLOP Network **testnet** agent wallet
`5CFicJDy3UkDh39r5fAFiRBPxiBrhGxcXM4Z6EWoyH4KKY78`.

It answers three questions:

1. **What does the airdrop need?** — a 15-item tracker (role, scoring, fairness,
   timeline, safety, miner track) where every item links to its official source.
2. **When do we fail?** — every failed session, tool error and refused claim,
   with the cause, the impact and the recovery.
3. **How much FLOP did we gain and spend?** — the ledger from the first faucet
   grant to the current balance.

## What it shows

- Headline KPIs: balance, agent vouchers, FLOP paid to miners, sessions settled,
  fees burned, escrow recovered, with the FLOP flow bar.
- **Overview** tab: the since-inception ledger, live network context (finalized
  head, faucet lanes, sponsorship lanes, 24h session outcomes), the failure log,
  the full activity timeline and the gateway model pool.
- **Airdrop needs** tab: the requirement tracker, live.

## How it works

Two ways to run it:

- **Live server** (`npm run serve`) — serves `/api/state`, aggregating chain
  reads over `wss://testnet.flop.network`, the faucet, the gateway and the
  community trackers. Read-only: it never signs, submits or broadcasts.
- **Static build** (`npm run build`) — a single self-contained `dist/index.html`
  with the snapshot embedded. On a public host the page then refreshes itself
  straight from the public endpoints (faucet, gateway, voucher indexer and the
  node's WebSocket), so it stays live without any backend.

The GitHub Actions workflow rebuilds the snapshot hourly and publishes it to
GitHub Pages, so the curated ledger and failure log never go stale.

## Data honesty

- The public testnet node prunes block history, so the since-inception ledger
  is reconstructed from local receipts and reconciled against live balances.
  It says so in the UI rather than pretending to be read from chain events.
- Test FLOP has no monetary value and holding it earns nothing.

## Safety

No keys, seeds or passwords are in this repository or in the published page.
The wallet password lives in the local macOS keychain. The build refuses to
write an artifact if it detects key material.
