#!/usr/bin/env node
// Build a standalone, static snapshot of the dashboard from a running server.
//
//   node build-static.cjs [outDir]
//
// The output is a self-contained HTML file that renders the current state with no
// server and no network calls. It embeds only public network facts and our public
// wallet address. No key, seed or password is ever written to the output.
//
// This is a thin CLI wrapper around snapshot.cjs. The server rebuilds the same
// artifact on a timer straight from its in-memory state: it must not fetch
// /api/state over HTTP, because that would block its own event loop.

const path = require('path');
const http = require('http');
const { writeSnapshot } = require('./snapshot.cjs');

const ROOT = path.join(process.env.HOME, '.flop-testnet-agent', 'dashboard');
const OUT = (globalThis.process?.argv?.[2]) || path.join(ROOT, 'dist');

function get(url) {
  return new Promise((resolve, reject) => {
    http.get(url, (res) => {
      let d = '';
      res.on('data', (c) => (d += c));
      res.on('end', () => {
        try { resolve(JSON.parse(d)); }
        catch { reject(new Error(url + ': HTTP ' + res.statusCode)); }
      });
    }).on('error', reject);
  });
}

(async () => {
  const state = await get('http://127.0.0.1:8787/api/state');
  const { file, bytes } = writeSnapshot(state, OUT);
  console.log('static snapshot written:', file, '(' + (bytes / 1024).toFixed(1) + ' KB)');
  console.log('head', state.chain?.head, '| balance', state.ledger?.balance, '| vouchers', state.ledger?.agentVouchers);
})().catch((e) => { console.error('ERR', e.message); process.exit(1); });
