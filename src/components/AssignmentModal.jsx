import React, { useState } from 'react';
import Modal from './Modal';

const inputClass = 'w-full rounded-lg border border-neutral-700 bg-black px-3 py-2 text-sm text-white';
const methods = ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'HEAD', 'OPTIONS'];

export default function AssignmentModal({ board, task, currentUserId, activeFileId, files, onSave, onClose }) {
  const [submissionId] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)), byte => byte.toString(16).padStart(2, '0')).join(''));
  const [title, setTitle] = useState(task?.title ?? '');
  const [notes, setNotes] = useState(task?.notes ?? '');
  const [assigneeId, setAssigneeId] = useState(task?.assigneeId ?? board.members.find(member => member.id !== currentUserId)?.id ?? currentUserId ?? '');
  const [area, setArea] = useState(task ? task.paths.join('\n') : activeFileId ?? '');
  const [dependsOn, setDependsOn] = useState(task?.dependsOn ?? []);
  const [hasContract, setHasContract] = useState(Boolean(task?.contract));
  const [method, setMethod] = useState(task?.contract?.method ?? 'GET');
  const [route, setRoute] = useState(task?.contract?.route ?? '');
  const [routeFile, setRouteFile] = useState(task?.contract?.file ?? '');
  const [response, setResponse] = useState(task?.contract?.response ?? '');
  const [pending, setPending] = useState(false);
  const [error, setError] = useState('');

  const paths = [...new Set(area.split(/\r?\n/).map(value => value.trim()).filter(Boolean))];

  async function submit(event) {
    event.preventDefault();
    if (pending) return;
    setError('');
    setPending(true);
    try {
      await onSave({
        id: task?.id, revision: task?.revision, submissionId,
        title, notes, assigneeId, paths, dependsOn,
        contract: hasContract ? { method, route, file: routeFile.trim(), response } : null
      });
      onClose();
    } catch (err) {
      setError(err.message);
      setPending(false);
    }
  }

  return (
    <Modal isOpen onClose={() => { if (!pending) onClose(); }} title={task ? 'Edit assignment' : 'Assign work'} maxWidth="max-w-xl">
      <form onSubmit={submit} className="space-y-4 text-sm text-neutral-200">
        <fieldset disabled={pending} className="space-y-4">
          <label className="block space-y-1">
            <span>Task title</span>
            <input className={inputClass} autoFocus required maxLength={120} value={title} onChange={event => setTitle(event.target.value)} placeholder="Build the jobs search endpoint" />
          </label>
          <label className="block space-y-1">
            <span>Assignee</span>
            <select className={inputClass} required value={assigneeId} onChange={event => setAssigneeId(event.target.value)}>
              <option value="">Choose a teammate</option>
              {board.members.map(member => <option key={member.id} value={member.id}>{member.name}{member.id === currentUserId ? ' (you)' : ''}</option>)}
            </select>
          </label>
          <label className="block space-y-1">
            <span>Task details</span>
            <textarea className={inputClass} rows={2} maxLength={600} value={notes} onChange={event => setNotes(event.target.value)} placeholder="What should be ready when this task is done?" />
          </label>
          <label className="block space-y-1">
            <span>Project files or folders</span>
            <textarea className={inputClass} rows={2} value={area} onChange={event => setArea(event.target.value)} placeholder="backend/app/jobs/" />
            <small className="block text-neutral-400">Add one path per line. End folder paths with a slash. Future paths are allowed.</small>
          </label>
          {files.length > 0 && (
            <select
              className={inputClass}
              aria-label="Add an existing project file"
              value=""
              disabled={paths.length >= 6}
              onChange={event => setArea([...new Set([...paths, event.target.value])].join('\n'))}
            >
              <option value="">Add an existing project file</option>
              {files.filter(file => !paths.includes(file.path)).map(file => <option key={file.path} value={file.path}>{file.path}</option>)}
            </select>
          )}
          {board.tasks.some(item => item.id !== task?.id) && (
            <fieldset className="space-y-1 rounded-lg border border-neutral-800 p-2">
              <legend className="px-1">Depends on</legend>
              <div className="max-h-32 space-y-1 overflow-auto">
                {board.tasks.filter(item => item.id !== task?.id).map(item => (
                  <label key={item.id} className="flex items-start gap-2 py-0.5">
                    <input
                      className="mt-1 accent-white"
                      type="checkbox"
                      checked={dependsOn.includes(item.id)}
                      disabled={dependsOn.length >= 6 && !dependsOn.includes(item.id)}
                      onChange={event => setDependsOn(current => event.target.checked ? [...current, item.id] : current.filter(id => id !== item.id))}
                    />
                    <span className="break-words">{item.title}</span>
                  </label>
                ))}
              </div>
            </fieldset>
          )}
          <label className="flex items-center gap-2">
            <input type="checkbox" className="accent-white" checked={hasContract} onChange={event => setHasContract(event.target.checked)} />
            Track an API contract
          </label>
          {hasContract && (
            <div className="space-y-2 rounded-lg border border-neutral-800 p-3">
              <div className="flex gap-2">
                <select aria-label="HTTP method" className={inputClass + ' max-w-28'} value={method} onChange={event => setMethod(event.target.value)}>
                  {methods.map(value => <option key={value}>{value}</option>)}
                </select>
                <input aria-label="Expected API route" className={inputClass} required maxLength={180} value={route} onChange={event => setRoute(event.target.value)} placeholder="/api/jobs" />
              </div>
              <input aria-label="Route implementation file" className={inputClass} required maxLength={400} value={routeFile} onChange={event => setRouteFile(event.target.value)} placeholder="backend/app/jobs.py" />
              <input aria-label="Expected API response" className={inputClass} maxLength={300} value={response} onChange={event => setResponse(event.target.value)} placeholder="Expected response, e.g. JSON array of jobs" />
            </div>
          )}
        </fieldset>
        {error && <p role="alert" className="rounded-lg border border-neutral-700 p-2 text-white">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" className="action-secondary" disabled={pending} onClick={onClose}>Cancel</button>
          <button type="submit" className="action-primary" disabled={pending || !title.trim() || !assigneeId || paths.length > 6}>
            {pending ? 'Saving…' : task ? 'Save changes' : 'Assign task'}
          </button>
        </div>
      </form>
    </Modal>
  );
}
