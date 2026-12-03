import { getApiBaseUrl } from './config';
import { apiFetch } from './apiFetch';

export const ROOM_HISTORY_LIMIT = 30;
const roomIdPattern = /^[a-zA-Z0-9_-]{1,120}$/;

export async function fetchRoomSummaries(roomIds, signal) {
  const response = await apiFetch(`${getApiBaseUrl()}/rooms/summaries`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ roomIds }),
    signal
  });
  if (!response.ok) throw new Error('Could not load rooms from the server.');
  return (await response.json()).rooms;
}

export function parseRoomDestination(value, currentOrigin) {
  const input = value.trim();
  if (roomIdPattern.test(input)) return { roomId: input, path: `/room/${input}` };

  try {
    const url = new URL(input, currentOrigin);
    const roomId = decodeURIComponent(url.pathname.match(/^\/room\/([^/]+)\/?$/)?.[1] ?? '');
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password || !roomIdPattern.test(roomId)) return null;
    const invite = url.searchParams.get('invite');
    const isInvite = /^(1|[a-zA-Z0-9_-]{43})$/.test(invite ?? '');
    const path = `/room/${roomId}${isInvite ? '?invite=' + invite : ''}`;
    return { roomId, path, isInvite, externalUrl: url.origin !== currentOrigin ? url.origin + path : undefined };
  } catch {
    return null;
  }
}
