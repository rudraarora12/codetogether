import { apiFetch } from '../services/apiFetch';
import React, { useEffect, useId, useRef, useState } from 'react';
import { loader } from '@monaco-editor/react';
import { RefreshCw } from 'lucide-react';
import Modal from './Modal';
import { getApiBaseUrl } from '../services/config';
import { detectLanguageFromFilename } from '../utils/languageDetector';

const formatTime = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'medium' });

async function fetchHistory(url, signal) {
  const response = await apiFetch(url, { signal });
  if (!response.ok) {
    const data = await response.json().catch(() => null);
    throw new Error(data?.error || 'Could not load file history. Check the room connection and try again.');
  }
  return response.json();
}

function FileComparison({ comparison, language }) {
  const container = useRef(null);
  const [error, setError] = useState(false);

  useEffect(() => {
    let cancelled = false;
    let editor;
    let original;
    let modified;

    loader.init().then(monaco => {
      if (cancelled) return;
      editor = monaco.editor.createDiffEditor(container.current, {
        theme: 'codetogether-theme',
        readOnly: true,
        originalEditable: false,
        renderSideBySide: false,
        automaticLayout: true,
        minimap: { enabled: false },
        scrollBeyondLastLine: false
      });
      original = monaco.editor.createModel(comparison.before, language);
      modified = monaco.editor.createModel(comparison.after, language);
      editor.setModel({ original, modified });
    }).catch(() => {
      if (!cancelled) setError(true);
    });

    return () => {
      cancelled = true;
      editor?.setModel(null);
      editor?.dispose();
      original?.dispose();
      modified?.dispose();
    };
  }, [comparison, language]);

  return (
    <>
      {error && <p role="alert" className="p-3 text-sm text-gray-300">Could not open the comparison editor.</p>}
      <div ref={container} className="h-[min(42vh,340px)] grayscale" aria-label="File change comparison" />
    </>
  );
}

function FileHistory({ roomId, fileId }) {
  const authorLabel = useId();
  const [versions, setVersions] = useState(null);
  const [author, setAuthor] = useState('');
  const [selectedId, setSelectedId] = useState(null);
  const [comparison, setComparison] = useState(null);
  const [listError, setListError] = useState('');
  const [comparisonError, setComparisonError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const base = `${getApiBaseUrl()}/rooms/${encodeURIComponent(roomId)}/file-history`;
  const query = `?path=${encodeURIComponent(fileId)}`;

  useEffect(() => {
    const controller = new AbortController();
    setListError('');
    fetchHistory(base + query, controller.signal).then(({ versions }) => {
      if (controller.signal.aborted) return;
      setVersions(versions);
      setSelectedId(previous => versions.some(version => version.id === previous) ? previous : null);
    }).catch(error => {
      if (!controller.signal.aborted) setListError(error.message);
    });
    return () => controller.abort();
  }, [base, query, refresh]);

  useEffect(() => {
    if (!selectedId) return;
    const controller = new AbortController();
    setComparison(null);
    setComparisonError('');
    fetchHistory(`${base}/${encodeURIComponent(selectedId)}${query}`, controller.signal)
      .then(result => {
        if (!controller.signal.aborted) setComparison(result);
      }).catch(error => {
        if (!controller.signal.aborted) setComparisonError(error.message);
      });
    return () => controller.abort();
  }, [base, query, selectedId, refresh]);

  const authors = new Map(versions?.map(version => [version.author.id, version.author.name]));
  const activeAuthor = authors.has(author) ? author : '';
  const visible = versions?.filter(version => !activeAuthor || version.author.id === activeAuthor);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="min-w-0 break-all font-mono text-sm text-gray-200">{fileId}</p>
        <button type="button" onClick={() => setRefresh(value => value + 1)} className="action-secondary">
          <RefreshCw size={14} /> Refresh
        </button>
      </div>

      {listError && <p role="alert" className="text-sm text-gray-200">{listError}</p>}
      {!versions && !listError && <p role="status" className="text-sm text-gray-400">Loading file history…</p>}
      {versions?.length === 0 && <p className="py-3 text-sm text-gray-400">No recorded edits for this file yet. New changes appear here as teammates edit.</p>}

      {versions?.length > 0 && (
        <div className="grid gap-4 md:grid-cols-[14rem_minmax(0,1fr)]">
          <div className="min-w-0 space-y-2.5">
            <label htmlFor={authorLabel} className="text-sm font-medium text-gray-300">Changed by</label>
            <select
              id={authorLabel}
              value={activeAuthor}
              onChange={event => {
                setAuthor(event.target.value);
                setSelectedId(null);
              }}
              className="w-full rounded-lg border border-gray-700 bg-neutral-950 px-3 py-2 text-sm text-gray-200"
            >
              <option value="">All teammates</option>
              {[...authors].map(([id, name]) => <option key={id} value={id}>{name}</option>)}
            </select>
            <ul className="max-h-40 space-y-1 overflow-auto md:max-h-80">
              {visible.map(version => (
                <li key={version.id}>
                  <button type="button" aria-pressed={version.id === selectedId} onClick={() => setSelectedId(version.id)}
                    className="w-full rounded-lg border border-transparent p-2.5 text-left hover:bg-neutral-900 aria-pressed:border-neutral-500 aria-pressed:bg-neutral-800">
                    <span className="block truncate text-sm font-semibold text-white">{version.author.name}</span>
                    <time className="block text-xs text-gray-400" dateTime={new Date(version.changedAt).toISOString()}>
                      {formatTime.format(version.changedAt)}
                    </time>
                  </button>
                </li>
              ))}
            </ul>
          </div>

          <div className="min-w-0 overflow-hidden rounded-lg border border-neutral-800 bg-black">
            {!selectedId ? <p className="px-4 py-6 text-sm text-gray-400">Select a change to compare with the previous version.</p>
              : comparisonError ? <p role="alert" className="px-4 py-6 text-sm text-gray-200">{comparisonError}</p>
              : comparison?.id !== selectedId ? <p role="status" className="px-4 py-6 text-sm text-gray-400">Loading comparison…</p>
              : (
                <>
                  <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 px-3 py-2 text-xs text-gray-300">
                    <span>Before → After</span>
                    <span>{comparison.author.name} · {formatTime.format(comparison.changedAt)}</span>
                  </div>
                  <FileComparison
                    key={comparison.id}
                    comparison={comparison}
                    language={detectLanguageFromFilename(fileId).language}
                  />
                </>
              )}
          </div>
        </div>
      )}
    </div>
  );
}

export default function FileHistoryModal({ isOpen, onClose, roomId, fileId }) {
  return (
    <Modal isOpen={isOpen} onClose={onClose} title="File history" maxWidth="max-w-3xl">
      {fileId ? <FileHistory key={fileId} roomId={roomId} fileId={fileId} />
        : <p className="text-sm text-gray-400">Open a file in the editor to see its history.</p>}
    </Modal>
  );
}
