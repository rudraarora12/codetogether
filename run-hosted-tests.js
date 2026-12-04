import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { generateKeyPairSync, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { io } from 'socket.io-client';
import * as Y from 'yjs';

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
    FIXTURE_PUBLIC_KEY: publicKey.export({ type: 'spki', format: 'pem' }),
    GEMINI_API_KEY: 'fixture-gemini-key', GEMINI_MODEL: ''
  };
  delete env.FIREBASE_AUTH_EMULATOR_HOST;
  backend = spawn(process.execPath, ['--import', pathToFileURL(path.join(fixture, 'keys.mjs')).href, 'server/server.js'], {
    env, stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true
  });
  let errorOutput = '';
  backend.stderr.on('data', data => { errorOutput += data; });
  const origin = 'http://127.0.0.1:' + port;
  for (let attempt = 0; attempt < 340; attempt++) {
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

function once(socket, event, matches = () => true) {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      socket.off(event, receive);
      reject(Error('Timed out waiting for ' + event));
    }, 5000);
    function receive(data) {
      if (!matches(data)) return;
      clearTimeout(timeout);
      socket.off(event, receive);
      resolve(data);
    }
    socket.on(event, receive);
  });
}

try {
  // Supply the test public key to Firebase's verifier. Normal signature and claim checks still run.
  writeFileSync(path.join(fixture, 'keys.mjs'), [
    "import { createRequire } from 'node:module';",
    "import path from 'node:path';",
    "const require = createRequire(import.meta.url);",
    "const jwt = require(path.join(path.dirname(require.resolve('firebase-admin/app')), '../utils/jwt.js'));",
    "jwt.UrlKeyFetcher.prototype.fetchPublicKeys = async () => ({ fixture: process.env.FIXTURE_PUBLIC_KEY });",
    "const fetchImpl = globalThis.fetch;",
    "globalThis.fetch = (url, init) => {",
    "  if (!url.startsWith('https://generativelanguage.googleapis.com/v1beta/')) return fetchImpl(url, init);",
    "  const body = JSON.parse(init.body);",
    "  if (url.endsWith('/models/gemini-3.5-flash-lite:generateContent')) {",
    "    const input = JSON.parse(body.contents[0].parts[0].text);",
    "    if (input.request !== 'Try the fallback' || !body.generationConfig.responseJsonSchema || body.tools) throw Error('Invalid fallback request');",
    "    const result = { kind: 'answer', message: 'Fallback review completed.', references: [input.files[0].path], edits: [] };",
    "    return Promise.resolve(Response.json({ candidates: [{ finishReason: 'STOP', content: { parts: [{ text: JSON.stringify(result) }] } }] }));",
    "  }",
    "  if (!url.endsWith('/interactions')) throw Error('Unexpected Gemini endpoint');",
    "  const { mode, request, files } = JSON.parse(body.input);",
    "  if (body.store !== false || body.tools || !body.system_instruction || body.model !== 'gemini-3.5-flash-lite' || init.headers['x-goog-api-key'] !== 'fixture-gemini-key') throw Error('Invalid provider request');",
    "  if (files.some(file => !['index.html', 'shared.txt'].includes(file.path))) throw Error('Unexpected file in context');",
    "  if (request === 'Try the fallback') return Promise.resolve(new Response(null, { status: 503 }));",
    "  if (request === 'Reject backend credentials') return Promise.resolve(new Response(null, { status: 403 }));",
    "  const result = request === 'Unrelated question' ? { kind: 'off_topic', message: 'Hidden answer', references: [], edits: [] }",
    "    : mode === 'ask' ? { kind: 'answer', message: 'This page contains a paragraph.', references: ['index.html'], edits: [] }",
    "    : { kind: 'edit', message: 'Append a full stop.', references: [], edits: files.map(file => ({ path: file.path, before: file.content, after: file.content + '.' })) };",
    "  return Promise.resolve(Response.json({ status: 'completed', steps: [{ type: 'model_output', content: [{ type: 'text', text: JSON.stringify(result) }] }] }));",
    "};"
  ].join('\n'));
  let origin = await start();
  assert.equal((await (await fetch(origin + '/api/health')).json()).projectAIConfigured, true);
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
  const assistant = endpoint + '/assistant';
  const ask = { mode: 'ask', prompt: 'What does index.html display?', paths: ['index.html'] };
  assert.equal((await call(endpoint + '/file-content?path=index.html')).status, 401);
  assert.equal((await call(assistant, null, ask)).status, 401);
  assert.equal((await call(assistant, guest, ask)).status, 404);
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

  const recovered = await call(assistant, guest, { ...ask, prompt: 'Try the fallback' });
  assert.equal(recovered.status, 200);
  assert.deepEqual(await recovered.json(), { message: 'Fallback review completed.', references: ['index.html'] });
  const rejectedProvider = await call(assistant, guest, { ...ask, prompt: 'Reject backend credentials' });
  assert.equal(rejectedProvider.status, 503);
  assert.match((await rejectedProvider.json()).error, /Render API key/);

  assert.equal((await call(assistant, owner, { ...ask, paths: ['.env.local'] })).status, 400);
  assert.deepEqual(await (await call(assistant, owner, ask)).json(), {
    message: 'This page contains a paragraph.', references: ['index.html']
  });
  assert.deepEqual(await (await call(assistant, owner, { ...ask, prompt: 'Unrelated question' })).json(), {
    message: 'I can help with the selected files in this project room.'
  });
  const edit = { mode: 'edit', prompt: 'Append a full stop.', paths: ['index.html', 'shared.txt'] };
  const proposal = await (await call(assistant, owner, edit)).json();
  assert.ok(proposal.proposalId);
  assert.equal(proposal.edits.length, 2);
  assert.equal((await (await call(endpoint + '/file-content?path=shared.txt', owner)).json()).content, 'Welcome');
  assert.equal((await call(assistant + '/apply', guest, { proposalId: proposal.proposalId })).status, 404);

  const guestDoc = new Y.Doc();
  const synced = once(socket, 'yjs:sync-step-2');
  socket.emit('yjs:sync-step-1', { fileId: 'shared.txt', stateVector: Y.encodeStateVector(guestDoc) });
  const { diff, generation } = await synced;
  Y.applyUpdate(guestDoc, new Uint8Array(diff));
  const live = once(socket, 'yjs:update', update => update.fileId === 'shared.txt');
  assert.deepEqual(await (await call(assistant + '/apply', owner, { proposalId: proposal.proposalId })).json(), {
    paths: ['index.html', 'shared.txt']
  });
  Y.applyUpdate(guestDoc, new Uint8Array((await live).update));
  assert.equal(guestDoc.getText('monaco').toString(), 'Welcome.');
  assert.equal((await call(assistant + '/apply', owner, { proposalId: proposal.proposalId })).status, 404);
  const pendingProposal = await (await call(assistant, owner, edit)).json();
  assert.ok(pendingProposal.proposalId);
  const versionBeforeGuest = Y.encodeStateVector(guestDoc);
  guestDoc.getText('monaco').insert('Welcome.'.length, ' Guest edit');
  socket.emit('yjs:update', { fileId: 'shared.txt', generation, update: Y.encodeStateAsUpdate(guestDoc, versionBeforeGuest) });
  let content;
  for (let attempt = 0; attempt < 30; attempt++) {
    content = (await (await call(endpoint + '/file-content?path=shared.txt', owner)).json()).content;
    if (content === 'Welcome. Guest edit') break;
    await delay(50);
  }
  assert.equal(content, 'Welcome. Guest edit');
  assert.equal((await call(assistant + '/apply', owner, { proposalId: pendingProposal.proposalId })).status, 409);
  assert.equal((await (await call(endpoint + '/file-content?path=index.html', owner)).json()).content, '<p>Private project</p>.');
  const { versions } = await (await call(endpoint + '/file-history?path=shared.txt', owner)).json();
  assert.ok(versions.some(version => version.author.id === 'owner'));
  guestDoc.destroy();
  console.log('Project AI passed with a simulated provider: room membership, project-only context, preview, live sync, history, and stale multi-file edit rejection.');

  // Windows can terminate the fixture immediately, before the debounced save has run.
  const savedFile = path.join(volume, 'rooms', room.roomId, 'files', 'shared.txt');
  for (let attempt = 0; attempt < 100 && readFileSync(savedFile, 'utf8') !== content; attempt++) {
    await delay(50);
  }
  assert.equal(readFileSync(savedFile, 'utf8'), content);
  await stop();
  origin = await start();
  const restored = await call(endpoint + '/file-content?path=shared.txt', guest);
  assert.equal(restored.status, 200);
  assert.equal((await restored.json()).content, 'Welcome. Guest edit');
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
