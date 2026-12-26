// The version with accounts on this PC, for the home network: PocketBase next to it, reachable from this PC only.
// server.js uses it when pb/pocketbase.exe exists. Everything it keeps is in pb/, which git ignores.
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const { serve } = require('../online.js');
const { messages } = require('./messages');

const secret = () => crypto.randomBytes(24).toString('hex');

// Resolves to { url, key } for push.js once the accounts are ready. A PocketBase that stops takes this process along: start-server.vbs starts both again.
async function start({ exe, dir, port, host, pbPort = 8190 }) {
  fs.mkdirSync(dir, { recursive: true });
  const pidFile = path.join(dir, 'pocketbase.pid'), codeFile = path.join(dir, 'uitnodigingscode.txt'), data = path.join(dir, 'pb_data');
  if (!fs.existsSync(codeFile)) fs.writeFileSync(codeFile, crypto.randomBytes(6).toString('hex'));
  // Left behind when Windows ended this process the hard way. The filter spares another program that got the same number.
  if (fs.existsSync(pidFile)) spawnSync('taskkill', ['/F', '/FI', `PID eq ${+fs.readFileSync(pidFile, 'utf8')}`, '/FI', 'IMAGENAME eq pocketbase.exe'], { windowsHide: true });

  const email = 'server@example.com', password = secret(), key = secret(); // new at every start, so nothing to keep
  const made = spawnSync(exe, ['superuser', 'upsert', email, password, '--dir', data], { windowsHide: true });
  if (made.status !== 0) throw new Error('PocketBase start niet');
  const pb = spawn(exe, ['serve', '--http', `127.0.0.1:${pbPort}`, '--dir', data], { windowsHide: true, stdio: 'ignore' });
  pb.on('error', e => { console.error('PocketBase failed:', e.message); process.exit(1); });
  pb.on('exit', code => { console.error('PocketBase stopped:', code); process.exit(1); });
  process.on('exit', () => pb.kill());
  fs.writeFileSync(pidFile, String(pb.pid));

  await serve({ publicUrl: `http://localhost:${port}`, port, pbUrl: `http://127.0.0.1:${pbPort}`, email, password, syncKey: key,
    invite: fs.readFileSync(codeFile, 'utf8').trim() }, { host, lan: true, messages: messages({ file: path.join(dir, '2dehands.json') }) });
  return { url: `http://127.0.0.1:${port}`, key };
}

module.exports = { start };
