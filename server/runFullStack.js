import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';

const host = '127.0.0.1';
const backend = path.resolve('backend');
const frontend = path.resolve('frontend');
const requirements = path.join(backend, 'requirements.txt');
const env = { ...process.env };
const cache = env.CODETOGETHER_PYTHON_CACHE;
let api;
let web;
let stopping = false;

function launch(program, args, cwd, options = {}) {
  return spawn(program, args, { cwd, env, stdio: 'inherit', windowsHide: true, ...options });
}

function run(label, program, args, cwd, options) {
  console.log('[Local runner] ' + label);
  return new Promise((resolve, reject) => {
    const child = launch(program, args, cwd, options);
    child.once('error', reject);
    child.once('close', code => {
      if (code === 0) resolve();
      else reject(new Error(label + ' failed (exit code ' + code + '). See the output above.'));
    });
  });
}

async function getPort() {
  const socket = net.createServer();
  await new Promise((resolve, reject) => {
    socket.once('error', reject);
    socket.listen(0, host, resolve);
  });
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

async function waitForApi(url) {
  const deadline = Date.now() + 60000;
  while (Date.now() < deadline) {
    if (api.exitCode !== null || stopping) throw new Error('The API exited before it was ready.');
    try {
      const response = await fetch(url, { method: 'HEAD', signal: AbortSignal.timeout(500) });
      if (response.status < 500) return;
    } catch {}
    await delay(200);
  }
  throw new Error('The API did not respond on the assigned local port.');
}

async function preparePython() {
  if (!cache) throw new Error('The Python environment directory was not configured.');
  const hash = createHash('sha256').update(readFileSync(requirements)).digest('hex');
  // Keep Windows native-extension paths below the legacy DLL path limit.
  const folder = path.join(path.dirname(cache), path.basename(cache).slice(0, 12), hash.slice(0, 16));
  const python = process.platform === 'win32' ? path.join(folder, 'Scripts', 'python.exe') : path.join(folder, 'bin', 'python');
  const installed = path.join(folder, '.ready');
  if (!existsSync(installed) || !existsSync(python)) {
    mkdirSync(path.dirname(folder), { recursive: true });
    await run('Creating Python environment', process.platform === 'win32' ? 'python' : 'python3', ['-m', 'venv', folder], backend);
    await run('Installing API dependencies', python, ['-m', 'pip', 'install', '-r', requirements], backend);
    writeFileSync(installed, '');
  }
  return python;
}

async function stop() {
  if (stopping) return;
  stopping = true;
  api?.kill();
  await web?.close();
}

try {
  const npm = existsSync(path.join(frontend, 'package-lock.json')) ? 'ci' : 'install';
  const [python] = await Promise.all([
    preparePython(),
    run('Installing frontend dependencies', 'npm', [npm, '--prefer-offline', '--no-audit', '--no-fund'], frontend, { shell: true })
  ]);

  if (!existsSync(path.join(backend, '.env'))) {
    env.DATABASE_URL = 'sqlite:///./.codetogether-local.sqlite3';
    env.SECRET_KEY = randomBytes(32).toString('hex');
    const hasAlembicConfig = existsSync(path.join(backend, 'alembic.ini'));
    const hasMigrations = existsSync(path.join(backend, 'alembic', 'env.py'));
    if (hasAlembicConfig) {
      await run('Applying local SQLite migrations', python, ['-m', 'alembic', 'upgrade', 'head'], backend);
    } else if (hasMigrations) {
      const migrate = 'from alembic import command; from alembic.config import Config; config = Config(); config.set_main_option("script_location", "alembic"); command.upgrade(config, "head")';
      await run('Applying local SQLite migrations from the uploaded migration files', python, ['-c', migrate], backend);
    }
    if ((hasAlembicConfig || hasMigrations) && existsSync(path.join(backend, 'data', 'seed.py'))) {
      await run('Loading the local sample catalog', python, ['data/seed.py'], backend);
    }
  }

  let apiPort;
  do { apiPort = await getPort(); } while (apiPort === Number(env.PORT));
  const target = 'http://' + host + ':' + apiPort;
  console.log('[Local runner] Starting FastAPI at ' + target);
  api = launch(python, ['-m', 'uvicorn', 'app.main:app', '--host', host, '--port', String(apiPort)], backend);
  api.once('error', error => {
    console.error(error.message);
    process.exitCode = 1;
    void stop();
  });
  api.once('exit', code => {
    if (!stopping) {
      console.error('[Local runner] FastAPI exited with code ' + code);
      process.exitCode = 1;
      void stop();
    }
  });
  await waitForApi(target);

  process.chdir(frontend);
  const { createServer } = await import(pathToFileURL(path.join(frontend, 'node_modules', 'vite', 'dist', 'node', 'index.js')).href);
  web = await createServer({
    root: frontend,
    server: {
      host, port: Number(env.PORT), strictPort: true,
      proxy: { '/api': { target, changeOrigin: true } }
    }
  });
  await web.listen();
  web.printUrls();
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
} catch (error) {
  console.error('[Local runner] ' + error.message);
  await stop();
  process.exitCode = 1;
}
