// Render a standalone, static snapshot of the dashboard from a state object.
//
//   node snapshot.cjs <state.json> <outDir>
//
// The output is a self-contained HTML file that renders the given state with no
// server and no network calls. It embeds only public network facts and our
// public wallet address. No key, seed or password is ever written to the output.

const fs = require('fs');
const path = require('path');

const ROOT = __dirname;
const PUBLIC = path.join(ROOT, 'public');

// Anything that must never appear in a published artifact.
const FORBIDDEN = ['mnemonic', 'privateKey', 'FLOP_PW', 'BEGIN PRIVATE KEY', 'scrypt', 'xsalsa20'];

function render(state) {
  const html = fs.readFileSync(path.join(PUBLIC, 'index.html'), 'utf8');
  const css = fs.readFileSync(path.join(PUBLIC, 'style.css'), 'utf8');
  const js = fs.readFileSync(path.join(PUBLIC, 'app.js'), 'utf8');

  // Escape any closing script tag so the embedded JSON cannot break out.
  const payload = JSON.stringify(state).replace(/<\//g, '<\\/');

  return html
    .replace('<link rel="stylesheet" href="/style.css" />', '<style>\n' + css + '\n</style>')
    .replace(
      '<script src="/app.js"></script>',
      '<script>\nwindow.__FLOP_STATIC__ = true;\nwindow.__FLOP_STATE__ = ' + payload + ';\n</script>\n<script>\n' + js + '\n</script>'
    );
}

function writeSnapshot(state, outDir) {
  const out = render(state);
  const found = FORBIDDEN.filter((k) => out.includes(k));
  if (found.length) {
    throw new Error('refusing to write: possible secret material found: ' + found.join(', '));
  }
  fs.mkdirSync(outDir, { recursive: true });
  const file = path.join(outDir, 'index.html');
  fs.writeFileSync(file, out);
  return { file, bytes: out.length };
}

module.exports = { render, writeSnapshot, FORBIDDEN };
