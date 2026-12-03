import { spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import http from 'http';
import net from 'net';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import treeKill from 'tree-kill';
import { getRoomProjectDir, sanitizeRelativePath } from './projectStore.js';

const SANDBOXES_ROOT = path.join(process.cwd(), 'server', 'sandboxes');

if (!fs.existsSync(SANDBOXES_ROOT)) {
  fs.mkdirSync(SANDBOXES_ROOT, { recursive: true });
}

// Active runtimes: roomId -> RuntimeState
const activeRuntimes = new Map();
const starting = new Set();

const PREVIEW_HOST = '127.0.0.1';

async function allocatePort(requestedPort) {
  const port = requestedPort == null ? 0 : Number(requestedPort);
  if (!Number.isInteger(port) || (requestedPort != null && (port < 1024 || port > 65535))) {
    throw new Error('Choose a port between 1024 and 65535.');
  }
  const reservation = net.createServer();
  await new Promise((resolve, reject) => {
    reservation.once('error', reject);
    reservation.listen(port, PREVIEW_HOST, resolve);
  });
  try {
    return reservation.address().port;
  } finally {
    await new Promise(resolve => reservation.close(resolve));
  }
}

// Sanitize and whitelist environment variables to prevent leaking host secrets
function createRestrictedEnvironment(customEnv = {}) {
  return {
    NODE_ENV: 'development',
    PATH: process.env.PATH || '',
    ...(process.platform === 'win32' && {
      SystemRoot: process.env.SystemRoot,
      ComSpec: process.env.ComSpec,
      TEMP: process.env.TEMP,
      TMP: process.env.TMP
    }),
    npm_config_cache: path.join(SANDBOXES_ROOT, '.npm-cache'),
    LANG: 'en_US.UTF-8',
    COLORTERM: 'truecolor',
    FORCE_COLOR: '1',
    CI: 'true',
    ...customEnv
  };
}

// Copy the stored project into a fresh working directory.
function syncFilesToSandbox(roomId) {
  const sourceDir = getRoomProjectDir(roomId);
  const sandboxDir = fs.mkdtempSync(path.join(SANDBOXES_ROOT, 'run-'));

  // Recursive copy
  function copyRecursive(src, dest) {
    if (!fs.existsSync(src)) return;
    const entries = fs.readdirSync(src, { withFileTypes: true });

    for (const entry of entries) {
      if (entry.name === 'node_modules' || entry.name === '.git') continue;
      const srcPath = path.join(src, entry.name);
      const destPath = path.join(dest, entry.name);

      if (entry.isDirectory()) {
        if (!fs.existsSync(destPath)) {
          fs.mkdirSync(destPath, { recursive: true });
        }
        copyRecursive(srcPath, destPath);
      } else {
        fs.copyFileSync(srcPath, destPath);
      }
    }
  }

  try {
    // Keep the host project's package settings out of uploaded Node scripts.
    fs.writeFileSync(path.join(sandboxDir, 'package.json'), '{"private":true}');
    const projectDir = path.join(sandboxDir, 'project');
    fs.mkdirSync(projectDir);
    copyRecursive(sourceDir, projectDir);
    return sandboxDir;
  } catch (error) {
    removeRunDirectory(sandboxDir);
    throw error;
  }
}

function removeRunDirectory(dir) {
  const full = path.resolve(dir);
  if (path.dirname(full) !== SANDBOXES_ROOT || !path.basename(full).startsWith('run-')) return;
  try {
    fs.rmSync(full, { recursive: true, force: true });
  } catch (error) {
    console.warn('[Local runner] Could not remove run directory:', error.message);
  }
}

function getProjectRoot(snapshot) {
  let current = snapshot;
  while (true) {
    const entries = fs.readdirSync(current, { withFileTypes: true });
    if (entries.some(entry => entry.isFile() &&
      ['index.html', 'package.json', 'main.py', 'app.py', 'Main.java', 'main.cpp'].includes(entry.name))) return current;
    const directories = entries.filter(entry => entry.isDirectory() && !entry.name.startsWith('.'));
    if (directories.length !== 1) return current;
    current = path.join(current, directories[0].name);
  }
}

/**
 * Start project execution on the host computer.
 */
export async function startProjectExecution(roomId, options = {}, callbacks = {}) {
  if (starting.has(roomId)) throw new Error('This project is already starting.');
  if (options.command != null && typeof options.command !== 'string') throw new Error('Invalid run command.');
  if (options.directory != null && typeof options.directory !== 'string') throw new Error('Invalid run directory.');
  starting.add(roomId);
  try {
    return await launchProject(roomId, options, callbacks);
  } finally {
    starting.delete(roomId);
  }
}

async function launchProject(roomId, options, callbacks) {
  const { onOutput, onStatusChange, onExit } = callbacks;

  // If already running, stop existing instance first
  if (activeRuntimes.has(roomId)) {
    console.log(`[Sandbox] Stopping existing instance for room ${roomId} before restart`);
    await stopProjectExecution(roomId);
  }

  const allocatedPort = await allocatePort(options.port);
  const snapshot = syncFilesToSandbox(roomId);
  const projectSnapshot = path.join(snapshot, 'project');
  let sandboxDir;
  try {
    const subdirectory = options.directory?.trim();
    sandboxDir = subdirectory ? path.resolve(projectSnapshot, sanitizeRelativePath(subdirectory)) : getProjectRoot(projectSnapshot);
    const relative = path.relative(projectSnapshot, sandboxDir);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep) ||
        !fs.statSync(sandboxDir, { throwIfNoEntry: false })?.isDirectory()) {
      throw new Error('The run directory must be a folder in this project.');
    }
  } catch (error) {
    removeRunDirectory(snapshot);
    throw error;
  }

  const runtime = {
    roomId,
    sandboxDir,
    snapshot,
    port: allocatedPort,
    process: null,
    status: 'building', // 'building' | 'running' | 'stopped' | 'error'
    startTime: Date.now(),
    logs: [],
    previewUrl: null,
    isWeb: false,
    staticServer: null
  };

  activeRuntimes.set(roomId, runtime);
  onStatusChange?.(runtime.status, { port: allocatedPort });

  const appendLog = (text, type = 'stdout') => {
    const entry = { text, type, timestamp: new Date().toISOString() };
    runtime.logs.push(entry);
    if (runtime.logs.length > 2000) runtime.logs.shift();
    onOutput?.(entry);
  };

  appendLog(`[Local runner] Starting project on port ${allocatedPort}`, 'system');

  // Check if static web project
  const hasIndexHtml = fs.existsSync(path.join(sandboxDir, 'index.html'));
  const hasPackageJson = fs.existsSync(path.join(sandboxDir, 'package.json'));
  const nodeEntry = ['server.js', 'index.js', 'app.js'].find(file => fs.existsSync(path.join(sandboxDir, file)));

  let commandToRun = options.command?.trim();
  const fullStack = (!commandToRun || commandToRun === 'python main.py') &&
    ['frontend/package.json', 'backend/requirements.txt', 'backend/app/main.py']
      .every(file => fs.existsSync(path.join(sandboxDir, file)));
  const fullStackEntry = fullStack ? fileURLToPath(new URL('./runFullStack.js', import.meta.url)) : null;
  if (fullStackEntry) {
    commandToRun = 'Vite and FastAPI';
    appendLog('[Local runner] Detected a Vite frontend and FastAPI backend. Starting both services.', 'system');
  }
  let packageJson = null;
  if (hasPackageJson) {
    try {
      packageJson = JSON.parse(fs.readFileSync(path.join(sandboxDir, 'package.json'), 'utf8'));
    } catch {
      removeRunDirectory(snapshot);
      runtime.status = 'error';
      appendLog('The project package.json is invalid. Fix it before running the project.', 'stderr');
      onStatusChange?.('error', { previewUrl: null });
      return runtime;
    }
  }
  const scripts = packageJson?.scripts ?? {};
  if (commandToRun === 'npm start' && !scripts.start && scripts.dev) commandToRun = 'npm run dev';

  if (hasIndexHtml && (commandToRun === 'serve' || (!commandToRun && !hasPackageJson && !nodeEntry))) {
    const projectDir = path.resolve(getRoomProjectDir(roomId), path.relative(projectSnapshot, sandboxDir));
    removeRunDirectory(snapshot);
    runtime.snapshot = null;
    try {
      runtime.staticServer = startStaticServer(projectDir, allocatedPort);
      await new Promise((resolve, reject) => {
        runtime.staticServer.once('listening', resolve);
        runtime.staticServer.once('error', reject);
      });
      if (runtime.status === 'stopped') {
        runtime.staticServer.close();
        return runtime;
      }
      runtime.isWeb = true;
      runtime.previewUrl = `http://${PREVIEW_HOST}:${allocatedPort}/`;
      runtime.status = 'running';
      appendLog(`[Local runner] Listening at ${runtime.previewUrl}`, 'system');
      onStatusChange?.('running', { port: allocatedPort, previewUrl: runtime.previewUrl, isWeb: true });
    } catch (error) {
      if (runtime.status !== 'stopped') {
        runtime.status = 'error';
        appendLog(error.message, 'stderr');
        onStatusChange?.('error', { error: error.message, previewUrl: null });
      }
    }
    return runtime;
  }

  // Determine command if not explicitly supplied
  if (!commandToRun) {
    if (hasPackageJson) {
      if (scripts.dev) commandToRun = 'npm run dev';
      else if (scripts.start) commandToRun = 'npm start';
      else commandToRun = 'node ' + (nodeEntry || 'index.js');
    } else if (fs.existsSync(path.join(sandboxDir, 'main.py'))) {
      commandToRun = 'python main.py';
    } else if (fs.existsSync(path.join(sandboxDir, 'app.py'))) {
      commandToRun = 'python app.py';
    } else if (fs.existsSync(path.join(sandboxDir, 'Main.java'))) {
      commandToRun = 'javac Main.java && java Main';
    } else if (fs.existsSync(path.join(sandboxDir, 'main.cpp'))) {
      commandToRun = 'g++ main.cpp -o main && ./main';
    } else if (nodeEntry) {
      commandToRun = 'node ' + nodeEntry;
    } else {
      commandToRun = 'echo "No recognized runnable entry point found. Configure run command in settings."';
    }
  }

  const scriptName = commandToRun === 'npm run dev' ? 'dev' : commandToRun === 'npm start' ? 'start' : null;
  if (scriptName && /^vite(?:\s|$)/.test(scripts[scriptName]?.trim() ?? '')) {
    commandToRun += ` -- --host ${PREVIEW_HOST} --port ${allocatedPort} --strictPort`;
  }
  commandToRun = commandToRun.replaceAll('{{port}}', String(allocatedPort));

  // Pre-check for node dependencies
  if (hasPackageJson && !fs.existsSync(path.join(sandboxDir, 'node_modules'))) {
    appendLog(`[Sandbox] Dependencies not yet installed in sandbox. Installing...`, 'system');
    try {
      const installProc = spawn('npm', ['install', '--prefer-offline', '--no-audit'], {
        cwd: sandboxDir,
        env: createRestrictedEnvironment({ PORT: String(allocatedPort) }),
        shell: true
      });
      runtime.process = installProc;

      installProc.stdout.on('data', d => appendLog(d.toString(), 'stdout'));
      installProc.stderr.on('data', d => appendLog(d.toString(), 'stderr'));

      const exitCode = await new Promise((resolve, reject) => {
        installProc.once('close', resolve);
        installProc.once('error', reject);
      });
      runtime.process = null;
      if (runtime.status === 'stopped') return runtime;
      if (exitCode !== 0) throw new Error(`Dependency installation failed (exit code ${exitCode}). See project output.`);
    } catch (e) {
      runtime.process = null;
      if (runtime.status === 'stopped') return runtime;
      appendLog(e.message, 'stderr');
      runtime.status = 'error';
      onStatusChange?.('error', { error: e.message, previewUrl: null });
      removeRunDirectory(snapshot);
      return runtime;
    }
  }

  appendLog(`[Sandbox] Launching command: ${commandToRun}`, 'system');
  runtime.status = 'running';
  onStatusChange?.(runtime.status, { port: allocatedPort });

  const safeEnv = createRestrictedEnvironment({
    PORT: String(allocatedPort),
    VITE_PORT: String(allocatedPort),
    HOST: PREVIEW_HOST,
    UVICORN_HOST: PREVIEW_HOST,
    UVICORN_PORT: String(allocatedPort),
    FLASK_RUN_HOST: PREVIEW_HOST,
    FLASK_RUN_PORT: String(allocatedPort),
    CODETOGETHER_PYTHON_CACHE: path.join(SANDBOXES_ROOT, '.python-envs', createHash('sha256').update(roomId).digest('hex'))
  });

  try {
    const childOptions = {
      cwd: sandboxDir,
      env: safeEnv,
      detached: false
    };
    const child = fullStackEntry
      ? spawn(process.execPath, [fullStackEntry], childOptions)
      : spawn(commandToRun, { ...childOptions, shell: true });

    runtime.process = child;

    // Execution safety timeout
    const timeoutMs = options.timeout || 30 * 60 * 1000; // 30 minutes max
    const timeoutTimer = setTimeout(() => {
      if (runtime.process && runtime.status === 'running') {
        appendLog(`[Sandbox] Execution safety timeout reached (${Math.round(timeoutMs / 1000)}s limit). Halting sandbox process.`, 'stderr');
        stopProjectExecution(roomId);
      }
    }, timeoutMs);

    child.stdout.on('data', data => appendLog(data.toString(), 'stdout'));
    child.stderr.on('data', data => appendLog(data.toString(), 'stderr'));

    runtime.readinessTimer = setInterval(() => {
      if (runtime.status !== 'running' || runtime.previewUrl || runtime.probe) return;
      const request = http.request({ hostname: PREVIEW_HOST, port: allocatedPort, method: 'HEAD', timeout: 800 }, response => {
        response.resume();
        if (runtime.status !== 'running' || runtime.previewUrl) return;
        clearInterval(runtime.readinessTimer);
        runtime.previewUrl = `http://${PREVIEW_HOST}:${allocatedPort}/`;
        runtime.isWeb = true;
        appendLog(`[Local runner] Listening at ${runtime.previewUrl}`, 'system');
        onStatusChange?.('running', { port: allocatedPort, previewUrl: runtime.previewUrl, isWeb: true });
      });
      runtime.probe = request;
      request.on('error', () => {});
      request.once('timeout', () => request.destroy());
      request.once('close', () => { if (runtime.probe === request) runtime.probe = null; });
      request.end();
    }, 250);
    runtime.timeoutTimer = timeoutTimer;
    runtime.readinessTimer.unref();

    child.on('close', (code) => {
      clearRuntimeTimers(runtime);
      appendLog(`[Sandbox] Process exited with code ${code ?? 0}`, 'system');
      runtime.process = null;
      removeRunDirectory(snapshot);
      runtime.previewUrl = null;
      if (runtime.status !== 'stopped' && runtime.status !== 'error') {
        runtime.status = code === 0 ? 'stopped' : 'error';
        onStatusChange?.(runtime.status, { exitCode: code, previewUrl: null });
        if (code === 0) onExit?.(code);
      }
    });

    child.on('error', (err) => {
      clearRuntimeTimers(runtime);
      appendLog(`[Sandbox] Execution error: ${err.message}`, 'stderr');
      runtime.status = 'error';
      runtime.process = null;
      runtime.previewUrl = null;
      onStatusChange?.('error', { error: err.message, previewUrl: null });
    });

  } catch (err) {
    appendLog(`[Sandbox] Failed to spawn process: ${err.message}`, 'stderr');
    runtime.status = 'error';
    removeRunDirectory(snapshot);
    onStatusChange?.('error', { error: err.message, previewUrl: null });
  }

  return runtime;
}

/**
 * Start lightweight static HTTP server for pure HTML/CSS/JS projects
 */
function startStaticServer(dir, port) {
  const mimeTypes = {
    '.html': 'text/html',
    '.js': 'text/javascript',
    '.css': 'text/css',
    '.json': 'application/json',
    '.png': 'image/png',
    '.jpg': 'image/jpeg',
    '.gif': 'image/gif',
    '.svg': 'image/svg+xml',
    '.wav': 'audio/wav',
    '.mp4': 'video/mp4',
    '.woff': 'application/font-woff',
    '.ttf': 'application/font-ttf',
    '.wasm': 'application/wasm'
  };

  const srv = http.createServer((req, res) => {
    if (req.method !== 'GET' && req.method !== 'HEAD') {
      res.writeHead(405, { Allow: 'GET, HEAD' }).end();
      return;
    }
    let pathname;
    try {
      pathname = decodeURIComponent(new URL(req.url, 'http://localhost').pathname);
    } catch {
      res.writeHead(400).end();
      return;
    }
    let filePath = path.resolve(dir, '.' + pathname);
    const relative = path.relative(dir, filePath);
    if (path.isAbsolute(relative) || relative === '..' || relative.startsWith('..' + path.sep) ||
      relative.split(path.sep).some(segment => segment.startsWith('.'))) {
      res.writeHead(403);
      res.end('Access Denied');
      return;
    }

    if (fs.statSync(filePath, { throwIfNoEntry: false })?.isDirectory()) filePath = path.join(filePath, 'index.html');

    if (fs.statSync(filePath, { throwIfNoEntry: false })?.isFile()) {
      const ext = path.extname(filePath).toLowerCase();
      const contentType = mimeTypes[ext] || 'application/octet-stream';
      res.writeHead(200, { 
        'Content-Type': contentType,
        'Cache-Control': 'no-store'
      });
      if (req.method === 'HEAD') return res.end();
      fs.createReadStream(filePath).on('error', () => res.destroy()).pipe(res);
    } else {
      res.writeHead(404);
      res.end('File Not Found');
    }
  });

  srv.listen(port, PREVIEW_HOST);
  return srv;
}

function clearRuntimeTimers(runtime) {
  clearTimeout(runtime.timeoutTimer);
  clearInterval(runtime.readinessTimer);
  runtime.probe?.destroy();
}

/**
 * Stop running project for a room
 */
export async function stopProjectExecution(roomId) {
  const runtime = activeRuntimes.get(roomId);
  if (!runtime) return { success: true };

  runtime.status = 'stopped';
  runtime.previewUrl = null;
  runtime.isWeb = false;
  clearRuntimeTimers(runtime);
  if (runtime.staticServer?.listening) {
    await new Promise(resolve => {
      runtime.staticServer.close(resolve);
      runtime.staticServer.closeAllConnections();
    });
  }
  if (runtime.process?.pid) {
    const child = runtime.process;
    await new Promise((resolve, reject) => {
      treeKill(child.pid, 'SIGKILL', error => {
        if (error && child.exitCode === null && child.signalCode === null) reject(error);
        else resolve();
      });
    });
    runtime.process = null;
  }
  if (runtime.snapshot) removeRunDirectory(runtime.snapshot);
  return { success: true };
}

/**
 * Restart running project
 */
export async function restartProjectExecution(roomId, options = {}, callbacks = {}) {
  return await startProjectExecution(roomId, options, callbacks);
}

export function stopAllProjectExecutions() {
  return Promise.allSettled([...activeRuntimes.keys()].map(roomId => stopProjectExecution(roomId)));
}

/**
 * Get active runtime status for room
 */
export function getProjectExecutionStatus(roomId) {
  const runtime = activeRuntimes.get(roomId);
  if (!runtime) {
    return {
      status: 'stopped',
      logs: [],
      previewUrl: null,
      port: null,
      isWeb: false
    };
  }

  return {
    status: runtime.status,
    logs: runtime.logs,
    previewUrl: runtime.previewUrl,
    port: runtime.port,
    isWeb: runtime.isWeb
  };
}
