import React, { useEffect, useRef, useState } from 'react';
import { Sparkles } from 'lucide-react';
import { useRoom } from '../context/RoomContext';
import { apiFetch } from '../services/apiFetch';
import { getApiBaseUrl } from '../services/config';
import { ASSISTANT_FILE_BYTES, ASSISTANT_FILE_LIMIT, ASSISTANT_REQUEST_LENGTH, isAssistantFile } from '../services/assistantFiles';
import Modal from './Modal';
import { showToast } from './Toast';

const REVIEW_REQUEST = 'Review the selected project files. Summarize what they do and flag any concrete issues supported by the code. Cite the relevant file paths.';

export default function ProjectAssistantModal({ onClose }) {
  const { roomId, files, activeFileId, openFile } = useRoom();
  const available = files.filter(file => isAssistantFile(file.path) && file.size <= ASSISTANT_FILE_BYTES);
  const [selection, setSelection] = useState(() => available.some(file => file.path === activeFileId) ? [activeFileId] : []);
  const [query, setQuery] = useState('');
  const [prompt, setPrompt] = useState('');
  const [result, setResult] = useState(null);
  const [pending, setPending] = useState('');
  const [error, setError] = useState('');
  const request = useRef(null);
  const feedback = useRef(null);
  const paths = selection.filter(path => available.some(file => file.path === path));
  const instruction = prompt.trim();
  const endpoint = `${getApiBaseUrl()}/rooms/${encodeURIComponent(roomId)}/assistant`;

  useEffect(() => () => request.current?.abort(), []);

  useEffect(() => {
    if (error || result) feedback.current?.scrollIntoView?.({ block: 'nearest' });
  }, [error, result]);

  async function send(action, payload) {
    if (request.current) return;
    const controller = new AbortController();
    request.current = controller;
    setPending(action);
    setError('');
    try {
      const res = await apiFetch(endpoint + (action === 'apply' ? '/apply' : ''), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
        signal: controller.signal
      });
      const data = await res.json().catch(() => null);
      if (!res.ok || !data) {
        if (res.status === 404 && !data && !import.meta.env.PROD) {
          throw new Error('The local backend is missing the Project AI route. Restart the CodeTogether backend and try again.');
        }
        if (action === 'apply' && [404, 409].includes(res.status)) {
          setResult(previous => previous && { ...previous, proposalId: null });
        }
        throw new Error(data?.error || 'Could not reach Project AI. Try again.');
      }
      if (controller.signal.aborted) return;
      if (action === 'apply') {
        openFile(data.paths[0]);
        showToast(`Applied AI edits to ${data.paths.length} ${data.paths.length === 1 ? 'file' : 'files'}.`, 'success');
        onClose();
      } else {
        setResult(data);
      }
    } catch (err) {
      if (!controller.signal.aborted) setError(err.message || 'Could not complete the AI request.');
    } finally {
      request.current = null;
      if (!controller.signal.aborted) setPending('');
    }
  }

  function start(mode) {
    if (!paths.length || (mode === 'edit' && !instruction)) return;
    setResult(null);
    send(mode, { mode, prompt: instruction || REVIEW_REQUEST, paths });
  }

  const matches = available.filter(file => file.path.toLowerCase().includes(query.trim().toLowerCase()));

  return (
    <Modal isOpen onClose={onClose} title="Project AI" maxWidth="max-w-3xl">
      <div className="grid gap-5 sm:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]">
        <fieldset disabled={Boolean(pending)} className="min-w-0 space-y-2">
          <legend className="text-sm font-semibold text-white">Project files</legend>
          <p className="text-xs text-gray-300">{paths.length} of {ASSISTANT_FILE_LIMIT} selected</p>
          {paths.length > 0 && (
            <ul aria-label="Selected project files" className="max-h-24 space-y-1 overflow-y-auto rounded-lg border border-neutral-800 px-2 py-1.5">
              {paths.map(path => <li key={path} className="break-all font-mono text-xs text-gray-200">{path}</li>)}
            </ul>
          )}
          <input
            aria-label="Filter project files"
            placeholder="Find a file"
            value={query}
            onChange={event => setQuery(event.target.value)}
            className="w-full rounded-lg border border-neutral-700 bg-black px-3 py-2 text-sm text-white"
          />
          <div className="max-h-40 space-y-1 overflow-y-auto rounded-lg border border-neutral-800 p-2">
            {matches.length ? matches.map(file => (
              <label key={file.path} className="flex items-start gap-2 rounded px-1 py-1 text-xs text-gray-200 hover:bg-neutral-800">
                <input
                  type="checkbox"
                  checked={paths.includes(file.path)}
                  disabled={!paths.includes(file.path) && paths.length >= ASSISTANT_FILE_LIMIT}
                  onChange={event => {
                    setSelection(event.target.checked ? [...paths, file.path] : paths.filter(path => path !== file.path));
                    setResult(null);
                    setError('');
                  }}
                  className="mt-0.5 accent-white"
                />
                <span className="break-all font-mono">{file.path}</span>
              </label>
            )) : <p className="p-1 text-xs text-gray-300">No supported files found.</p>}
          </div>
        </fieldset>

        <form onSubmit={event => { event.preventDefault(); start('edit'); }} className="min-w-0 space-y-2">
          <label htmlFor="assistant-request" className="text-sm font-semibold text-white">What should AI do?</label>
          <textarea
            id="assistant-request"
            aria-describedby="assistant-request-help"
            autoFocus
            rows={4}
            maxLength={ASSISTANT_REQUEST_LENGTH}
            disabled={Boolean(pending)}
            value={prompt}
            onChange={event => { setPrompt(event.target.value); setResult(null); setError(''); }}
            placeholder="Example: Add an empty-state message to Dashboard.jsx."
            className="w-full resize-y rounded-lg border border-neutral-700 bg-black px-3 py-2 text-sm text-white"
          />
          <p id="assistant-request-help" className="text-xs text-gray-300">
            Leave blank for a quick review. Describe a change to preview edits.
          </p>
          <p className="text-xs text-gray-300">Your request and the selected file contents will be sent to Gemini. Select files you’re allowed to share.</p>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className={instruction ? 'action-secondary disabled:pointer-events-none disabled:opacity-50' : 'action-primary'}
              disabled={Boolean(pending) || !paths.length}
              onClick={() => start('ask')}
            >
              {instruction ? 'Ask about files' : 'Review selected files'}
            </button>
            <button type="submit" className="action-primary" disabled={Boolean(pending) || !paths.length || !instruction}>
              <Sparkles size={15} /> Suggest edits
            </button>
          </div>
        </form>
      </div>

      {pending && <p role="status" className="text-sm text-gray-300">{pending === 'apply' ? 'Applying changes…' : 'Waiting for Gemini to review the selected files…'}</p>}
      {error && <p ref={feedback} role="alert" className="rounded-lg border border-neutral-600 p-3 text-sm text-white">{error}</p>}
      {result && (
        <section ref={error ? null : feedback} aria-label="AI response" className="space-y-3 rounded-xl border border-neutral-700 bg-black p-3">
          <p role="status" className="whitespace-pre-wrap break-words text-sm text-white">{result.message}</p>
          {result.references && <p className="break-all font-mono text-xs text-gray-300">{result.references.join(' · ')}</p>}
          {result.edits?.map(edit => (
            <details key={edit.path} open className="space-y-2 rounded-lg border border-neutral-800 p-3">
              <summary className="cursor-pointer break-all font-mono text-sm text-white">{edit.path}</summary>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="min-w-0">
                  <p className="mb-1 text-xs text-gray-300">Before</p>
                  <pre className="max-h-40 overflow-auto rounded bg-neutral-900 p-2 text-xs text-gray-200">{edit.before || '(empty)'}</pre>
                </div>
                <div className="min-w-0">
                  <p className="mb-1 text-xs text-gray-300">After</p>
                  <pre className="max-h-40 overflow-auto rounded bg-neutral-900 p-2 text-xs text-gray-200">{edit.after || '(removed)'}</pre>
                </div>
              </div>
            </details>
          ))}
          {result.proposalId && (
            <div className="flex flex-wrap justify-end gap-2">
              <button type="button" className="action-secondary" disabled={Boolean(pending)} onClick={() => setResult(null)}>Discard</button>
              <button type="button" className="action-primary" disabled={Boolean(pending)} onClick={() => send('apply', { proposalId: result.proposalId })}>Apply reviewed edits</button>
            </div>
          )}
        </section>
      )}
    </Modal>
  );
}
