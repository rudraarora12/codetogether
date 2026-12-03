import React, { useState } from 'react';
import Modal from './Modal';
import { 
  Sliders, 
  Keyboard, 
  Sparkles, 
  Box,
} from 'lucide-react';
import { useRoom } from '../context/RoomContext';
import { showToast } from './Toast';

export default function SettingsModal({ isOpen, onClose }) {
  const { 
    editorSettings, 
    updateEditorSettings, 
    simulateActivity, 
    setSimulateActivity,
    runCommand,
    runSettings,
    saveRunSettings
  } = useRoom();

  const [activeTab, setActiveTab] = useState('editor'); // 'editor' | 'sandbox' | 'shortcuts'
  const handleSaveRun = event => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    saveRunSettings({
      command: fields.get('command').trim(),
      directory: fields.get('directory').trim(),
      port: fields.get('port') ? Number(fields.get('port')) : undefined
    });
    showToast('Local server settings saved');
    onClose();
  };

  return (
    <Modal isOpen={isOpen} onClose={onClose} title="Workspace Settings" maxWidth="max-w-xl">
      {/* Settings Navigation Tabs */}
      <div className="flex border-b border-gray-800 -mx-6 -mt-2 px-6 space-x-4 text-xs font-medium">
        <button
          onClick={() => setActiveTab('editor')}
          className={`pb-2.5 flex items-center gap-1.5 transition-colors ${
            activeTab === 'editor'
              ? 'text-cyan-400 border-b-2 border-cyan-400 font-semibold'
              : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          <Sliders className="w-3.5 h-3.5" />
          Editor & Display
        </button>
        <button
          onClick={() => setActiveTab('sandbox')}
          className={`pb-2.5 flex items-center gap-1.5 transition-colors ${
            activeTab === 'sandbox'
              ? 'text-cyan-400 border-b-2 border-cyan-400 font-semibold'
              : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          <Box className="w-3.5 h-3.5" />
          Local server
        </button>
        <button
          onClick={() => setActiveTab('shortcuts')}
          className={`pb-2.5 flex items-center gap-1.5 transition-colors ${
            activeTab === 'shortcuts'
              ? 'text-cyan-400 border-b-2 border-cyan-400 font-semibold'
              : 'text-gray-400 hover:text-gray-200'
          }`}
        >
          <Keyboard className="w-3.5 h-3.5" />
          Shortcuts
        </button>
      </div>

      <div className="pt-2 space-y-4">
        {activeTab === 'editor' && (
          <div className="space-y-4 text-xs">
            {/* Font Size */}
            <div className="flex items-center justify-between">
              <div>
                <label className="font-medium text-gray-200">Editor Font Size</label>
                <p className="text-[11px] text-gray-400">Controls Monaco code rendering size</p>
              </div>
              <div className="flex items-center space-x-2">
                <input
                  type="range"
                  min="12"
                  max="22"
                  value={editorSettings.fontSize}
                  onChange={(e) => updateEditorSettings({ fontSize: Number(e.target.value) })}
                  className="w-24 accent-indigo-500"
                />
                <span className="font-mono text-cyan-300 w-8 text-right font-medium">
                  {editorSettings.fontSize}px
                </span>
              </div>
            </div>

            {/* Tab Size */}
            <div className="flex items-center justify-between border-t border-gray-800/60 pt-3">
              <div>
                <label className="font-medium text-gray-200">Tab Indentation</label>
                <p className="text-[11px] text-gray-400">Number of spaces per indentation level</p>
              </div>
              <select
                value={editorSettings.tabSize}
                onChange={(e) => updateEditorSettings({ tabSize: Number(e.target.value) })}
                className="bg-gray-950 border border-gray-800 rounded px-2.5 py-1 text-gray-300 font-mono text-xs focus:outline-none focus:border-indigo-500"
              >
                <option value={2}>2 spaces</option>
                <option value={4}>4 spaces</option>
              </select>
            </div>

            {/* Minimap */}
            <div className="flex items-center justify-between border-t border-gray-800/60 pt-3">
              <div>
                <label className="font-medium text-gray-200">Minimap Preview</label>
                <p className="text-[11px] text-gray-400">Show bird's eye code overview on right side</p>
              </div>
              <button
                onClick={() => updateEditorSettings({ minimap: !editorSettings.minimap })}
                className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors ${
                  editorSettings.minimap ? 'bg-indigo-600 justify-end' : 'bg-gray-800 justify-start'
                }`}
              >
                <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
              </button>
            </div>

            {/* Word Wrap */}
            <div className="flex items-center justify-between border-t border-gray-800/60 pt-3">
              <div>
                <label className="font-medium text-gray-200">Word Wrap</label>
                <p className="text-[11px] text-gray-400">Wrap long code lines inside the viewport</p>
              </div>
              <button
                onClick={() =>
                  updateEditorSettings({
                    wordWrap: editorSettings.wordWrap === 'on' ? 'off' : 'on'
                  })
                }
                className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors ${
                  editorSettings.wordWrap === 'on' ? 'bg-indigo-600 justify-end' : 'bg-gray-800 justify-start'
                }`}
              >
                <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
              </button>
            </div>

            {/* Simulated Live Teammates */}
            <div className="flex items-center justify-between border-t border-gray-800/60 pt-3">
              <div>
                <label className="font-medium text-gray-200 flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
                  Simulate Live Collaborators
                </label>
                <p className="text-[11px] text-gray-400">
                  Animates teammate cursors and presence when testing solo
                </p>
              </div>
              <button
                onClick={() => setSimulateActivity(!simulateActivity)}
                className={`w-11 h-6 flex items-center rounded-full p-1 transition-colors ${
                  simulateActivity ? 'bg-cyan-600 justify-end' : 'bg-gray-800 justify-start'
                }`}
              >
                <div className="w-4 h-4 rounded-full bg-white shadow-md"></div>
              </button>
            </div>
          </div>
        )}

        {activeTab === 'sandbox' && (
          <form onSubmit={handleSaveRun} className="space-y-3 text-sm">
            <p className="text-gray-300">Run projects you trust on this computer. Changes to these settings apply on the next run.</p>
            <label className="block space-y-1">
              <span className="font-medium text-gray-300">Start command</span>
              <input name="command" defaultValue={runCommand} placeholder="Auto-detect"
                className="w-full rounded-lg border border-gray-800 bg-gray-950 px-3 py-2 font-mono text-sm text-white" />
              <span className="text-xs text-gray-400">Use <code>{'{{port}}'}</code> in a custom command to insert the assigned port.</span>
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-gray-300">Working folder</span>
              <input name="directory" defaultValue={runSettings.directory} placeholder="Auto-detect, or enter a folder such as backend"
                className="w-full rounded-lg border border-gray-800 bg-gray-950 px-3 py-2 font-mono text-sm text-white" />
            </label>
            <label className="block space-y-1">
              <span className="font-medium text-gray-300">Port</span>
              <input type="number" name="port" min={1024} max={65535} defaultValue={runSettings.port} placeholder="Choose a free port automatically"
                className="w-full rounded-lg border border-gray-800 bg-gray-950 px-3 py-2 font-mono text-sm text-white" />
            </label>
            <button type="submit" className="action-primary">Save settings</button>
          </form>
        )}

        {activeTab === 'shortcuts' && (
          <div className="space-y-2 text-xs">
            {[
              { key: 'Ctrl + Enter', desc: 'Run the project locally' },
              { key: 'Ctrl + S', desc: 'Trigger document synchronization' },
              { key: 'Ctrl + `', desc: 'Toggle terminal / console output drawer' },
              { key: 'Ctrl + B', desc: 'Toggle file explorer sidebar' },
              { key: 'Ctrl + P', desc: 'Quick open file switcher' },
              { key: 'Ctrl + /', desc: 'Toggle line comment in Monaco editor' }
            ].map((shortcut, i) => (
              <div
                key={i}
                className="flex items-center justify-between p-2 rounded-lg bg-gray-900/40 border border-gray-800/60"
              >
                <span className="text-gray-300">{shortcut.desc}</span>
                <kbd className="px-2 py-0.5 rounded bg-gray-800 border border-gray-700 font-mono text-cyan-300 text-[11px]">
                  {shortcut.key}
                </kbd>
              </div>
            ))}
          </div>
        )}
      </div>
    </Modal>
  );
}
