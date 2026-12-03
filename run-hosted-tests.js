import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { io } from 'socket.io-client';

const workspace = realpathSync(process.cwd());
const fixture = mkdtempSync(path.join(workspace, '.hosted-check-'));
const volume = path.join(fixture, 'volume');
const projectId = 'codetogether-beta-test';
const frontend = 'https://beta.example.test';
const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
let backend;
const clients = [];

function token(email, uid, extra = {}) {
  const unix = Math.floor(Date.now() / 1000);
  const encode = value => Buffer.from(JSON.stringify(value)).toString('base64url');
  const header = encode({ alg: 'RS256', typ: 'JWT', kid: 'fixture' });
  const claims = encode({
    iss: 'https://securetoken.google.com/' + projectId, aud: projectId, sub: uid,
    iat: unix - 1, auth_time: unix - 1, exp: unix + 600,
    email, email_verified: true, name: uid, ...extra
  });
  const signed = header + '.' + claims;
  return signed + '.' + sign('sha256', Buffer.from(signed), privateKey).toString('base64url');
}

async function start({ restrictEmails = true } = {}) {
  const reservation = net.createServer();
  await new Promise(resolve => reservation.listen(0, '127.0.0.1', resolve));
  const port = reservation.address().port;
  await new Promise(resolve => reservation.close(resolve));
  const env = {
    ...process.env, NODE_ENV: 'production', PORT: String(port),
    CODETOGETHER_STORAGE_DIR: volume, FIREBASE_PROJECT_ID: projectId,
    FRONTEND_URL: frontend, BETA_ALLOWED_EMAILS: restrictEmails ? 'owner@example.test,guest@example.test' : '',
    FIXTURE_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' })
  };
  delete env.FIREBASE_AUTH_EMULATOR_HOST;
  backend = spawn(process.execPath, ['--import', pathToFileURL(path.join(fixture, 'keys.mjs')).href, 'server/server.js'], {
    env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true
  });
  let errorOutput = '';
  backend.stderr.on('data', data => { errorOutput += data; });
  const origin = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 120; attempt++) {
    try {
      if ((await fetch(origin + '/api/health', { signal: AbortSignal.timeout(500) })).ok) return origin;
    } catch {}
    if (backend.exitCode !== null) throw Error('Hosted test server exited with code ' + backend.exitCode + '\n' + errorOutput);
    await delay(100);
  }
  throw Error('Hosted test server did not become ready');
}

async function stop() {
  for (const client of clients) client.disconnect();
  if (!backend || backend.exitCode !== null) return;
  const stopped = new Promise(resolve => backend.once('exit', resolve));
  backend.kill();
  await stopped;
}

function once(socket, event) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => reject(Error('Timed out waiting for ' + event)), 5000);
    socket.once(event, data => { clearTimeout(timeout); resolve(data); });
  });
}

try {
  // Supply the test public key to Firebase's verifier. Normal signature and claim checks still run.
  writeFileSync(path.join(fixture, 'keys.mjs'), [
    "import { createRequire } from 'node:module';",
    "import path from 'node:path';",
    "const require = createRequire(import.meta.url);",
    "const jwt = require(path.join(path.dirname(require.resolve('firebase-admin/app')), '../utils/jwt.js'));",
    "jwt.UrlKeyFetcher.prototype.fetchPublicKeys = async () => ({ fixture: process.env.FIXTURE_PUBLIC_KEY });"
  ].join('\n'));
  let origin = await start();
  const owner = token('owner@example.test', 'owner');
  const guest = token('guest@example.test', 'guest');
  const call = (endpoint, bearer, body, method = body === undefined ? 'GET' : 'POST') => fetch(origin + '/api' + endpoint, {
    method,
    headers: { ...(bearer && { Authorization: 'Bearer ' + bearer }), ...(body !== undefined && { 'Content-Type': 'application/json' }) },
    ...(body !== undefined && { body: JSON.stringify(body) })
  });

  assert.equal((await call('/session')).status, 401);
  assert.equal((await call('/session', token('stranger@example.test', 'stranger'))).status, 401);
  assert.equal((await call('/session', token('guest@example.test', 'guest', { email_verified: false }))).status, 401);
  const corrupted = owner.slice(0, -9) + 'bad-token';
  assert.equal((await call('/session', corrupted)).status, 401);
  assert.equal((await call('/session', owner)).status, 200);

  const created = await call('/rooms/project', owner, {
    name: 'Hosted check', roomId: 'caller-chosen', user: { id: 'fake-owner' },
    files: [{ path: 'index.html', content: '<p>Private project</p>' }]
  });
  assert.equal(created.status, 201);
  const room = await created.json();
  assert.notEqual(room.roomId, 'caller-chosen');
  assert.equal(room.room.owner.id, 'owner');
  const endpoint = '/rooms/' + room.roomId;
  assert.equal((await call(endpoint + '/file-content?path=index.html')).status, 401);
  for (const action of ['/file-content?path=index.html', '/file-history?path=index.html', '/download']) {
    assert.equal((await call(endpoint + action, guest)).status, 404);
  }
  assert.equal((await call(endpoint + '/files', guest, { path: 'unapproved.txt' })).status, 404);
  assert.deepEqual((await (await call('/rooms/summaries', guest, { roomIds: [room.roomId] })).json()).rooms, []);

  const socket = io(origin, { transports: ['websocket'], autoConnect: false, auth: { token: guest } });
  clients.push(socket);
  const connected = once(socket, 'connect');
  socket.connect();
  await connected;
  const rejected = once(socket, 'room:error');
  socket.emit('room:join', { roomId: room.roomId, user: { id: 'owner', isOwner: true } });
  await rejected;

  const inviteResponse = await call(endpoint + '/invites', owner, {});
  assert.equal(inviteResponse.status, 201);
  const invite = await inviteResponse.json();
  assert.equal((await call(endpoint + '/join', guest, { token: 'invalid' })).status, 404);
  assert.equal((await call(endpoint + '/join', guest, { token: invite.token })).status, 200);
  assert.equal((await call(endpoint + '/invites', guest, {})).status, 403);
  assert.equal((await call(endpoint + '/run', owner, {})).status, 403);
  assert.equal((await call(endpoint + '/stop', owner, {})).status, 403);
  assert.equal((await call(endpoint + '/restart', owner, {})).status, 403);

  const joined = once(socket, 'room:joined');
  socket.emit('room:join', { roomId: room.roomId, user: { id: 'owner', isOwner: true } });
  const participants = (await joined).participants;
  assert.equal(participants[0].id, 'guest');
  assert.equal(participants[0].isOwner, false);
  assert.equal((await call(endpoint + '/files', guest, { path: 'shared.txt', content: 'Welcome' })).status, 201);
  assert.equal((await call(endpoint + '/download', guest)).status, 200);

  await stop();
  origin = await start();
  const restored = await call(endpoint + '/file-content?path=shared.txt', guest);
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).content, 'Welcome');
  console.log('Hosted beta passed: signature and account checks, room access over HTTP and WebSocket, invites, disabled execution, and membership and files after restart.');

  await stop();
  origin = await start({ restrictEmails: false });
  const newUser = token('new-user@example.test', 'new-user');
  assert.equal((await call('/session', newUser)).status, 200);
  assert.equal((await call('/session', token('new-user@example.test', 'new-user', { email_verified: false }))).status, 401);
  assert.equal((await call(endpoint, newUser)).status, 404);
  assert.equal((await call('/rooms/project', newUser, { files: [{ path: 'index.html', content: '<p>New room</p>' }] })).status, 201);
  assert.equal((await call(endpoint + '/join', newUser, { token: invite.token })).status, 200);
  assert.equal((await call(endpoint, newUser)).status, 200);
  console.log('Open signup passed: a new verified account can create a room and needs an invite to access another room.');
} finally {
  await stop();
  const target = realpathSync(fixture);
  if (path.dirname(target) === workspace && path.basename(target).startsWith('.hosted-check-')) {
    rmSync(target, { recursive: true, force: true });
  }
}
