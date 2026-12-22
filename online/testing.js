// Shared by the tests: the real PocketBase from pb/, with an empty database that is gone after the test.
const crypto = require('crypto');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { spawn, spawnSync } = require('child_process');

const EXE = path.join(__dirname, '../pb', process.platform === 'win32' ? 'pocketbase.exe' : 'pocketbase');
const sleep = ms => new Promise(r => setTimeout(r, ms));
const listen = server => new Promise(r => server.listen(0, '127.0.0.1', () => r(server.address().port)));
async function freePort() {
  const probe = net.createServer(), port = await listen(probe);
  await new Promise(r => probe.close(r));
  return port;
}
async function stop(child) {
  if (!child || child.exitCode !== null || child.signalCode !== null) return;
  const gone = new Promise(r => child.once('exit', r));
  child.kill();
  await gone;
}

async function pocketbase(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'phonedeals-pb-')), dir = path.join(root, 'data'); // PocketBase also writes next to its data folder
  const su = { identity: 'su@example.test', password: crypto.randomBytes(20).toString('hex') };
  const port = await freePort(), url = `http://127.0.0.1:${port}`;
  let child;
  t.after(async () => {
    await stop(child);
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });
  if (spawnSync(EXE, ['superuser', 'upsert', su.identity, su.password, '--dir', dir]).status !== 0) throw new Error('superuser upsert');
  child = spawn(EXE, ['serve', '--http', `127.0.0.1:${port}`, '--dir', dir], { stdio: 'ignore' });
  for (let i = 0; ; i++) { try { await fetch(url + '/api/health'); break; } catch (e) { if (i > 100) throw e; await sleep(100); } }
  return { root, su, url, stop: () => stop(child) };
}

module.exports = { pocketbase, freePort, listen, sleep, stop, skip: !fs.existsSync(EXE) && 'pb/pocketbase(.exe) ontbreekt' };
