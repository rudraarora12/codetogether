import { hostedBeta } from './config';
import { auth } from './firebase';

export async function getHostedToken() {
  if (!hostedBeta) return null;
  if (!auth?.currentUser) throw new Error('Sign in with your approved beta account.');
  return auth.currentUser.getIdToken();
}

export async function apiFetch(url, options = {}) {
  if (!hostedBeta) return fetch(url, options);
  const token = await getHostedToken();
  const headers = new Headers(options.headers);
  headers.set('Authorization', `Bearer ${token}`);
  return fetch(url, { ...options, headers });
}
