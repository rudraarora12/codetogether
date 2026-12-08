import React, { useEffect, useState } from 'react';
import { useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { RoomProvider, useRoom } from '../context/RoomContext';
import RoomHeader from '../components/RoomHeader';
import ActivityBar from '../components/ActivityBar';
import FileExplorer from '../components/FileExplorer';
import SearchPanel from '../components/SearchPanel';
import EditorTabs from '../components/EditorTabs';
import CodeEditor from '../components/CodeEditor';
import RightSidebar from '../components/RightSidebar';
import TerminalPanel from '../components/TerminalPanel';
import PreviewPanel from '../components/PreviewPanel';
import InviteModal from '../components/InviteModal';
import SettingsModal from '../components/SettingsModal';
import FileHistoryModal from '../components/FileHistoryModal';
import ProjectAssistantModal from '../components/ProjectAssistantModal';
import AssignmentPopup from '../components/AssignmentPopup';
import { getBackendUrl, hostedBeta } from '../services/config';
import { apiFetch } from '../services/apiFetch';

function FullProjectEditorWorkspace() {
  const { 
    roomId, 
    roomName, 
    isOwner,
    collaborators, 
    isChatOpen,
    isSidebarOpen,
    activeSidebarTab,
    activeFileId,
    createFile,
    isPreviewOpen
  } = useRoom();

  const [isInviteOpen, setIsInviteOpen] = useState(false);
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isHistoryOpen, setIsHistoryOpen] = useState(false);
  const [isAssistantOpen, setIsAssistantOpen] = useState(false);

  useEffect(() => {
    const handleHistoryShortcut = event => {
      const isHistoryKey = event.code === 'KeyH' || event.key?.toLowerCase() === 'h';
      const primaryShortcut = event.ctrlKey && event.shiftKey && !event.altKey && !event.metaKey;
      const previousShortcut = event.ctrlKey && event.altKey && !event.shiftKey && !event.metaKey;
      if (!isHistoryKey || event.repeat || event.isComposing || (!primaryShortcut && !previousShortcut)) return;
      if (document.querySelector('dialog[open]') && !isHistoryOpen) return;
      event.preventDefault();
      event.stopPropagation();
      setIsHistoryOpen(open => !open);
    };
    window.addEventListener('keydown', handleHistoryShortcut, true);
    return () => window.removeEventListener('keydown', handleHistoryShortcut, true);
  }, [isHistoryOpen]);

  const handleNewFile = () => {
    const fileName = prompt('Enter new file name (e.g. src/index.js):');
    if (fileName && fileName.trim()) {
      createFile(fileName.trim());
    }
  };

  return (
    <div className="editor-workspace flex flex-col h-dvh overflow-hidden bg-black">
      {/* 1. Top Toolbar */}
      <RoomHeader
        onOpenInvite={() => setIsInviteOpen(true)}
        onOpenSettings={() => setIsSettingsOpen(true)}
        onOpenHistory={() => setIsHistoryOpen(true)}
        onOpenAssistant={() => setIsAssistantOpen(true)}
      />
      <AssignmentPopup />

      {/* 2. Main Collaborative IDE Body */}
      <div className="relative flex-1 flex overflow-hidden min-h-0">
        {/* Leftmost Activity Bar */}
        <ActivityBar
          onOpenInvite={() => setIsInviteOpen(true)}
          onOpenSettings={() => setIsSettingsOpen(true)}
        />

        {/* Collapsible Left Sidebar (Explorer / Search) */}
        {isSidebarOpen && (
          <div className="editor-explorer panel-enter w-64 max-w-[280px] h-full flex flex-col min-w-0 shrink-0">
            {activeSidebarTab === 'search' ? (
              <SearchPanel />
            ) : (
              <FileExplorer />
            )}
          </div>
        )}

        {/* Center Monaco Editor & Execution Drawers */}
        <div className="flex-1 flex flex-col min-w-0 overflow-hidden bg-[#101010]">
          {/* Multiple File Tabs Bar */}
          <EditorTabs onNewFileClick={handleNewFile} />

          {/* Editor and Optional Live Web Preview Stage */}
          <div className="flex-1 flex min-h-0 relative overflow-hidden">
            {/* Monaco Code Editor */}
            <div className="flex-1 h-full min-w-0 relative">
              <CodeEditor />
            </div>

            {/* Split Web Application Preview Panel */}
            <PreviewPanel />
          </div>

          {/* Bottom Shared Execution Terminal Drawer */}
          <TerminalPanel />
        </div>

        {/* 3. Right Sidebar: Collaborators & Team Chat */}
        {isChatOpen && (
          <RightSidebar onOpenInvite={() => setIsInviteOpen(true)} />
        )}
      </div>

      {/* Prominent Invite Teammates Dialog */}
      <InviteModal
        isOpen={isInviteOpen}
        onClose={() => setIsInviteOpen(false)}
        roomId={roomId}
        roomName={roomName}
        collaborators={collaborators}
        isOwner={isOwner}
      />

      {/* Workspace Settings Dialog */}
      <SettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
      />
      <FileHistoryModal
        isOpen={isHistoryOpen}
        onClose={() => setIsHistoryOpen(false)}
        roomId={roomId}
        fileId={activeFileId}
      />
      {isAssistantOpen && <ProjectAssistantModal onClose={() => setIsAssistantOpen(false)} />}
    </div>
  );
}

function RoomInvitation({ roomId }) {
  const [name, setName] = useState('');
  const [guest, setGuest] = useState(null);
  const [joining, setJoining] = useState(false);
  const [error, setError] = useState('');

  async function joinRoom(event) {
    event.preventDefault();
    if (!name.trim() || joining) return;
    setJoining(true);
    setError('');
    try {
      const response = await fetch(`${getBackendUrl()}/api/rooms/${encodeURIComponent(roomId)}`);
      if (response.status === 404) {
        setError('This room could not be found. Ask your teammate for a new link.');
        return;
      }
      if (!response.ok) throw new Error('Room request failed');
      const id = Array.from(crypto.getRandomValues(new Uint32Array(4)), value => value.toString(16)).join('-');
      setGuest({ id: `guest-${id}`, name: name.trim() });
    } catch {
      setError('Could not connect to the room. Check your connection and try again.');
    } finally {
      setJoining(false);
    }
  }

  if (guest) {
    return (
      <RoomProvider roomId={roomId} guest={guest}>
        <FullProjectEditorWorkspace />
      </RoomProvider>
    );
  }

  return (
    <main className="auth-page grid min-h-screen place-items-center px-4">
      <form onSubmit={joinRoom} className="w-full max-w-sm space-y-4 rounded-xl border border-gray-800 bg-[#0f0f0f] p-6">
        <h1 className="text-xl font-semibold text-white">Join project room</h1>
        <label className="block space-y-2 text-sm text-gray-300">
          <span>Your display name</span>
          <input autoComplete="nickname" required maxLength={60} value={name}
            onChange={event => setName(event.target.value)}
            className="w-full rounded-lg border border-gray-700 bg-gray-950 px-3 py-2 text-white" />
        </label>
        {error && <p role="alert" className="text-sm text-red-300">{error}</p>}
        <button disabled={!name.trim() || joining} className="action-primary w-full">
          {joining ? 'Joining…' : 'Join room'}
        </button>
      </form>
    </main>
  );
}

function HostedRoom({ roomId, invite }) {
  const navigate = useNavigate();
  const [status, setStatus] = useState('loading');
  useEffect(() => {
    const controller = new AbortController();
    const url = `${getBackendUrl()}/api/rooms/${encodeURIComponent(roomId)}`;
    apiFetch(invite ? url + '/join' : url, {
      signal: controller.signal,
      ...(invite && { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ token: invite }) })
    }).then(response => {
      if (controller.signal.aborted) return;
      if (!response.ok) {
        setStatus(response.status === 404 ? 'This room or invite is unavailable. Ask the owner for a new link.'
          : 'Could not open the room. Reload to try again.');
      } else if (invite) {
        navigate(`/room/${encodeURIComponent(roomId)}`, { replace: true });
      } else {
        setStatus('ready');
      }
    }).catch(() => {
      if (!controller.signal.aborted) setStatus('Could not connect to the room server. Reload to try again.');
    });
    return () => controller.abort();
  }, [roomId, invite, navigate]);

  if (status !== 'ready') return <p className="p-8" role={status === 'loading' ? 'status' : 'alert'}>{status === 'loading' ? 'Opening room…' : status}</p>;
  return <RoomProvider roomId={roomId}><FullProjectEditorWorkspace /></RoomProvider>;
}

export default function EditorPage() {
  const { roomId } = useParams();
  const [searchParams] = useSearchParams();
  if (hostedBeta) return <HostedRoom roomId={roomId} invite={searchParams.get('invite')} />;
  if (searchParams.get('invite') === '1') return <RoomInvitation key={roomId} roomId={roomId} />;

  return (
    <RoomProvider roomId={roomId || 'proj-default'}>
      <FullProjectEditorWorkspace />
    </RoomProvider>
  );
}
