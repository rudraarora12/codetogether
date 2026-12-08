import * as Y from 'yjs';
import { io } from 'socket.io-client';
import { getSocketUrl, hostedBeta } from './config';
import { getHostedToken } from './apiFetch';

export const COLLABORATOR_COLORS = [
  { hex: '#89b4fa', name: 'Sapphire Blue', bg: 'bg-[#89b4fa]/20', border: 'border-[#89b4fa]' },
  { hex: '#cba6f7', name: 'Mauve Purple', bg: 'bg-[#cba6f7]/20', border: 'border-[#cba6f7]' },
  { hex: '#a6e3a1', name: 'Emerald Green', bg: 'bg-[#a6e3a1]/20', border: 'border-[#a6e3a1]' },
  { hex: '#f9e2af', name: 'Amber Yellow', bg: 'bg-[#f9e2af]/20', border: 'border-[#f9e2af]' },
  { hex: '#f38ba8', name: 'Coral Rose', bg: 'bg-[#f38ba8]/20', border: 'border-[#f38ba8]' },
  { hex: '#89dceb', name: 'Sky Cyan', bg: 'bg-[#89dceb]/20', border: 'border-[#89dceb]' },
  { hex: '#fab387', name: 'Peach Orange', bg: 'bg-[#fab387]/20', border: 'border-[#fab387]' }
];

export function getRandomColor(seed = 0) {
  return COLLABORATOR_COLORS[Math.abs(seed) % COLLABORATOR_COLORS.length];
}

/**
 * Initializes multi-file real-time collaboration session using Yjs and Socket.IO.
 */
export function createCollaborationSession(roomId, user, options = {}) {
  const socketUrl = options.socketUrl || getSocketUrl();
  const userColor = user?.color || getRandomColor(Math.floor(Math.random() * COLLABORATOR_COLORS.length)).hex;

  // Multi-doc map: fileId -> { ydoc, yText, isSynced }
  const fileDocs = new Map();

  // Socket cursor map: socketId -> cursorData
  const socketCursors = new Map();
  const cursorListeners = new Set();

  let joined = false;
  let currentActiveFileId = options.initialFileId || null;

  // Connect Socket.IO
  const socket = io(socketUrl, {
    ...(hostedBeta && { auth: callback => getHostedToken().then(token => callback({ token }), () => callback({})) }),
    query: { roomId, userId: user?.id, userName: user?.name },
    transports: ['polling', 'websocket'],
    timeout: 7000,
    reconnection: true,
    reconnectionAttempts: 15,
    reconnectionDelay: 1000
  });

  const notifyCursorListeners = () => {
    const list = Array.from(socketCursors.values()).filter(c => c.fileId === currentActiveFileId);
    cursorListeners.forEach(cb => cb(list));
  };

  const updateSocketCursorStyles = (cursorData) => {
    const { socketId, user: cursorUser } = cursorData;
    if (!cursorUser) return;
    const color = /^#[0-9a-f]{6}$/i.test(cursorUser.color) ? cursorUser.color : '#89b4fa';
    const name = CSS.escape(cursorUser.name || 'Teammate');
    const styleId = `socket-cursor-style-${socketId}`;
    let styleTag = document.getElementById(styleId);

    if (!styleTag) {
      styleTag = document.createElement('style');
      styleTag.id = styleId;
      document.head.appendChild(styleTag);
    }

    styleTag.textContent = `
      .remote-socket-cursor-${socketId} {
        position: absolute;
        border-left: 2px solid ${color} !important;
        height: 100%;
        box-sizing: border-box;
      }
      .remote-socket-cursor-${socketId}::before {
        content: '${name}';
        position: absolute;
        top: -18px;
        left: -2px;
        background-color: ${color};
        color: #0f111a;
        font-size: 10px;
        font-family: 'Fira Code', monospace;
        font-weight: 700;
        padding: 1px 4px;
        border-radius: 3px;
        white-space: nowrap;
        pointer-events: none;
        z-index: 100;
        box-shadow: 0 2px 6px rgba(0,0,0,0.4);
      }
      .remote-socket-cursor-${socketId}::after {
        position: absolute;
        content: ' ';
        border: 3px solid ${color};
        border-radius: 4px;
        left: -4px;
        top: -5px;
      }
      .remote-socket-selection-${socketId} {
        background-color: ${color}33 !important;
      }
    `;
  };

  function createFileDoc(fileId) {
    const ydoc = new Y.Doc();
    const entry = { ydoc, yText: ydoc.getText('monaco'), generation: null, synced: false };
    ydoc.on('update', (update, origin) => {
      if (origin !== socket && joined && entry.synced && socket.connected) {
        socket.emit('yjs:update', { fileId, generation: entry.generation, update });
      }
    });
    return entry;
  }

  function requestFileSync(fileId, entry) {
    entry.synced = false;
    options.onFileSync?.(fileId, { state: 'syncing', generation: entry.generation });
    socket.emit('yjs:sync-step-1', {
      fileId, generation: entry.generation, stateVector: Y.encodeStateVector(entry.ydoc)
    });
  }

  function getFileDoc(fileId) {
    if (!fileDocs.has(fileId)) {
      const entry = createFileDoc(fileId);
      fileDocs.set(fileId, entry);
      if (joined) requestFileSync(fileId, entry);
    }
    return fileDocs.get(fileId);
  }

  socket.on('connect', () => {
    socket.emit('room:join', {
      roomId,
      user: {
        id: user?.id || socket.id,
        name: user?.name || 'Teammate',
        avatar: user?.avatar,
        color: userColor,
        isOwner: options.isOwner ?? false
      },
      activeFileId: currentActiveFileId
    });
  });

  function markDisconnected() {
    joined = false;
    for (const entry of fileDocs.values()) entry.synced = false;
    options.onConnectionStatus?.('disconnected');
  }
  socket.on('disconnect', markDisconnected);
  socket.on('connect_error', markDisconnected);
  socket.on('room:error', markDisconnected);

  socket.on('yjs:sync-step-2', ({ fileId, diff, stateVector, generation, error }) => {
    let entry = fileDocs.get(fileId);
    if (!entry) return;
    if (error) {
      options.onFileSync?.(fileId, { state: 'error', generation: entry.generation });
      return;
    }

    try {
      if (entry.generation && generation !== entry.generation) {
        entry.ydoc.destroy();
        entry = createFileDoc(fileId);
        fileDocs.set(fileId, entry);
      }
      Y.applyUpdate(entry.ydoc, new Uint8Array(diff), socket);
      if (entry.generation === generation && stateVector) {
        const pending = Y.encodeStateAsUpdate(entry.ydoc, new Uint8Array(stateVector));
        socket.emit('yjs:update', { fileId, generation, update: pending });
      }
      entry.generation = generation;
      entry.synced = true;
      options.onFileSync?.(fileId, { state: 'synced', generation });
    } catch (error) {
      options.onFileSync?.(fileId, { state: 'error', generation: entry.generation });
      console.warn('[Collaboration] Could not synchronize file:', fileId, error);
    }
  });
  // Live real-time update for a file
  socket.on('yjs:update', ({ fileId, update, generation }) => {
    const docEntry = fileDocs.get(fileId);
    if (!docEntry?.synced || !update || generation !== docEntry.generation) return;

    try {
      Y.applyUpdate(docEntry.ydoc, new Uint8Array(update), socket);
    } catch (e) {
      console.warn(`[Collaboration] Socket update error for ${fileId}:`, e);
    }
  });

  // Participant updates
  socket.on('room:joined', (data) => {
    joined = true;
    options.onConnectionStatus?.('connected');
    fileDocs.forEach((entry, fileId) => requestFileSync(fileId, entry));
    options.onRoomJoined?.(data);
    options.onParticipantsUpdate?.(data.participants || []);
    options.onAssignmentNotices?.(data.assignmentNotices ?? []);
    if (data.runStatus) options.onProjectStatus?.(data.runStatus);
    if (data.chatHistory) options.onChatHistory?.(data.chatHistory);
  });

  socket.on('assignments:notices', notices => {
    options.onAssignmentNotices?.(notices);
  });

  socket.on('room:peer-joined', (data) => {
    options.onPeerJoined?.(data.user);
    options.onParticipantsUpdate?.(data.participants || []);
  });

  socket.on('room:peer-left', (data) => {
    options.onPeerLeft?.(data.user);
    options.onParticipantsUpdate?.(data.participants || []);
    if (data.socketId) {
      socketCursors.delete(data.socketId);
      notifyCursorListeners();
    }
  });

  socket.on('room:participants-updated', (data) => {
    options.onParticipantsUpdate?.(data.participants || []);
  });

  // Cursor updates
  socket.on('cursor:update', (data) => {
    socketCursors.set(data.socketId, data);
    updateSocketCursorStyles(data);
    notifyCursorListeners();
  });

  socket.on('cursor:remove', (data) => {
    socketCursors.delete(data.socketId);
    const styleTag = document.getElementById(`socket-cursor-style-${data.socketId}`);
    if (styleTag) styleTag.remove();
    notifyCursorListeners();
  });

  // Project file tree sync
  socket.on('files:tree-updated', (data) => {
    options.onFileTreeUpdate?.(data);
  });

  // Shared project execution streaming
  socket.on('project:output', (logEntry) => {
    options.onProjectOutput?.(logEntry);
  });

  socket.on('project:status', (statusMeta) => {
    options.onProjectStatus?.(statusMeta);
  });

  // Chat
  socket.on('chat:message', (msg) => {
    options.onChatMessage?.(msg);
  });

  // Typing
  socket.on('typing:start', (data) => {
    options.onTypingStart?.(data);
  });

  socket.on('typing:stop', (data) => {
    options.onTypingStop?.(data);
  });

  // Switch active file awareness
  function switchActiveFile(fileId) {
    currentActiveFileId = fileId;
    if (socket.connected) {
      socket.emit('file:active', { fileId });
    }
    notifyCursorListeners();
  }

  // Send cursor update
  function sendCursorMove(position, selection) {
    if (!socket.connected || !currentActiveFileId) return;
    socket.emit('cursor:move', {
      fileId: currentActiveFileId,
      position,
      selection
    });
  }

  // Send chat message
  function sendChatMessage(text) {
    if (!socket.connected || !text?.trim()) return;
    const msg = {
      id: `msg-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      senderId: user?.id || 'me',
      senderName: user?.name || 'You',
      avatar: user?.avatar,
      color: userColor,
      text: text.trim(),
      timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    };
    socket.emit('chat:message', msg);
  }

  function onCursorsChange(callback) {
    cursorListeners.add(callback);
    return () => cursorListeners.delete(callback);
  }

  function destroy() {
    socket.disconnect();
    for (const entry of fileDocs.values()) entry.ydoc.destroy();
    fileDocs.clear();
    cursorListeners.clear();
    socketCursors.clear();
  }

  return {
    roomId,
    socket,
    getFileDoc,
    switchActiveFile,
    sendCursorMove,
    sendChatMessage,
    onCursorsChange,
    destroy
  };
}
