import React, { useEffect, useRef, useState } from 'react';
import { FileCode, Plus } from 'lucide-react';
import { useRoom } from '../context/RoomContext';
import AssignmentModal from './AssignmentModal';

const statusLabels = { todo: 'To do', 'in-progress': 'In progress', done: 'Done' };
const smallButton = 'rounded-lg border border-neutral-700 px-2 py-1 text-xs text-neutral-100 hover:bg-neutral-800 disabled:opacity-50';

async function requestAssignments(socket, request) {
  if (!socket?.connected) throw new Error('Connect to the room to use Team Assignments.');
  let result;
  try {
    result = await socket.timeout(7000).emitWithAck('assignments:request', request);
  } catch {
    throw new Error('Team Assignments could not reach the room server. Try again.');
  }
  if (result?.error) throw new Error(result.error);
  return result;
}

export default function AssignmentsPanel() {
  const {
    user, files, activeFileId, openFile, setActiveSidebarTab, setIsSidebarOpen, sessionRef, connectionStatus,
    assignmentTarget, setAssignmentTarget
  } = useRoom();
  const [board, setBoard] = useState(null);
  const [loadError, setLoadError] = useState('');
  const [actionError, setActionError] = useState('');
  const [reload, setReload] = useState(0);
  const [view, setView] = useState(null);
  const [editing, setEditing] = useState(null);
  const [busy, setBusy] = useState(false);
  const [focusedTask, setFocusedTask] = useState(null);
  const checksSection = useRef(null);

  useEffect(() => {
    if (connectionStatus !== 'connected') return;
    const socket = sessionRef.current?.socket;
    if (!socket) return;
    let timer;
    let disposed = false;
    let version = 0;
    async function refresh() {
      const requestVersion = ++version;
      try {
        const next = await requestAssignments(socket, { action: 'list', activeFileId });
        if (!disposed && requestVersion === version) {
          setBoard(next);
          setLoadError('');
        }
      } catch (err) {
        if (!disposed && requestVersion === version) setLoadError(err.message);
      }
    }
    const schedule = () => {
      clearTimeout(timer);
      timer = setTimeout(refresh, 300);
    };
    socket.on('assignments:changed', schedule);
    refresh();
    return () => {
      disposed = true;
      clearTimeout(timer);
      socket.off('assignments:changed', schedule);
    };
  }, [activeFileId, connectionStatus, files, reload, sessionRef]);

  useEffect(() => {
    if (!assignmentTarget) return;
    setView('mine');
    setFocusedTask(assignmentTarget);
    setAssignmentTarget(null);
  }, [assignmentTarget, setAssignmentTarget]);

  useEffect(() => {
    if (!focusedTask) return;
    const task = document.getElementById('assignment-' + focusedTask.id);
    if (!task) return;
    task.scrollIntoView({ block: 'nearest' });
    task.focus({ preventScroll: true });
    setFocusedTask(null);
  }, [focusedTask, view, board]);

  async function save(action, task) {
    await requestAssignments(sessionRef.current?.socket, { action, task });
    setReload(value => value + 1);
  }

  async function updateStatus(task, status) {
    if (busy) return;
    setBusy(true);
    setActionError('');
    try {
      await save('status', { id: task.id, revision: task.revision, status });
    } catch (err) {
      setActionError(err.message);
      setReload(value => value + 1);
    } finally {
      setBusy(false);
    }
  }

  function findFile(area) {
    return files.find(file => area.endsWith('/') ? file.path.startsWith(area) : file.path === area);
  }

  function openArea(area) {
    const file = findFile(area);
    if (!file) return;
    if (area.endsWith('/')) {
      setActiveSidebarTab('explorer');
      setIsSidebarOpen(true);
    }
    openFile(file.id ?? file.path);
  }

  if (!board) return (
    <div className="p-3 text-xs text-neutral-300">
      {loadError ? (
        <>
          <p role="alert" className="mb-2">{loadError}</p>
          <button type="button" className={smallButton} onClick={() => setReload(value => value + 1)}>Retry</button>
        </>
      ) : <p role="status">{connectionStatus === 'connected' ? 'Loading team assignments…' : 'Connecting to the room…'}</p>}
    </div>
  );

  const activeView = view ?? (board.canManage ? 'team' : 'mine');
  const memberName = id => board.members.find(member => member.id === id)?.name ?? 'Teammate';
  const taskById = new Map(board.tasks.map(task => [task.id, task]));
  const myTasks = board.tasks.filter(task => task.assigneeId === user?.id);
  const tasks = activeView === 'mine' ? myTasks : board.tasks;
  const disconnected = connectionStatus !== 'connected';

  return (
    <div className="flex-1 min-h-0 overflow-y-auto space-y-4 p-3 text-xs text-neutral-200 select-text">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-semibold text-white">Team Assignments</h2>
        {board.canManage && (
          <button type="button" className={smallButton + ' inline-flex items-center gap-1'} disabled={disconnected} onClick={() => setEditing({})}>
            <Plus size={13} /> Assign work
          </button>
        )}
      </div>
      {disconnected && <p role="status" className="text-neutral-400">Reconnecting to the room…</p>}
      {(loadError || actionError) && <p role="alert" className="rounded-lg border border-neutral-700 p-2">{actionError || loadError}</p>}

      <div className="flex gap-2">
        <button type="button" className={smallButton} aria-pressed={activeView === 'mine'} onClick={() => setView('mine')}>
          My work · {myTasks.length}
        </button>
        <button type="button" className={smallButton} aria-pressed={activeView === 'team'} onClick={() => setView('team')}>
          Team board · {board.tasks.length}
        </button>
      </div>
      {board.checks.length > 0 && (
        <button type="button" className={smallButton} onClick={() => checksSection.current?.scrollIntoView({ block: 'start' })}>
          Integration checks · {board.checks.length}
        </button>
      )}

      {tasks.length === 0 && (
        <p className="rounded-lg border border-dashed border-neutral-700 p-3 text-neutral-400">
          {activeView === 'mine' ? 'You have no assignments yet.' : 'No tasks assigned yet. Teammates appear after they join the room.'}
        </p>
      )}
      {tasks.map(task => {
        const canUpdate = board.canManage || task.assigneeId === user?.id;
        return (
          <article key={task.id} id={'assignment-' + task.id} tabIndex={-1} className="space-y-2 rounded-lg border border-neutral-800 bg-neutral-900/40 p-2.5 focus:outline focus:outline-1 focus:outline-neutral-400">
            <div className="flex items-start justify-between gap-2">
              <h3 className="min-w-0 break-words font-semibold text-white">{task.title}</h3>
              {board.canManage && <button type="button" className={smallButton} disabled={disconnected} onClick={() => setEditing(task)}>Edit</button>}
            </div>
            <p className="text-neutral-400">{memberName(task.assigneeId)}</p>
            {task.notes && <p className="whitespace-pre-wrap break-words">{task.notes}</p>}
            {canUpdate ? (
              <select
                className="w-full rounded border border-neutral-700 bg-black px-2 py-1"
                aria-label={'Status for ' + task.title}
                value={task.status}
                disabled={disconnected || busy}
                onChange={event => updateStatus(task, event.target.value)}
              >
                {Object.entries(statusLabels).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            ) : <p className="text-neutral-400">{statusLabels[task.status]}</p>}
            {task.paths.map(area => {
              const file = findFile(area);
              return (
                <div key={area} className="flex items-start justify-between gap-2">
                  <span className="min-w-0 break-all font-mono text-neutral-300">{area}</span>
                  {file ? <button type="button" className={smallButton} onClick={() => openArea(area)}>Open</button>
                    : <span className="text-neutral-400">Planned</span>}
                </div>
              );
            })}
            {task.dependsOn.length > 0 && (
              <p className="break-words text-neutral-400">Depends on {task.dependsOn.map(id => taskById.get(id)?.title).filter(Boolean).join(', ')}</p>
            )}
            {task.contract && (
              <div className="space-y-1 border-t border-neutral-800 pt-2">
                <p className="break-all font-mono">{task.contract.method} {task.contract.route}</p>
                <p className="break-all font-mono text-neutral-400">{task.contract.file}</p>
                {task.contract.response && <p className="break-words text-neutral-400">Expected response · {task.contract.response}</p>}
              </div>
            )}
          </article>
        );
      })}

      <section ref={checksSection} aria-label="Integration checks" className="space-y-2 border-t border-neutral-800 pt-3">
        <div className="flex items-center justify-between gap-2">
          <h2 className="font-semibold text-white">Integration checks</h2>
          <button type="button" className={smallButton} disabled={disconnected} onClick={() => setReload(value => value + 1)}>Refresh</button>
        </div>
        <p className="text-neutral-400">Checks task dependencies, relative imports and declared API routes.</p>
        {board.checks.length === 0 && <p className="text-neutral-400">No issues found in the checked files and tasks.</p>}
        {board.checks.map(check => {
          const task = taskById.get(check.relatedTaskId ?? check.taskId);
          const label = check.state === 'waiting' && task ? 'Waiting on ' + memberName(task.assigneeId)
            : check.state === 'verify' ? 'Verify API contract' : 'Integration issue';
          return (
            <article key={check.id} className="space-y-1.5 rounded-lg border border-neutral-800 p-2.5">
              <p className="font-medium text-white">{label}</p>
              <p className="break-words text-neutral-300">{check.message}</p>
              {check.file && (
                <button type="button" className="flex max-w-full items-start gap-1 text-left text-neutral-200 underline" onClick={() => openArea(check.file)}>
                  <FileCode size={13} className="shrink-0" />
                  <span className="break-all">{check.file}{check.line ? ':' + check.line : ''}</span>
                </button>
              )}
              {task && <button type="button" className={smallButton} onClick={() => { setView('team'); setFocusedTask({ id: task.id }); }}>View task</button>}
            </article>
          );
        })}
      </section>

      {editing && (
        <AssignmentModal
          board={board}
          task={editing.id ? editing : null}
          currentUserId={user?.id}
          activeFileId={activeFileId}
          files={files}
          onSave={task => save('save', task)}
          onClose={() => setEditing(null)}
        />
      )}
    </div>
  );
}
