import dotenv from 'dotenv';
dotenv.config();

import express from 'express';
import http from 'http';
import { Server } from 'socket.io';
import cors from 'cors';
import helmet from 'helmet';
import * as Y from 'yjs';
import fs from 'fs';
import path from 'path';
import os from 'os';
import { execSync } from 'child_process';
import { randomBytes } from 'node:crypto';
import { createHostedAccess, hosted } from './hostedAccess.js';
import { storageDir as STORAGE_DIR } from './storageConfig.js';
import { createFileHistory } from './fileHistory.js';
import { AssignmentError, createRoomAssignments } from './roomAssignments.js';
import { getIntegrationChecks } from './integrationChecks.js';
import { AssistantError, createRoomAssistant } from './roomAssistant.js';
import { ASSISTANT_FILE_BYTES, isAssistantFile } from '../src/services/assistantFiles.js';

import {
  connectDatabase,
  getDatabaseStatus,
  isDatabaseConnected,
  closeDatabase,
  Room as RoomModel,
  ProjectFile as ProjectFileModel,
  ChatMessage as ChatMessageModel
} from './db.js';

import {
  storeProjectFiles,
  getRoomProjectDir,
  getFlatFileList,
  readProjectFile,
  writeProjectFile,
  createProjectFile,
  createProjectFolder,
  renameProjectEntry,
  deleteProjectEntry,
  generateProjectZip,
  detectProjectType,
  detectLanguage,
  sanitizeRelativePath
} from './projectStore.js';

import {
  startProjectExecution,
  stopProjectExecution,
  stopAllProjectExecutions,
  restartProjectExecution,
  getProjectExecutionStatus
} from './sandboxRunner.js';

const app = express();
const server = http.createServer(app);

// Allowed origins for CORS (Vercel production domains, local dev, public tunnels)
const allowedOrigins = process.env.FRONTEND_URL
  ? process.env.FRONTEND_URL.split(',').map(s => s.trim().replace(/\/$/, ''))
  : ['http://localhost:5173', 'http://localhost:5174', 'http://127.0.0.1:5173'];
if (hosted && (!process.env.FRONTEND_URL || !allowedOrigins.every(origin => {
  try { const url = new URL(origin); return url.protocol === 'https:' && url.origin === origin; } catch { return false; }
}))) {
  throw new Error('Hosted beta requires FRONTEND_URL to contain only exact HTTPS frontend origins.');
}

function isOriginAllowed(origin) {
  if (!origin) return true;
  return !hosted || allowedOrigins.includes(origin);
}

const corsOptions = {
  origin: (origin, callback) => {
    callback(null, isOriginAllowed(origin));
  },
  credentials: true,
  methods: ['GET', 'POST', 'PUT', 'DELETE', 'OPTIONS']
};

const io = new Server(server, {
  allowRequest: (request, callback) => callback(null, isOriginAllowed(request.headers.origin)),
  cors: {
    origin: (origin, callback) => {
      callback(null, isOriginAllowed(origin));
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'DELETE']
  },
  maxHttpBufferSize: 1e8 // 100MB
});

app.use(helmet({
  crossOriginResourcePolicy: { policy: "cross-origin" },
  contentSecurityPolicy: false // Required for Monaco editor web workers & application preview
}));
app.use(cors(corsOptions));

const ROOMS_FILE = path.join(STORAGE_DIR, 'rooms.json');
const fileHistory = createFileHistory(STORAGE_DIR);
const roomAssignments = createRoomAssignments(STORAGE_DIR);

if (!fs.existsSync(STORAGE_DIR)) {
  fs.mkdirSync(STORAGE_DIR, { recursive: true });
}
fs.accessSync(STORAGE_DIR, fs.constants.W_OK);

// In-memory Room Metadata Store
let roomsStore = new Map();

try {
  if (fs.existsSync(ROOMS_FILE)) {
    const raw = fs.readFileSync(ROOMS_FILE, 'utf-8');
    const parsed = JSON.parse(raw);
    Object.entries(parsed).forEach(([id, room]) => {
      roomsStore.set(id, room);
    });
    console.log(`[Storage] Loaded ${roomsStore.size} persisted rooms from disk.`);
  }
} catch (e) {
  if (hosted) throw e;
  console.warn('[Storage] Could not load rooms.json, initializing fresh store:', e.message);
}

function saveRoomsToDisk() {
  try {
    const obj = Object.fromEntries(roomsStore);
    fs.writeFileSync(ROOMS_FILE + '.tmp', JSON.stringify(obj, null, 2), 'utf-8');
    fs.renameSync(ROOMS_FILE + '.tmp', ROOMS_FILE);
  } catch (e) {
    console.error('[Storage] Error saving rooms to disk:', e.message);
    if (hosted) throw e;
  }
}

const access = createHostedAccess(STORAGE_DIR, roomsStore);

async function requireIdentity(req, res, next) {
  if (!hosted) return next();
  const token = req.get('Authorization')?.match(/^Bearer (\S+)$/i)?.[1];
  req.actor = await access.identify(token);
  if (!req.actor) return res.status(401).json({ error: 'Sign in with a verified account that has access to this site.' });
  next();
}

app.use('/api/rooms', requireIdentity);
app.get('/api/session', requireIdentity, (req, res) => res.json({ user: req.actor ?? null }));
app.use(express.json({ limit: '50mb' }));
app.use(express.urlencoded({ extended: true, limit: '50mb' }));

io.use(async (socket, next) => {
  if (!hosted) return next();
  socket.data.actor = await access.identify(socket.handshake.auth?.token);
  next(socket.data.actor ? undefined : new Error('Sign in with a verified account that has access to this site.'));
});

// Connect to MongoDB Atlas (if MONGODB_URI is provided in environment)
connectDatabase(hosted ? '' : process.env.MONGODB_URI).then(async (result) => {
  if (result && result.connected) {
    try {
      const dbRooms = await RoomModel.find({}).lean();
      dbRooms.forEach(r => {
        if (!roomsStore.has(r.roomId)) {
          roomsStore.set(r.roomId, { ...r, id: r.roomId });
        }
      });
      console.log(`[Database] Synced ${dbRooms.length} rooms from MongoDB Atlas.`);
    } catch (err) {
      console.warn('[Database] Sync warning:', err.message);
    }
  }
});

async function persistRoomToDatabase(roomId, roomData, files = []) {
  if (!isDatabaseConnected()) return;
  try {
    await RoomModel.findOneAndUpdate(
      { roomId },
      { ...roomData, roomId },
      { upsert: true, new: true }
    );
    if (files.length > 0) {
      const ops = files.map(f => ({
        updateOne: {
          filter: { roomId, path: f.path || f.name },
          update: { 
            $set: { 
              roomId, 
              path: f.path || f.name, 
              name: f.name || path.basename(f.path || f.name),
              content: typeof f.content === 'string' ? f.content : '',
              size: f.size || (typeof f.content === 'string' ? f.content.length : 0),
              isDirectory: !!f.isDirectory
            } 
          },
          upsert: true
        }
      }));
      await ProjectFileModel.bulkWrite(ops);
    }
    console.log(`[Database] Persisted room ${roomId} and ${files.length} files to MongoDB Atlas.`);
  } catch (err) {
    console.warn(`[Database] Error persisting room ${roomId} to MongoDB:`, err.message);
  }
}

// Multi-file Y.Docs per file: key = `${roomId}::${fileId}`
const fileDocs = new Map();

// Room metadata Y.Docs / Maps (chat, meta)
const roomMetaDocs = new Map();

function getOrCreateFileDoc(roomId, fileId, initialContent = null) {
  const key = `${roomId}::${fileId}`;
  if (!fileDocs.has(key)) {
    const doc = new Y.Doc();
    const yText = doc.getText('monaco');

    const content = initialContent ?? readProjectFile(roomId, fileId);
    if (content) yText.insert(0, content.replace(/\r\n?/g, '\n'));
    fileDocs.set(key, doc);
  }
  return fileDocs.get(key);
}

// Debounced auto-save per file to persist collaborative edits to disk
const fileSaveDebouncers = new Map();

function flushFileSave(key) {
  const pending = fileSaveDebouncers.get(key);
  if (!pending) return;
  const { roomId, fileId, timer } = pending;
  clearTimeout(timer);
  const doc = fileDocs.get(key);
  if (doc) {
    writeProjectFile(roomId, fileId, doc.getText('monaco').toString());
    io.to(roomId).emit('assignments:changed');
  }
  try {
    fileHistory.flush(roomId, fileId);
  } catch (error) {
    console.warn('[File history] Could not save revisions:', error.message);
  }
  fileSaveDebouncers.delete(key);
}

function flushRoomSaves(roomId) {
  for (const key of fileSaveDebouncers.keys()) {
    if (!roomId || key.startsWith(roomId + '::')) flushFileSave(key);
  }
}

function scheduleFileAutoSave(roomId, fileId) {
  const key = roomId + '::' + fileId;
  clearTimeout(fileSaveDebouncers.get(key)?.timer);
  const timer = setTimeout(() => {
    try {
      flushFileSave(key);
    } catch (error) {
      console.error('[AutoSave] Could not save', fileId, error.message);
    }
  }, 250);
  fileSaveDebouncers.set(key, { roomId, fileId, timer });
}

function publishFileChange(roomId, actor, fileId, doc, update, before, after, sender) {
  const audience = sender ? sender.to(roomId) : io.to(roomId);
  audience.emit('yjs:update', { fileId, generation: doc.guid, update });
  scheduleFileAutoSave(roomId, fileId);
  try {
    fileHistory.record(roomId, fileId, {
      id: String(actor.id).slice(0, 120),
      name: String(actor.name).slice(0, 120)
    }, before, after);
  } catch (error) {
    console.warn('[File history] Could not record edit:', error.message);
  }
}

const assistant = createRoomAssistant({
  readFile(roomId, fileId) {
    if (!roomsStore.has(roomId) || !isAssistantFile(fileId)) {
      throw new AssistantError(404, 'Project file is unavailable.');
    }
    try {
      const root = fs.realpathSync(getRoomProjectDir(roomId));
      const filename = path.join(root, fileId);
      const stats = fs.statSync(filename);
      if (!stats.isFile() || fs.realpathSync(filename) !== filename) {
        throw new AssistantError(400, 'Select a regular file from this project.');
      }
      if (stats.size > ASSISTANT_FILE_BYTES) throw new AssistantError(400, 'Each AI file must be 24 KB or smaller.');
      const doc = getOrCreateFileDoc(roomId, fileId);
      const content = doc.getText('monaco').toString();
      if (Buffer.byteLength(content) > ASSISTANT_FILE_BYTES ||
          /\u0000|-----BEGIN [A-Z ]*PRIVATE KEY-----/.test(content)) {
        throw new AssistantError(400, 'This file exceeds the AI limit or contains unsupported data.');
      }
      return { doc, content };
    } catch (error) {
      if (error instanceof AssistantError) throw error;
      throw new AssistantError(404, 'A selected project file is unavailable. Refresh the file selection.');
    }
  },
  publishEdit(roomId, actor, { path: fileId, doc, content, index, before, after }) {
    const yText = doc.getText('monaco');
    const vector = Y.encodeStateVector(doc);
    doc.transact(() => {
      if (before.length) yText.delete(index, before.length);
      if (after.length) yText.insert(index, after);
    });
    publishFileChange(roomId, actor, fileId, doc, Y.encodeStateAsUpdate(doc, vector), content, yText.toString());
  }
});

// Connected Room Participants: roomId -> Map<socketId, { user, activeFileId, joinedAt }>
const roomParticipants = new Map();

function notifyAssignmentRecipients(roomId, recipients) {
  if (recipients.length === 0) return;
  const pending = new Map();
  for (const [socketId, participant] of roomParticipants.get(roomId) ?? []) {
    if (!recipients.includes(participant.id)) continue;
    if (!pending.has(participant.id)) pending.set(participant.id, roomAssignments.getNotices(roomId, participant.id));
    io.sockets.sockets.get(socketId)?.emit('assignments:notices', pending.get(participant.id));
  }
}

// Chat message history per room: roomId -> Array<ChatMessage>
const roomChatHistory = new Map();

// -------------------------------------------------------------
// REST APIs
// -------------------------------------------------------------

// 1. Health check & Diagnostics endpoint
app.get(['/api/health', '/health'], (req, res) => {
  res.json({
    status: 'ok',
    uptime: process.uptime(),
    database: getDatabaseStatus(),
    activeRooms: roomsStore.size,
    projectAIConfigured: assistant.configured,
    ...(process.env.RENDER_GIT_COMMIT && { revision: process.env.RENDER_GIT_COMMIT.slice(0, 12) }),
    environment: process.env.NODE_ENV || 'development',
    timestamp: new Date().toISOString()
  });
});

// Network discovery for hackathon teammate invitations
app.get('/api/network-info', (req, res) => {
  if (hosted) return res.sendStatus(404);
  const nets = os.networkInterfaces();
  const ips = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        ips.push({ interface: name, address: net.address });
      }
    }
  }
  res.json({
    localIp: ips[0]?.address || 'localhost',
    allIps: ips,
    backendPort: PORT,
    clientPort: 5173
  });
});

// 2. Upload an Entire Project Folder -> Create One Collaborative Room
app.post('/api/rooms/project', (req, res) => {
  try {
    const { 
      projectName, 
      files = [], 
      user, 
      roomId: requestedId,
      runConfig
    } = req.body;

    if (!files || !Array.isArray(files) || files.length === 0) {
      return res.status(400).json({ error: 'At least one project file is required.' });
    }

    if (files.length > 1000) {
      return res.status(400).json({ error: 'Exceeded maximum limit of 1000 project files.' });
    }

    const roomId = hosted ? `proj-${randomBytes(16).toString('hex')}` : requestedId || `proj-${Math.random().toString(36).substring(2, 8)}`;
    const owner = req.actor ?? user;
    const finalProjectName = (projectName || 'Shared Project').trim();

    // Detect framework & project type
    const filePaths = files.map(f => f.path || f.name);
    const detected = detectProjectType(filePaths);

    // Store files to disk
    storeProjectFiles(roomId, files);

    // Find default entry file for initial tab
    const flatFiles = getFlatFileList(roomId);
    let defaultEntryFile = flatFiles.find(f => 
      f.name === 'App.jsx' || 
      f.name === 'main.jsx' || 
      f.name === 'index.js' || 
      f.name === 'server.js' || 
      f.name === 'main.py' || 
      f.name === 'app.py' || 
      f.name === 'index.html'
    );
    if (!defaultEntryFile && flatFiles.length > 0) {
      defaultEntryFile = flatFiles[0];
    }

    const room = {
      id: roomId,
      name: finalProjectName,
      projectType: detected.type,
      projectTypeName: detected.name,
      primaryLanguage: detected.language,
      badgeColor: detected.color,
      isWeb: detected.isWeb,
      runCommand: runConfig?.command || detected.runCommand,
      defaultPort: runConfig?.port || detected.defaultPort,
      defaultFile: defaultEntryFile ? defaultEntryFile.path : null,
      totalFiles: flatFiles.length,
      owner: {
        id: owner?.id || 'owner-creator',
        name: owner?.name || 'Project Lead',
        avatar: owner?.avatar
      },
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    roomsStore.set(roomId, room);
    saveRoomsToDisk();
    persistRoomToDatabase(roomId, room, flatFiles);

    // Pre-initialize Y.Docs for uploaded files
    files.forEach(f => {
      const safePath = sanitizeRelativePath(f.path || f.name);
      if (safePath && typeof f.content === 'string') {
        getOrCreateFileDoc(roomId, safePath, f.content);
      }
    });

    console.log(`[Project Created] Room: ${roomId} ("${room.name}"), ${flatFiles.length} files, Type: ${room.projectTypeName}`);

    res.status(201).json({
      success: true,
      roomId,
      room,
      files: flatFiles,
      invitationUrl: `/room/${roomId}`
    });
  } catch (err) {
    console.error('[CreateProject Error]', err);
    res.status(500).json({ error: `Failed to create project room: ${err.message}` });
  }
});

// Single file upload fallback for backward compatibility
app.post('/api/rooms', (req, res) => {
  const { file, user, roomId: requestedId } = req.body;
  if (!file || !file.name) {
    return res.status(400).json({ error: 'Valid file name is required.' });
  }

  const roomId = hosted ? `proj-${randomBytes(16).toString('hex')}` : requestedId || `proj-${Math.random().toString(36).substring(2, 8)}`;
  const owner = req.actor ?? user;
  const files = [{
    path: file.name,
    name: file.name,
    content: file.content || `// ${file.name}\n`
  }];

  const detected = detectProjectType([file.name]);
  storeProjectFiles(roomId, files);

  const room = {
    id: roomId,
    name: `${file.name} Project`,
    projectType: detected.type,
    projectTypeName: detected.name,
    primaryLanguage: file.language || detected.language,
    badgeColor: detected.color,
    isWeb: detected.isWeb,
    runCommand: detected.runCommand,
    defaultFile: file.name,
    totalFiles: 1,
    owner: {
      id: owner?.id || 'owner-creator',
      name: owner?.name || 'Project Lead',
      avatar: owner?.avatar
    },
    createdAt: new Date().toISOString()
  };

  roomsStore.set(roomId, room);
  saveRoomsToDisk();
  getOrCreateFileDoc(roomId, file.name, file.content);

  res.status(201).json({
    success: true,
    roomId,
    room,
    files: getFlatFileList(roomId),
    invitationUrl: `/room/${roomId}`
  });
});

// Look up rooms already known to this browser without listing server projects.
app.post('/api/rooms/summaries', (req, res) => {
  const { roomIds } = req.body ?? {};
  if (!Array.isArray(roomIds) || roomIds.length > 30 ||
      roomIds.some(id => typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,120}$/.test(id))) {
    return res.status(400).json({ error: 'Supply up to 30 valid room IDs.' });
  }

  const rooms = [...new Set(roomIds)].flatMap(id => {
    const room = roomsStore.get(id);
    if (!room || !access.canAccess(id, req.actor)) return [];
    return [{
      id,
      name: room.name,
      projectType: room.projectType,
      projectTypeName: room.projectTypeName,
      primaryLanguage: room.primaryLanguage,
      collaboratorsCount: roomParticipants.get(id)?.size ?? 0
    }];
  });

  res.json({ rooms });
});

app.post('/api/rooms/:roomId/join', (req, res) => {
  const { roomId } = req.params;
  if (!hosted || !access.redeem(roomId, req.actor, req.body?.token)) {
    return res.status(404).json({ error: 'This room or invite is unavailable. Ask the owner for a new link.' });
  }
  res.json({ success: true });
});

app.use('/api/rooms/:roomId', (req, res, next) => {
  if (!access.canAccess(req.params.roomId, req.actor)) return res.status(404).json({ error: 'Room not found.' });
  next();
});

function requireAssistantAccess(req, res, next) {
  if (!roomsStore.has(req.params.roomId)) return res.status(404).json({ error: 'Room not found.' });
  if (!hosted) {
    const isLoopback = value => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(value);
    const forwarded = req.get('X-CodeTogether-Client-Address');
    const origin = req.get('Origin');
    if (!isLoopback(req.socket.remoteAddress) || (forwarded && !isLoopback(forwarded)) ||
        (origin && !/^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin))) {
      return res.status(403).json({ error: 'Open CodeTogether on localhost to use Project AI in local mode.' });
    }
  }
  req.assistantActor = req.actor ?? { id: 'local', name: 'Local user' };
  next();
}

app.post('/api/rooms/:roomId/assistant', requireAssistantAccess, async (req, res, next) => {
  const controller = new AbortController();
  res.once('close', () => controller.abort());
  try {
    const result = await assistant.suggest(req.params.roomId, req.assistantActor.id, req.body ?? {}, controller.signal);
    if (!controller.signal.aborted) res.json(result);
  } catch (error) {
    if (controller.signal.aborted) return;
    if (error instanceof AssistantError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.post('/api/rooms/:roomId/assistant/apply', requireAssistantAccess, (req, res, next) => {
  try {
    res.json(assistant.apply(req.params.roomId, req.assistantActor, req.body?.proposalId));
  } catch (error) {
    if (error instanceof AssistantError) return res.status(error.status).json({ error: error.message });
    next(error);
  }
});

app.post('/api/rooms/:roomId/invites', (req, res) => {
  if (!hosted || !access.isOwner(req.params.roomId, req.actor)) {
    return res.status(403).json({ error: 'Only the room owner can create a hosted invite.' });
  }
  res.status(201).json(access.invite(req.params.roomId));
});

// 3. Get Room Details, Project Tree, and Collaborators
app.get('/api/rooms/:roomId', async (req, res) => {
  const { roomId } = req.params;
  let room = roomsStore.get(roomId);

  if (!room && isDatabaseConnected()) {
    try {
      const dbRoom = await RoomModel.findOne({ roomId }).lean();
      if (dbRoom) {
        room = { ...dbRoom, id: dbRoom.roomId };
        roomsStore.set(roomId, room);
        // Restore files from MongoDB if not currently on disk
        const dbFiles = await ProjectFileModel.find({ roomId }).lean();
        if (dbFiles.length > 0) {
          storeProjectFiles(roomId, dbFiles);
        }
      }
    } catch (e) {
      console.warn(`[Database] Error restoring room ${roomId}:`, e.message);
    }
  }

  if (!room) {
    return res.status(404).json({ error: 'Room not found or expired.' });
  }

  const files = getFlatFileList(roomId);
  const participants = Array.from(roomParticipants.get(roomId)?.values() || []);
  const runStatus = getProjectExecutionStatus(roomId);

  res.json({
    ...room,
    files,
    collaborators: participants,
    collaboratorsCount: participants.length,
    runStatus
  });
});

// 4. File CRUD APIs
// List all files in project
app.get('/api/rooms/:roomId/files', (req, res) => {
  const { roomId } = req.params;
  try {
    const files = getFlatFileList(roomId);
    res.json({ files });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

// Read file content
app.get(['/api/rooms/:roomId/file-history', '/api/rooms/:roomId/file-history/:versionId'], (req, res) => {
  const { roomId, versionId } = req.params;
  const fileId = req.query.path;
  if (!roomsStore.has(roomId)) return res.status(404).json({ error: 'Room not found.' });
  try {
    if (typeof fileId !== 'string' || !fileId || sanitizeRelativePath(fileId) !== fileId) {
      return res.status(400).json({ error: 'Select a valid project file.' });
    }
    readProjectFile(roomId, fileId);
  } catch {
    return res.status(404).json({ error: 'Project file not found.' });
  }

  if (!versionId) return res.json({ versions: fileHistory.list(roomId, fileId) });
  const version = fileHistory.get(roomId, fileId, versionId);
  if (!version) return res.status(404).json({ error: 'This version is no longer in the file history.' });
  res.json(version);
});

app.get('/api/rooms/:roomId/file-content', (req, res) => {
  const { roomId } = req.params;
  const filePath = req.query.path;

  if (!filePath) {
    return res.status(400).json({ error: 'File path parameter is required.' });
  }

  try {
    const key = `${roomId}::${filePath}`;
    // If Y.Doc exists in memory, return live buffer
    if (fileDocs.has(key)) {
      const content = fileDocs.get(key).getText('monaco').toString();
      return res.json({ path: filePath, content });
    }

    const content = readProjectFile(roomId, filePath);
    res.json({ path: filePath, content });
  } catch (err) {
    res.status(404).json({ error: err.message });
  }
});

// Create new file
app.post('/api/rooms/:roomId/files', (req, res) => {
  const { roomId } = req.params;
  const { path: filePath, content = '' } = req.body;

  if (!filePath) {
    return res.status(400).json({ error: 'File path is required.' });
  }

  try {
    createProjectFile(roomId, filePath, content);
    getOrCreateFileDoc(roomId, filePath, content);

    const files = getFlatFileList(roomId);
    // Broadcast file tree update to all peers in room
    io.to(roomId).emit('files:tree-updated', { files, action: 'create', path: filePath });

    res.status(201).json({ success: true, path: filePath, files });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Create new folder
app.post('/api/rooms/:roomId/folders', (req, res) => {
  const { roomId } = req.params;
  const { path: folderPath } = req.body;

  if (!folderPath) {
    return res.status(400).json({ error: 'Folder path is required.' });
  }

  try {
    createProjectFolder(roomId, folderPath);
    const files = getFlatFileList(roomId);
    io.to(roomId).emit('files:tree-updated', { files, action: 'create-folder', path: folderPath });
    res.status(201).json({ success: true, path: folderPath, files });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Rename file or folder
app.put('/api/rooms/:roomId/files/rename', (req, res) => {
  const { roomId } = req.params;
  const { oldPath, newPath } = req.body;

  if (!oldPath || !newPath) {
    return res.status(400).json({ error: 'Both oldPath and newPath are required.' });
  }

  try {
    flushRoomSaves(roomId);
    renameProjectEntry(roomId, oldPath, newPath);
    try {
      fileHistory.move(roomId, sanitizeRelativePath(oldPath), sanitizeRelativePath(newPath));
    } catch (error) {
      console.warn('[File history] Could not move revisions:', error.message);
    }

    const oldPrefix = roomId + '::' + sanitizeRelativePath(oldPath);
    const newPrefix = roomId + '::' + sanitizeRelativePath(newPath);
    for (const key of Array.from(fileDocs.keys())) {
      if (key !== oldPrefix && !key.startsWith(oldPrefix + '/')) continue;
      fileDocs.set(newPrefix + key.slice(oldPrefix.length), fileDocs.get(key));
      fileDocs.delete(key);
    }

    const files = getFlatFileList(roomId);
    io.to(roomId).emit('files:tree-updated', { files, action: 'rename', oldPath, newPath });

    res.json({ success: true, oldPath, newPath, files });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// Delete file or folder
app.delete('/api/rooms/:roomId/files', (req, res) => {
  const { roomId } = req.params;
  const filePath = req.query.path;

  if (!filePath) {
    return res.status(400).json({ error: 'Path query is required.' });
  }

  try {
    flushRoomSaves(roomId);
    deleteProjectEntry(roomId, filePath);
    try {
      fileHistory.archive(roomId, sanitizeRelativePath(filePath));
    } catch (error) {
      console.warn('[File history] Could not archive revisions:', error.message);
    }
    const prefix = roomId + '::' + sanitizeRelativePath(filePath);
    for (const key of fileDocs.keys()) {
      if (key !== prefix && !key.startsWith(prefix + '/')) continue;
      clearTimeout(fileSaveDebouncers.get(key)?.timer);
      fileSaveDebouncers.delete(key);
      fileDocs.get(key).destroy();
      fileDocs.delete(key);
    }

    const files = getFlatFileList(roomId);
    io.to(roomId).emit('files:tree-updated', { files, action: 'delete', path: filePath });

    res.json({ success: true, path: filePath, files });
  } catch (err) {
    res.status(400).json({ error: err.message });
  }
});

// 5. Download complete project as ZIP
app.get('/api/rooms/:roomId/download', async (req, res) => {
  const { roomId } = req.params;
  const room = roomsStore.get(roomId);

  try {
    flushRoomSaves(roomId);

    const zipBuffer = await generateProjectZip(roomId, room?.name || 'codetogether-project');
    const safeProjectName = (room?.name || 'codetogether-project').replace(/[^a-zA-Z0-9_-]/g, '_');

    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename="${safeProjectName}.zip"`);
    res.send(zipBuffer);
  } catch (err) {
    res.status(500).json({ error: `Failed to create ZIP: ${err.message}` });
  }
});

// Room collaboration is available over the LAN. Running code is a host action.
function requireLocalRunner(req, res, next) {
  if (hosted) return res.status(403).json({ error: 'Project execution is available in the local app.' });
  const local = address => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(address);
  const proxiedAddress = req.get('X-CodeTogether-Client-Address');
  if (!local(req.socket.remoteAddress) || (proxiedAddress && !local(proxiedAddress))) {
    return res.status(403).json({ error: 'Open CodeTogether on localhost on the host computer to run projects.' });
  }
  const origin = req.get('Origin');
  const isLocalFrontend = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\]):517[34]$/i.test(origin ?? '');
  const isConfiguredLocalFrontend = /^https?:\/\/(localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(origin ?? '') &&
    allowedOrigins.includes(origin);
  if (origin && !isLocalFrontend && !isConfiguredLocalFrontend) {
    return res.status(403).json({ error: 'Run projects from the CodeTogether localhost tab.' });
  }
  if (!roomsStore.has(req.params.roomId)) return res.status(404).json({ error: 'Project room not found.' });
  next();
}

app.post('/api/rooms/:roomId/run', requireLocalRunner, async (req, res) => {
  const { roomId } = req.params;
  const { command, port, directory } = req.body || {};

  try {
    flushRoomSaves(roomId);

    await startProjectExecution(
      roomId, 
      { command, port, directory },
      {
        onOutput: (logEntry) => {
          io.to(roomId).emit('project:output', logEntry);
        },
        onStatusChange: (status, meta) => {
          io.to(roomId).emit('project:status', { status, ...meta });
        },
        onExit: (code) => {
          io.to(roomId).emit('project:status', { status: 'stopped', exitCode: code });
        }
      }
    );

    const currentStatus = getProjectExecutionStatus(roomId);
    res.json({ success: true, ...currentStatus });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/rooms/:roomId/stop', requireLocalRunner, async (req, res) => {
  const { roomId } = req.params;
  try {
    await stopProjectExecution(roomId);
    io.to(roomId).emit('project:status', { status: 'stopped', previewUrl: null });
    io.to(roomId).emit('project:output', { 
      text: '[Sandbox] Project execution halted by user.', 
      type: 'system', 
      timestamp: new Date().toISOString() 
    });
    res.json({ success: true, status: 'stopped' });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.post('/api/rooms/:roomId/restart', requireLocalRunner, async (req, res) => {
  const { roomId } = req.params;
  const { command, port, directory } = req.body || {};

  try {
    flushRoomSaves(roomId);
    await restartProjectExecution(
      roomId,
      { command, port, directory },
      {
        onOutput: (logEntry) => {
          io.to(roomId).emit('project:output', logEntry);
        },
        onStatusChange: (status, meta) => {
          io.to(roomId).emit('project:status', { status, ...meta });
        }
      }
    );

    const currentStatus = getProjectExecutionStatus(roomId);
    res.json({ success: true, ...currentStatus });
  } catch (err) {
    res.status(500).json({ error: err.message });
  }
});

app.get('/api/rooms/:roomId/status', (req, res) => {
  const { roomId } = req.params;
  res.json(getProjectExecutionStatus(roomId));
});

// -------------------------------------------------------------
// Real-Time Socket.IO Collaboration
// -------------------------------------------------------------

io.on('connection', (socket) => {
  let currentRoomId = null;
  let currentUser = null;
  let currentFileId = null;

  // 1. Client joins project room
  socket.on('room:join', async payload => {
    const { roomId, user: suppliedUser, activeFileId } = payload ?? {};
    let user = suppliedUser;
    if (currentRoomId) return;
    if (typeof roomId !== 'string' || !roomId) return;
    if (hosted && !access.canAccess(roomId, socket.data.actor)) {
      socket.emit('room:error', { error: 'Room not found.' });
      return;
    }
    if (hosted) user = { ...socket.data.actor, isOwner: access.isOwner(roomId, socket.data.actor) };
    currentRoomId = roomId;
    currentUser = {
      id: user?.id || socket.id,
      name: user?.name || 'Teammate',
      avatar: user?.avatar,
      color: user?.color || '#89b4fa',
      isOwner: user?.isOwner ?? false,
      activeFileId: activeFileId || null,
      socketId: socket.id
    };
    currentFileId = activeFileId || null;

    socket.join(roomId);

    if (!roomParticipants.has(roomId)) {
      roomParticipants.set(roomId, new Map());
    }
    roomParticipants.get(roomId).set(socket.id, currentUser);
    try {
      if (roomsStore.has(roomId) && roomAssignments.rememberMember(roomId, currentUser)) {
        socket.to(roomId).emit('assignments:changed');
      }
    } catch (error) {
      console.warn('[Assignments] Could not record room member:', error.message);
    }

    if (!roomChatHistory.has(roomId)) {
      if (isDatabaseConnected()) {
        try {
          const dbMsgs = await ChatMessageModel.find({ roomId }).sort({ createdAt: 1 }).limit(100).lean();
          roomChatHistory.set(roomId, dbMsgs);
        } catch (_) {
          roomChatHistory.set(roomId, []);
        }
      } else {
        roomChatHistory.set(roomId, []);
      }
    }

    const participants = Array.from(roomParticipants.get(roomId).values());
    const runStatus = getProjectExecutionStatus(roomId);
    const chatHistory = roomChatHistory.get(roomId) || [];
    let assignmentNotices = [];
    try {
      if (roomsStore.has(roomId)) assignmentNotices = roomAssignments.getNotices(roomId, currentUser.id);
    } catch (error) {
      console.warn('[Assignments] Could not load assignment notices:', error.message);
    }

    // Send full room state to the newly joined client
    socket.emit('room:joined', {
      roomId,
      participants,
      runStatus,
      chatHistory,
      assignmentNotices
    });

    // Notify other peers in room
    socket.to(roomId).emit('room:peer-joined', {
      user: currentUser,
      participants
    });

    console.log(`[Socket] ${currentUser.name} (${socket.id}) joined project room ${roomId} (active: ${currentFileId})`);
  });

  socket.on('assignments:request', (request, reply) => {
    if (typeof reply !== 'function') return;
    const roomId = currentRoomId;
    const actor = hosted ? socket.data.actor : currentUser;
    if (!actor || !roomsStore.has(roomId) || !access.canAccess(roomId, actor)) {
      return reply({ error: 'Join this project room to view team assignments.' });
    }
    const canManage = access.isOwner(roomId, actor);
    const { action, task, noticeId } = request ?? {};
    try {
      if (action === 'save' || action === 'status') {
        if (!task || typeof task !== 'object') throw new AssignmentError('Select a valid assignment.');
        if (action === 'save') {
          notifyAssignmentRecipients(roomId, roomAssignments.putTask(roomId, canManage, task));
        } else roomAssignments.setStatus(roomId, actor, canManage, task);
        io.to(roomId).emit('assignments:changed');
        return reply({ saved: true });
      }
      if (action === 'dismiss-notice') {
        if (typeof noticeId !== 'string') throw new AssignmentError('Select a valid assignment notification.');
        roomAssignments.dismissNotice(roomId, actor.id, noticeId);
        notifyAssignmentRecipients(roomId, [actor.id]);
        return reply({ dismissed: true });
      }
      if (action !== 'list') throw new AssignmentError('Unknown assignment action.');
      const board = roomAssignments.get(roomId);
      const files = getFlatFileList(roomId);
      const sizes = new Map(files.map(file => [file.path, file.size]));
      const projectRoot = fs.realpathSync(getRoomProjectDir(roomId));
      const checks = getIntegrationChecks(board.tasks, files, request.activeFileId, fileId => {
        const maxBytes = 96 * 1024;
        if (!sizes.has(fileId) || sizes.get(fileId) > maxBytes) return null;
        try {
          const filename = path.join(projectRoot, fileId);
          if (fs.realpathSync(filename) !== filename) return null;
          const live = fileDocs.get(`${roomId}::${fileId}`)?.getText('monaco').toString();
          const content = live ?? readProjectFile(roomId, fileId);
          return Buffer.byteLength(content) <= maxBytes && !content.includes('\0') ? content : null;
        } catch {
          return null;
        }
      });
      return reply({ members: board.members, tasks: board.tasks, checks, canManage });
    } catch (error) {
      if (!(error instanceof AssignmentError)) console.warn('[Assignments] Request failed:', error.message);
      return reply({ error: error instanceof AssignmentError ? error.message : 'Could not load or save team assignments.' });
    }
  });

  // 2. Active file change awareness (so teammates see who is editing which file)
  socket.on('file:active', ({ fileId }) => {
    currentFileId = fileId;
    if (currentRoomId && roomParticipants.has(currentRoomId)) {
      const userRecord = roomParticipants.get(currentRoomId).get(socket.id);
      if (userRecord) {
        userRecord.activeFileId = fileId;
      }
      const participants = Array.from(roomParticipants.get(currentRoomId).values());
      io.to(currentRoomId).emit('room:participants-updated', { participants });
    }
  });

  // Only the server seeds a collaboration document from the stored project file.
  function getRoomFileDoc(fileId) {
    if (!currentRoomId || !roomsStore.has(currentRoomId) || typeof fileId !== 'string' ||
        !fileId || sanitizeRelativePath(fileId) !== fileId) {
      throw new Error('Invalid room file');
    }
    return getOrCreateFileDoc(currentRoomId, fileId);
  }

  socket.on('yjs:sync-step-1', ({ fileId, stateVector, generation }) => {
    try {
      const doc = getRoomFileDoc(fileId);
      const diff = generation && generation !== doc.guid
        ? Y.encodeStateAsUpdate(doc)
        : Y.encodeStateAsUpdate(doc, new Uint8Array(stateVector));
      socket.emit('yjs:sync-step-2', {
        fileId, diff, generation: doc.guid, stateVector: Y.encodeStateVector(doc)
      });
    } catch (error) {
      socket.emit('yjs:sync-step-2', { fileId, error: 'Could not open this room file.' });
    }
  });

  function applyFileUpdate({ fileId, generation, update }) {
    try {
      const doc = getRoomFileDoc(fileId);
      if (!update || (generation && generation !== doc.guid)) return;
      const yText = doc.getText('monaco');
      const before = yText.toString();
      const bytes = new Uint8Array(update);
      let changed = false;
      const markChanged = () => { changed = true; };
      doc.on('update', markChanged);
      try {
        Y.applyUpdate(doc, bytes);
      } finally {
        doc.off('update', markChanged);
      }
      if (!changed) return;
      publishFileChange(currentRoomId, currentUser, fileId, doc, bytes, before, yText.toString(), socket);
    } catch (error) {
      console.warn('[Yjs] Could not apply file update:', fileId, error.message);
    }
  }

  socket.on('yjs:sync-step-2', ({ fileId, diff }) => applyFileUpdate({ fileId, update: diff }));
  socket.on('yjs:update', applyFileUpdate);
  // 4. Remote Cursors and Selections per File
  socket.on('cursor:move', (data) => {
    if (!currentRoomId || !data) return;
    socket.to(currentRoomId).emit('cursor:update', {
      socketId: socket.id,
      user: currentUser,
      fileId: data.fileId,
      position: data.position,
      selection: data.selection
    });
  });

  // 5. Real-time Team Chat
  socket.on('chat:message', (message) => {
    if (!currentRoomId || !message) return;
    if (hosted) {
      if (typeof message.text !== 'string' || !message.text.trim()) return;
      message = {
        id: randomBytes(16).toString('hex'), senderId: currentUser.id,
        senderName: currentUser.name, avatar: currentUser.avatar, color: currentUser.color,
        text: message.text.trim().slice(0, 4000), timestamp: new Date().toLocaleTimeString()
      };
    }
    if (!roomChatHistory.has(currentRoomId)) {
      roomChatHistory.set(currentRoomId, []);
    }
    const history = roomChatHistory.get(currentRoomId);
    history.push(message);
    if (history.length > 200) history.shift();

    io.to(currentRoomId).emit('chat:message', message);

    if (isDatabaseConnected()) {
      ChatMessageModel.create({
        roomId: currentRoomId,
        id: message.id || `msg-${Date.now()}`,
        senderId: message.senderId || currentUser?.id || 'anon',
        senderName: message.senderName || currentUser?.name || 'Developer',
        avatar: message.avatar || currentUser?.avatar,
        color: message.color || currentUser?.color,
        text: message.text || '',
        timestamp: message.timestamp || new Date().toLocaleTimeString()
      }).catch(err => console.warn('[MongoDB] Chat save warning:', err.message));
    }
  });

  // 6. Live Typing Indicator
  socket.on('typing:start', (data) => {
    if (!currentRoomId) return;
    socket.to(currentRoomId).emit('typing:start', {
      ...data,
      user: currentUser
    });
  });

  socket.on('typing:stop', (data) => {
    if (!currentRoomId) return;
    socket.to(currentRoomId).emit('typing:stop', {
      ...data,
      user: currentUser
    });
  });

  // 7. Client Disconnect
  socket.on('disconnect', () => {
    if (currentRoomId) {
      socket.to(currentRoomId).emit('cursor:remove', { 
        socketId: socket.id, 
        user: currentUser,
        fileId: currentFileId 
      });

      if (roomParticipants.has(currentRoomId)) {
        roomParticipants.get(currentRoomId).delete(socket.id);
        const remaining = Array.from(roomParticipants.get(currentRoomId).values());

        socket.to(currentRoomId).emit('room:peer-left', {
          socketId: socket.id,
          user: currentUser,
          participants: remaining
        });
      }
    }
  });
});

const PORT = process.env.PORT || 5001;

function freePortIfOccupied(port) {
  try {
    if (process.platform === 'win32') {
      const output = execSync(`netstat -ano | findstr :${port}`, { stdio: ['pipe', 'pipe', 'ignore'] }).toString();
      const lines = output.split('\n');
      const pids = new Set();
      for (const line of lines) {
        if (/LISTENING|Listen/i.test(line)) {
          const parts = line.trim().split(/\s+/);
          const pid = parts[parts.length - 1];
          if (pid && pid !== '0' && parseInt(pid, 10) !== process.pid) {
            pids.add(pid);
          }
        }
      }
      for (const pid of pids) {
        try {
          console.log(`[Auto-Recovery] Terminating stale process (PID ${pid}) on port ${port}...`);
          execSync(`taskkill /F /PID ${pid}`, { stdio: 'ignore' });
        } catch (_) {}
      }
      return pids.size > 0;
    } else {
      execSync(`fuser -k ${port}/tcp`, { stdio: 'ignore' });
      return true;
    }
  } catch (_) {
    return false;
  }
}

let retryCount = 0;

function startListening() {
  server.listen(PORT, '0.0.0.0', () => {
    console.log(`===============================================`);
    console.log(`CodeTogether Full Project Collaboration Engine`);
    console.log(`Server listening on port ${PORT}`);
    console.log(`Storage root: ${STORAGE_DIR}`);
    console.log(`===============================================`);
  });
}

server.on('error', (err) => {
  if (hosted) {
    console.error('[Server Error]', err);
    process.exitCode = 1;
    return;
  }
  if (err.code === 'EADDRINUSE') {
    if (retryCount === 0) {
      retryCount++;
      console.log(`[Auto-Recovery] Port ${PORT} is occupied. Automatically clearing stale process...`);
      freePortIfOccupied(PORT);
      setTimeout(() => {
        try { server.close(); } catch (_) {}
        console.log(`[Auto-Recovery] Retrying bind on port ${PORT}...`);
        startListening();
      }, 700);
    } else {
      console.log(`[Notice] Port ${PORT} already in use. Ensure prior instance is stopped.`);
    }
  } else {
    console.error('[Server Error]', err);
  }
});

// Production error handler middleware (prevents leaking internal stack traces)
app.use((err, req, res, next) => {
  console.error('[Unhandled Express Error]', err);
  const status = err.status || 500;
  res.status(status).json({
    error: process.env.NODE_ENV === 'production' 
      ? 'An unexpected internal error occurred.' 
      : (err.message || 'Internal server error')
  });
});

async function gracefulShutdown(signal) {
  console.log(`[Server] Received ${signal}. Starting graceful shutdown...`);
  try { flushRoomSaves(); } catch (error) { console.error('[AutoSave]', error.message); }
  await stopAllProjectExecutions();
  server.close(async () => {
    console.log('[Server] HTTP and Socket server closed cleanly.');
    try {
      await closeDatabase();
      console.log('[Server] Database connections closed.');
    } catch (_) {}
    process.exit(0);
  });

  setTimeout(() => {
    console.error('[Server] Forced shutdown due to lingering connections.');
    process.exit(1);
  }, 8000).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));

startListening();

export { app, server, io };
