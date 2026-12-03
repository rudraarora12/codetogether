import 'dotenv/config';
import { createHash, randomBytes } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { initializeApp } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';

export const hosted = process.env.NODE_ENV === 'production';
const inviteLifetime = 7 * 24 * 60 * 60 * 1000;

export function createHostedAccess(storageDir, rooms) {
  const projectId = process.env.FIREBASE_PROJECT_ID?.trim();
  const allowedEmails = new Set((process.env.BETA_ALLOWED_EMAILS ?? '').split(',').map(email => email.trim().toLowerCase()).filter(Boolean));
  if (hosted && (!projectId || Object.hasOwn(process.env, 'FIREBASE_AUTH_EMULATOR_HOST'))) {
    throw new Error('Hosted CodeTogether requires FIREBASE_PROJECT_ID and cannot use the Firebase Auth emulator.');
  }
  const auth = hosted ? getAuth(initializeApp({ projectId })) : null;
  const accessFile = path.join(storageDir, 'room-access.json');
  const entries = new Map(fs.existsSync(accessFile) ? Object.entries(JSON.parse(fs.readFileSync(accessFile, 'utf8'))) : []);
  const empty = { members: [], invites: [] };
  const hash = token => createHash('sha256').update(token).digest('hex');

  async function identify(token) {
    if (!hosted) return null;
    if (typeof token !== 'string' || token.length > 8192 || !token) return null;
    let claims;
    try { claims = await auth.verifyIdToken(token); } catch { return null; }
    if (!claims.email_verified || typeof claims.email !== 'string') return null;
    if (allowedEmails.size && !allowedEmails.has(claims.email.toLowerCase())) return null;
    return {
      id: claims.uid,
      name: (typeof claims.name === 'string' && claims.name || claims.email.split('@')[0]).slice(0, 120),
      avatar: claims.picture
    };
  }

  const isOwner = (roomId, user) => !!user && rooms.get(roomId)?.owner?.id === user.id;
  const canAccess = (roomId, user) => !hosted || isOwner(roomId, user) ||
    (!!user && entries.get(roomId)?.members.includes(user.id));

  function persist(roomId, entry) {
    const updated = new Map(entries).set(roomId, entry);
    fs.writeFileSync(accessFile + '.tmp', JSON.stringify(Object.fromEntries(updated)));
    fs.renameSync(accessFile + '.tmp', accessFile);
    entries.set(roomId, entry);
  }

  function invite(roomId) {
    const token = randomBytes(32).toString('base64url');
    const expiresAt = Date.now() + inviteLifetime;
    const entry = entries.get(roomId) ?? empty;
    const invites = entry.invites.filter(invite => invite.expiresAt > Date.now()).slice(-19);
    persist(roomId, { ...entry, invites: [...invites, { hash: hash(token), expiresAt }] });
    return { token, expiresAt };
  }

  function redeem(roomId, user, token) {
    if (!rooms.has(roomId)) return false;
    if (canAccess(roomId, user)) return true;
    if (typeof token !== 'string' || !/^[a-zA-Z0-9_-]{43}$/.test(token)) return false;
    const entry = entries.get(roomId);
    const digest = hash(token);
    if (!entry?.invites.some(invite => invite.hash === digest && invite.expiresAt > Date.now())) return false;
    persist(roomId, { ...entry, members: [...entry.members, user.id] });
    return true;
  }

  return { identify, isOwner, canAccess, invite, redeem };
}
