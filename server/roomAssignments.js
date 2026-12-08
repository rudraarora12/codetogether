import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { sanitizeRelativePath } from './projectStore.js';

const statuses = new Set(['todo', 'in-progress', 'done']);
const methods = new Set(['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS']);

export class AssignmentError extends Error {}

function text(value, limit, label, required = false) {
  const trimmed = typeof value === 'string' ? value.trim() : '';
  if ((required && !trimmed) || trimmed.length > limit) {
    throw new AssignmentError(`${label} must be ${required ? '1–' : 'at most '}${limit} characters.`);
  }
  return trimmed;
}

function projectPath(value, allowFolder = false) {
  if (typeof value !== 'string' || !value || value.length > 400 || /[\\:\x00-\x1f]/.test(value)) {
    throw new AssignmentError('Enter a valid project-relative path.');
  }
  const folder = allowFolder && value.endsWith('/');
  const raw = folder ? value.slice(0, -1) : value;
  try {
    if (!raw || sanitizeRelativePath(raw) !== raw) throw new Error('Invalid path');
  } catch {
    throw new AssignmentError('Enter a valid project-relative path.');
  }
  return folder ? raw + '/' : raw;
}

function readContract(input) {
  if (!input) return null;
  const method = input.method;
  const route = text(input.route, 180, 'API route', true);
  if (!methods.has(method) || !/^\/[a-zA-Z0-9_/:{}.-]*$/.test(route) || route.startsWith('//')) {
    throw new AssignmentError('Choose an HTTP method and enter a route such as /api/jobs.');
  }
  return {
    method,
    route,
    file: projectPath(input.file),
    response: text(input.response, 300, 'Expected response')
  };
}

function requireDependencies(tasks, taskId, requested) {
  if (!Array.isArray(requested) || requested.length > 6) {
    throw new AssignmentError('Choose up to six prerequisite tasks.');
  }
  const allowed = new Map(tasks.map(task => [task.id, task]));
  const dependencies = [...new Set(requested)];
  if (dependencies.some(id => !allowed.has(id))) throw new AssignmentError('A prerequisite is no longer available.');
  const pending = [...dependencies];
  const visited = new Set();
  while (pending.length) {
    const id = pending.pop();
    if (id === taskId) throw new AssignmentError('These prerequisites would create a dependency cycle.');
    if (visited.has(id)) continue;
    visited.add(id);
    pending.push(...allowed.get(id).dependsOn);
  }
  return dependencies;
}

export function createRoomAssignments(storageDir) {
  const root = path.join(storageDir, 'assignments');
  const cache = new Map();
  const filename = roomId => path.join(root, createHash('sha256').update(roomId).digest('hex') + '.json');

  function get(roomId) {
    if (!cache.has(roomId)) {
      let board = { members: [], tasks: [] };
      try {
        board = JSON.parse(readFileSync(filename(roomId), 'utf8'));
      } catch (error) {
        if (error.code !== 'ENOENT') throw error;
      }
      cache.set(roomId, board);
    }
    return cache.get(roomId);
  }

  function save(roomId, board) {
    const file = filename(roomId);
    mkdirSync(root, { recursive: true });
    writeFileSync(file + '.tmp', JSON.stringify(board), 'utf8');
    renameSync(file + '.tmp', file);
    cache.set(roomId, board);
    return board;
  }

  function rememberMember(roomId, actor) {
    if (typeof actor.id !== 'string' || !actor.id || actor.id.length > 128) return false;
    const board = get(roomId);
    const name = typeof actor.name === 'string' && actor.name.trim().slice(0, 120) || 'Teammate';
    const previous = board.members.find(member => member.id === actor.id);
    if (previous?.name === name) return false;
    if (!previous && board.members.length >= 150) return false;
    const member = { id: actor.id, name };
    const members = previous ? board.members.map(item => item.id === member.id ? member : item) : [...board.members, member];
    save(roomId, { ...board, members });
    return true;
  }

  function putTask(roomId, owner, input = {}) {
    if (!owner) throw new AssignmentError('Only the room leader can assign or edit tasks.');
    const board = get(roomId);
    const current = input.id ? board.tasks.find(task => task.id === input.id) : null;
    const newId = !input.id && typeof input.submissionId === 'string' && /^[a-f0-9]{32}$/.test(input.submissionId)
      ? input.submissionId : null;
    if (newId && board.tasks.some(task => task.id === newId)) return [];
    if (input.id && !current) throw new AssignmentError('This task is no longer available.');
    if (current && current.revision !== input.revision) throw new AssignmentError('This task changed. Reopen it and try again.');
    if (!current && board.tasks.length >= 100) throw new AssignmentError('This room has reached its 100-task limit.');
    if (!board.members.some(member => member.id === input.assigneeId)) {
      throw new AssignmentError('Choose a teammate who has joined this room.');
    }
    if (!Array.isArray(input.paths) || input.paths.length > 6) throw new AssignmentError('Attach up to six project paths.');
    const id = current?.id ?? newId ?? randomUUID();
    const task = {
      id,
      title: text(input.title, 120, 'Task title', true),
      notes: text(input.notes, 600, 'Task details'),
      assigneeId: input.assigneeId,
      paths: [...new Set(input.paths.map(value => projectPath(value, true)))],
      dependsOn: requireDependencies(board.tasks, id, input.dependsOn),
      contract: readContract(input.contract),
      status: current?.status ?? 'todo',
      revision: (current?.revision ?? 0) + 1
    };
    const tasks = current ? board.tasks.map(item => item.id === id ? task : item) : [...board.tasks, task];
    const reassigned = current?.assigneeId !== task.assigneeId;
    const notices = reassigned ? [
      ...(board.notices ?? []).filter(notice => notice.taskId !== id),
      { id: randomUUID(), taskId: id, assigneeId: task.assigneeId }
    ] : board.notices;
    save(roomId, { ...board, tasks, notices });
    return reassigned ? [current?.assigneeId, task.assigneeId].filter(Boolean) : [];
  }

  function setStatus(roomId, actor, owner, input = {}) {
    const board = get(roomId);
    const task = board.tasks.find(item => item.id === input.id);
    if (!task) throw new AssignmentError('This task is no longer available.');
    if (!owner && task.assigneeId !== actor.id) throw new AssignmentError('Only the assignee or room leader can change this status.');
    if (!statuses.has(input.status)) throw new AssignmentError('Choose To do, In progress, or Done.');
    if (input.status === task.status) return board;
    if (input.revision !== task.revision) throw new AssignmentError('This task changed. Try again with the latest version.');
    const tasks = board.tasks.map(item => item.id === task.id ? {
      ...item, status: input.status, revision: item.revision + 1
    } : item);
    return save(roomId, { ...board, tasks });
  }

  function getNotices(roomId, actorId) {
    const board = get(roomId);
    const tasks = new Map(board.tasks.map(task => [task.id, task]));
    return (board.notices ?? []).filter(notice => notice.assigneeId === actorId).flatMap(notice => {
      const task = tasks.get(notice.taskId);
      return task?.assigneeId === actorId ? [{ id: notice.id, taskId: task.id, title: task.title }] : [];
    });
  }

  function dismissNotice(roomId, actorId, noticeId) {
    const board = get(roomId);
    const previous = board.notices ?? [];
    const notices = previous.filter(notice => notice.id !== noticeId || notice.assigneeId !== actorId);
    if (notices.length !== previous.length) save(roomId, { ...board, notices });
  }

  return { get, rememberMember, putTask, setStatus, getNotices, dismissNotice };
}
