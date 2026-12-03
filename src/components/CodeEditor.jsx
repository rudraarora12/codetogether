import React, { useRef, useEffect, useLayoutEffect, useState } from 'react';
import Editor from '@monaco-editor/react';
import { MonacoBinding } from '../services/yMonacoBinding';
import { useRoom } from '../context/RoomContext';
import { detectLanguageFromFilename } from '../utils/languageDetector';
import { showToast } from './Toast';
import { FileCode, Sparkles, Plus } from 'lucide-react';

export default function CodeEditor() {
  const { 
    roomId,
    activeFileId,
    activeFile,
    openTabs,
    sessionRef,
    sessionReady,
    connectionStatus,
    activeFileSync,
    editorSettings, 
    runProject,
    collaborators,
    activeFilePresence,
    remoteCursors,
    activeTypingUser
  } = useRoom();
  
  const editorRef = useRef(null);
  const monacoRef = useRef(null);
  const [editorInstance, setEditorInstance] = useState(null);
  const editorReady = editorInstance !== null;
  const generation = activeFileSync?.generation;
  const canEdit = connectionStatus === 'connected' && activeFileSync?.state === 'synced';

  // Determine language of current active file
  const activeLang = activeFile 
    ? (activeFile.language || detectLanguageFromFilename(activeFile.name).language)
    : 'plaintext';

  // Setup Monaco shortcuts & theme
  const handleEditorDidMount = (editor, monaco) => {
    editorRef.current = editor;
    monacoRef.current = monaco;

    // Custom dark theme
    monaco.editor.defineTheme('codetogether-theme', {
      base: 'vs-dark',
      inherit: true,
      rules: [
        { token: 'comment', foreground: '6272a4', fontStyle: 'italic' },
        { token: 'keyword', foreground: 'cba6f7', fontStyle: 'bold' },
        { token: 'string', foreground: 'a6e3a1' },
        { token: 'number', foreground: 'fab387' },
        { token: 'type', foreground: '89dceb' },
        { token: 'function', foreground: '89b4fa' }
      ],
      colors: {
        'editor.background': '#080808',
        'editor.foreground': '#cdd6f4',
        'editor.lineHighlightBackground': '#141414',
        'editorCursor.foreground': '#f1f1f1',
        'editorWhitespace.foreground': '#313244',
        'editorIndentGuide.background': '#282b42',
        'editorIndentGuide.activeBackground': '#4e5275',
        'editor.selectionBackground': '#45475a80',
        'editorLineNumber.foreground': '#838383',
        'editorLineNumber.activeForeground': '#cdd6f4'
      }
    });
    monaco.editor.setTheme('codetogether-theme');

    // Register Ctrl+Enter to Run Project
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.Enter, () => {
      runProject();
    });

    // Register Ctrl+S to notify sync
    editor.addCommand(monaco.KeyMod.CtrlCmd | monaco.KeyCode.KeyS, () => {
      showToast('CodeTogether sends edits as you type.');
    });

    editor.onDidDispose(() => {
      if (editorRef.current === editor) editorRef.current = null;
    });
    setEditorInstance(editor);
  };

  useEffect(() => {
    if (sessionReady && activeFileId) sessionRef.current?.getFileDoc(activeFileId);
  }, [sessionRef, sessionReady, roomId, activeFileId]);

  useLayoutEffect(() => {
    const editor = editorRef.current;
    const monaco = monacoRef.current;
    if (!editor || !monaco || !generation || !sessionReady || !activeFileId) return;

    const entry = sessionRef.current?.getFileDoc(activeFileId);
    if (entry?.generation !== generation) return;

    const uri = monaco.Uri.from({ scheme: 'inmemory', authority: 'codetogether', path: '/' + roomId + '/' + activeFileId });
    const model = monaco.editor.getModel(uri) || monaco.editor.createModel(entry.yText.toString(), activeLang, uri);
    editor.setModel(model);
    const binding = new MonacoBinding(entry.yText, model, new Set([editor]), null, monaco);
    return () => {
      binding.destroy();
      if (editorRef.current === editor && editor.getModel() === model) editor.setModel(null);
      model.dispose();
    };
  }, [editorInstance, sessionRef, sessionReady, roomId, activeFileId, activeLang, generation]);

  // Cursor and Selection position tracking
  useEffect(() => {
    if (!editorReady || !editorRef.current || !sessionReady || !sessionRef.current) return;
    if (!activeFileId) return;

    const editor = editorRef.current;
    let throttleTimer = null;

    const disp = editor.onDidChangeCursorPosition((e) => {
      if (throttleTimer) return;
      throttleTimer = setTimeout(() => {
        throttleTimer = null;
        const sel = editor.getSelection();
        sessionRef.current?.sendCursorMove({
          lineNumber: e.position.lineNumber,
          column: e.position.column
        }, sel ? {
          startLineNumber: sel.startLineNumber,
          startColumn: sel.startColumn,
          endLineNumber: sel.endLineNumber,
          endColumn: sel.endColumn
        } : null);
      }, 50);
    });

    return () => {
      disp.dispose();
      if (throttleTimer) clearTimeout(throttleTimer);
    };
  }, [editorReady, sessionReady, activeFileId]);

  // Remote cursor decorations rendering
  useEffect(() => {
    if (!editorReady || !editorRef.current || !monacoRef.current) return;
    const editor = editorRef.current;
    const monaco = monacoRef.current;

    const activeCursors = remoteCursors.filter(c => c.fileId === activeFileId);
    const newDecorations = [];

    activeCursors.forEach(c => {
      if (!c.position || !c.user) return;
      const { lineNumber, column } = c.position;

      // Remote cursor decoration
      newDecorations.push({
        range: new monaco.Range(lineNumber, column, lineNumber, column),
        options: {
          className: `remote-socket-cursor-${c.socketId}`,
          hoverMessage: { value: `**${c.user.name}** is editing here` },
          zIndex: 100
        }
      });

      // Remote selection decoration
      if (c.selection && (c.selection.startLineNumber !== c.selection.endLineNumber || c.selection.startColumn !== c.selection.endColumn)) {
        newDecorations.push({
          range: new monaco.Range(
            c.selection.startLineNumber,
            c.selection.startColumn,
            c.selection.endLineNumber,
            c.selection.endColumn
          ),
          options: {
            className: `remote-socket-selection-${c.socketId}`,
            zIndex: 90
          }
        });
      }
    });

    const oldDecorations = editorRef.current._remoteDecorations || [];
    editorRef.current._remoteDecorations = editor.deltaDecorations(oldDecorations, newDecorations);

  }, [editorReady, remoteCursors, activeFileId]);

  // Collaborators currently viewing this active file
  const filePeers = activeFileId ? (activeFilePresence.get(activeFileId) || []) : [];

  if (!activeFileId || openTabs.length === 0) {
    return (
      <div className="flex-1 h-full w-full bg-[#101010] flex flex-col items-center justify-center text-center p-8 select-none">
        <div className="w-16 h-16 rounded-2xl bg-indigo-500/10 border border-indigo-500/20 flex items-center justify-center mb-4 text-indigo-400">
          <FileCode className="w-8 h-8 opacity-80" />
        </div>
        <h3 className="text-base font-semibold text-white mb-1">No File Open</h3>
        <p className="text-xs text-gray-400 max-w-sm mb-6 leading-relaxed">
          Select any file from the project explorer on the left, or open a tab to start editing together in real time.
        </p>
        <div className="flex items-center space-x-2 text-[11px] text-gray-500 font-mono">
          <kbd className="px-2 py-1 bg-gray-800 rounded border border-gray-700 text-gray-300">Ctrl</kbd>
          <span>+</span>
          <kbd className="px-2 py-1 bg-gray-800 rounded border border-gray-700 text-gray-300">Enter</kbd>
          <span className="ml-1">to run the project</span>
        </div>
      </div>
    );
  }

  return (
    <div className="monaco-surface relative flex-1 h-full w-full bg-[#101010] overflow-hidden">
      {/* Floating Active Collaborator Indicators on Active File */}
      <div className="absolute top-2 right-4 z-10 flex items-center space-x-1.5 pointer-events-none bg-gray-900/85 backdrop-blur-md px-3 py-1 rounded-full border border-gray-800 shadow-xl">
        <span className="text-[10px] text-gray-400 font-medium mr-1">In this file:</span>
        {filePeers.length > 0 ? (
          filePeers.map((c, i) => (
            <div
              key={c.socketId || c.id || i}
              title={`${c.name} is viewing ${activeFileId}`}
              className="flex items-center space-x-1 px-2 py-0.5 rounded-full text-[10px] font-semibold border pointer-events-auto shadow-sm"
              style={{ 
                borderColor: `${c.color}60`, 
                backgroundColor: `${c.color}20`, 
                color: c.color 
              }}
            >
              <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: c.color }} />
              <span>{c.name.split(' ')[0]}</span>
            </div>
          ))
        ) : (
          <span className="text-[10px] text-gray-500 italic">Just you</span>
        )}

        {activeTypingUser && (
          <div className="flex items-center space-x-1 px-2.5 py-0.5 rounded-full text-[10px] font-semibold border border-indigo-500/50 bg-indigo-500/20 text-indigo-300 animate-pulse pointer-events-auto">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-400 animate-ping" />
            <span>{activeTypingUser} is typing...</span>
          </div>
        )}
      </div>

      {!canEdit && (
        <div role="status" className="absolute bottom-3 right-4 z-10 rounded-md border border-gray-800 bg-black px-3 py-1 text-xs text-gray-200">
          {connectionStatus === 'disconnected' ? 'Reconnecting. Editing will resume when connected.'
            : activeFileSync?.state === 'error' ? 'Could not sync this file. Reload the room to try again.'
            : 'Synchronizing this file…'}
        </div>
      )}
      <Editor
        height="100%"
        width="100%"
        language={activeLang}
        onMount={handleEditorDidMount}
        theme="vs-dark"
        options={{
          readOnly: !canEdit,
          fontSize: editorSettings.fontSize || 14,
          tabSize: editorSettings.tabSize || 2,
          minimap: { enabled: editorSettings.minimap ?? true },
          wordWrap: editorSettings.wordWrap || 'on',
          lineNumbers: editorSettings.lineNumbers || 'on',
          scrollBeyondLastLine: false,
          smoothScrolling: true,
          fontFamily: "'Fira Code', monospace",
          fontLigatures: true,
          cursorBlinking: 'smooth',
          cursorSmoothCaretAnimation: 'on',
          automaticLayout: true,
          padding: { top: 14, bottom: 14 },
          renderLineHighlight: 'all',
          bracketPairColorization: { enabled: true }
        }}
      />
    </div>
  );
}
