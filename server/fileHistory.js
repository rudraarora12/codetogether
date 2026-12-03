import { randomUUID, createHash } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sanitizeRelativePath } from './projectStore.js';

const MAX_VERSIONS = 30;
const MAX_HISTORY_BYTES = 4 * 1024 * 1024;
const GROUP_WINDOW_MS = 8000;

export function createFileHistory(storageDir) {
  const root = path.join(storageDir, 'history');
  const pending = new Map();

  function fileDirectory(roomId, fileId) {
    if (!fileId || sanitizeRelativePath(fileId) !== fileId) throw new Error('Invalid file path');
    const roomKey = createHash('sha256').update(roomId).digest('hex');
    return path.join(root, roomKey, ...fileId.split('/').map(segment => 'd-' + segment));
  }

  function read(filename) {
    if (pending.has(filename)) return pending.get(filename);
    try {
      return JSON.parse(readFileSync(filename, 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
  }

  const file = (roomId, fileId) => path.join(fileDirectory(roomId, fileId), 'versions.json');

  function record(roomId, fileId, author, before, after) {
    if (before === after) return;
    const size = Buffer.byteLength(before) + Buffer.byteLength(after);
    if (size > MAX_HISTORY_BYTES) return;

    const filename = file(roomId, fileId);
    const versions = read(filename);
    const latest = versions[0];
    const now = Date.now();
    if (latest?.author.id === author.id && latest.after === before && now - latest.startedAt < GROUP_WINDOW_MS) {
      latest.after = after;
      latest.changedAt = now;
      if (latest.before === after) versions.shift();
    } else {
      versions.unshift({ id: randomUUID(), author, startedAt: now, changedAt: now, before, after });
    }

    let bytes = 0;
    let count = 0;
    for (const version of versions) {
      bytes += Buffer.byteLength(version.before) + Buffer.byteLength(version.after);
      if (bytes > MAX_HISTORY_BYTES || count === MAX_VERSIONS) break;
      count++;
    }
    pending.set(filename, versions.slice(0, count));
  }

  function flush(roomId, fileId) {
    const filename = file(roomId, fileId);
    if (!pending.has(filename)) return;
    mkdirSync(path.dirname(filename), { recursive: true });
    writeFileSync(filename + '.tmp', JSON.stringify(pending.get(filename)), 'utf8');
    renameSync(filename + '.tmp', filename);
    pending.delete(filename);
  }

  function archive(roomId, fileId) {
    const source = fileDirectory(roomId, fileId);
    const archiveRoot = path.join(root, 'removed');
    mkdirSync(archiveRoot, { recursive: true });
    try {
      renameSync(source, path.join(archiveRoot, randomUUID()));
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  function move(roomId, from, to) {
    const source = fileDirectory(roomId, from);
    const target = fileDirectory(roomId, to);
    if (source === target) return;
    mkdirSync(path.dirname(target), { recursive: true });
    try {
      renameSync(source, target);
    } catch (error) {
      if (error.code === 'ENOENT') return;
      if (!['EEXIST', 'ENOTEMPTY', 'EPERM'].includes(error.code)) throw error;
      archive(roomId, to);
      renameSync(source, target);
    }
  }

  return {
    record, flush, archive, move,
    list(roomId, fileId) {
      return read(file(roomId, fileId)).map(({ id, author, startedAt, changedAt }) => ({ id, author, startedAt, changedAt }));
    },
    get(roomId, fileId, versionId) {
      return read(file(roomId, fileId)).find(version => version.id === versionId);
    }
  };
}
