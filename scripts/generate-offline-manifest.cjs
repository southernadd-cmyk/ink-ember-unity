/* Build the release manifest from the already assembled Pages directory.
 * Usage: node generate-offline-manifest.cjs SITE_DIR GAME_ID <runtime paths...>
 * Enumerate only runtime paths that should be downloaded. Traversal is
 * deterministic, rejects symlinks, and cannot include archives or private data.
 */
'use strict';
const fs = require('node:fs'), path = require('node:path'), crypto = require('node:crypto');
const [dir, gameId, ...roots] = process.argv.slice(2);
if (!dir || !/^[a-z0-9][a-z0-9-]{0,79}$/.test(gameId) || !roots.length) throw Error('Usage: generator SITE GAME_ID runtime paths');
const site = path.resolve(dir);
const files = new Map();
const safe = rel => rel.split('/').every(x => /^[A-Za-z0-9_. -]+$/.test(x) && x !== '.' && x !== '..' && !x.startsWith('.'));
const allowed = rel => !/(^|\/)(?:tests?|node_modules|tools|scripts|saves?|private)(\/|$)/i.test(rel) &&
  !/\.(?:zip|rar|7z|tar|gz|map|log)$/i.test(rel) &&
  !/(^|\/)offline-(?:manifest\.json|worker\.js|installed\.json)$/.test(rel);
const sha = b => crypto.createHash('sha256').update(b).digest('hex');
function visit(rel) {
  if (!safe(rel) || !allowed(rel)) throw Error('Invalid offline release path: ' + rel);
  const full = path.join(site, rel), stat = fs.lstatSync(full);
  if (stat.isSymbolicLink()) throw Error('Symlink in release: ' + rel);
  if (stat.isDirectory()) { for (const name of fs.readdirSync(full).sort()) visit(rel + '/' + name); return; }
  if (!stat.isFile()) throw Error('Unsupported release file: ' + rel);
  const b = fs.readFileSync(full);
  files.set(rel, { path: rel, bytes: b.length, sha256: sha(b) });
}
for (const root of roots) visit(root);
if (!files.has('index.html')) throw Error('Release has no index.html');
const list = [...files.values()].sort((a,b) => a.path < b.path ? -1 : a.path > b.path ? 1 : 0);
const totalBytes = list.reduce((n, f) => n + f.bytes, 0);
const manifest = { schemaVersion: 1, gameId, version: sha(JSON.stringify(list)), entry: 'index.html', files: list, totalBytes };
fs.writeFileSync(path.join(site, 'offline-manifest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('Offline release ' + gameId + ': ' + list.length + ' files, ' + totalBytes + ' bytes, ' + manifest.version);
