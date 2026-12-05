import { posix as path } from 'node:path';

const jsExtensions = ['.js', '.jsx', '.ts', '.tsx', '.mjs', '.cjs', '.mts', '.cts', '.json'];
const jsSource = /\.[cm]?[jt]sx?$/i;
const jsImport = /^\s*(?:import\s*(?:[^;'"]{1,240}\s+from\s+)?|export\s+(?:\*|\{[^}]{0,200}\})\s+from\s+|\}\s+from\s+)(['"])(\.{1,2}\/[^'"\r\n]+)\1/;
const pythonImport = /^\s*from\s+(\.+)([A-Za-z_]\w*(?:\.[A-Za-z_]\w*)*)\s+import\b/;
const literalRoute = /^\s*(?:@[\w.]+|(?:app|router))\.(get|post|put|patch|delete|head|options)\(\s*(['"])(\/[^'"\r\n]*)\2/gim;
const apiClientCall = /\b(?:api|axios)\.(get|post|put|patch|delete|head|options)\(\s*(['"])(\/[^'"\r\n]*)\2/g;
const fetchCall = /\bfetch\(\s*(['"])(\/[^'"\r\n]*)\1\s*(,\s*\{[^}]*\}|\))/g;

export function pathInArea(file, area) {
  return area.endsWith('/') ? file.startsWith(area) : file === area;
}

function resolveImport(file, line) {
  if (jsSource.test(file)) {
    const match = jsImport.exec(line);
    if (!match) return null;
    const specifier = match[2];
    const target = path.join(path.dirname(file), specifier.split(/[?#]/, 1)[0]);
    const extension = path.extname(target);
    const candidates = [target];
    if (!extension) {
      candidates.push(...jsExtensions.map(ext => target + ext));
      candidates.push(...jsExtensions.map(ext => path.join(target, 'index' + ext)));
      candidates.push(path.join(target, 'package.json'));
    } else if (extension === '.js') {
      candidates.push(target.slice(0, -3) + '.ts', target.slice(0, -3) + '.tsx');
    } else if (extension === '.mjs' || extension === '.cjs') {
      candidates.push(target.slice(0, -2) + 'ts');
    }
    return { specifier, candidates };
  }

  const match = file.endsWith('.py') && pythonImport.exec(line);
  if (!match) return null;
  const parent = '../'.repeat(Math.max(0, match[1].length - 1));
  const target = path.join(path.dirname(file), parent, match[2].replaceAll('.', '/'));
  return {
    specifier: match[1] + match[2],
    candidates: [target + '.py', path.join(target, '__init__.py')],
    namespace: target + '/'
  };
}

function findApiCalls(sources) {
  const calls = new Map();
  for (const { file, lines } of sources) {
    if (!jsSource.test(file)) continue;
    for (const [index, line] of lines.entries()) {
      const caller = { file, line: index + 1 };
      for (const match of line.matchAll(apiClientCall)) {
        calls.set(match[1].toUpperCase() + ' ' + match[3].split(/[?#]/, 1)[0], caller);
      }
      for (const match of line.matchAll(fetchCall)) {
        const method = match[3].match(/\bmethod\s*:\s*['"]([A-Za-z]+)['"]/)?.[1];
        calls.set((method ?? 'GET').toUpperCase() + ' ' + match[2].split(/[?#]/, 1)[0], caller);
      }
    }
  }
  return calls;
}

function inspectContracts(tasks, entries, read, calls) {
  return tasks.flatMap(task => {
    if (!task.contract) return [];
    const { method, route, file } = task.contract;
    const exists = entries.has(file);
    const content = exists ? read(file) : null;
    const declarations = content === null ? [] : [...content.matchAll(literalRoute)];
    if (declarations.some(match => match[1].toUpperCase() === method && match[3] === route)) return [];

    const waiting = task.status !== 'done';
    let message = `${method} ${route} has no matching literal route in ${file}.`;
    if (!exists) message = `Implementation file ${file} is missing for ${method} ${route}.`;
    else if (!declarations.length) message = `Verify ${method} ${route} in ${file}. The check could not find a literal route declaration.`;
    const caller = calls.get(method + ' ' + route);
    if (caller) message = `${caller.file} calls ${method} ${route}. ${message}`;
    return [{
      id: 'contract:' + task.id,
      kind: 'contract',
      state: waiting ? 'waiting' : exists && !declarations.length ? 'verify' : 'issue',
      taskId: task.id,
      file: caller?.file ?? (exists ? file : null),
      line: caller?.line,
      message
    }];
  });
}

export function getIntegrationChecks(tasks, files, activeFile, readFile) {
  const tasksById = new Map(tasks.map(task => [task.id, task]));
  const entries = new Set(files.map(file => file.path));
  const directories = new Set();
  for (const file of entries) {
    let parent = path.dirname(file);
    while (parent !== '.' && !directories.has(parent + '/')) {
      directories.add(parent + '/');
      parent = path.dirname(parent);
    }
  }
  const checks = tasks.flatMap(task => task.dependsOn
    .map(id => tasksById.get(id))
    .filter(dependency => dependency && dependency.status !== 'done')
    .map(dependency => ({
      id: `waiting:${task.id}:${dependency.id}`,
      kind: 'dependency',
      state: 'waiting',
      taskId: task.id,
      relatedTaskId: dependency.id,
      message: `“${task.title}” is waiting on “${dependency.title}”.`
    })));
  const texts = new Map();
  const read = file => {
    if (!texts.has(file)) texts.set(file, readFile(file));
    return texts.get(file);
  };
  const scoped = new Set();
  if (entries.has(activeFile)) scoped.add(activeFile);
  const areas = tasks.flatMap(task => task.paths);
  if (areas.length) {
    for (const file of entries) {
      if (scoped.size >= 40) break;
      if ((jsSource.test(file) || file.endsWith('.py')) && areas.some(area => pathInArea(file, area))) scoped.add(file);
    }
  }
  const sources = [...scoped].flatMap(file => {
    if (!jsSource.test(file) && !file.endsWith('.py')) return [];
    const source = read(file);
    if (source === null) return [];
    const stripped = source.replace(/\/\*[\s\S]*?\*\//g, comment => comment.replace(/[^\n]/g, ' '));
    return [{ file, lines: stripped.split(/\r?\n/) }];
  });
  checks.push(...inspectContracts(tasks, entries, read, findApiCalls(sources)));
  for (const { file, lines } of sources) {
    const task = tasks.find(item => item.paths.some(area => pathInArea(file, area)));
    for (const [index, line] of lines.entries()) {
      const resolved = resolveImport(file, line);
      if (!resolved || resolved.candidates.some(candidate => entries.has(candidate)) ||
          directories.has(resolved.namespace)) continue;
      const related = tasks.find(item => item.id !== task?.id &&
        item.paths.some(area => resolved.candidates.some(candidate => pathInArea(candidate, area))));
      checks.push({
        id: `import:${file}:${index}`,
        kind: 'import',
        state: related && related.status !== 'done' ? 'waiting' : 'issue',
        taskId: task?.id,
        relatedTaskId: related?.id,
        file,
        line: index + 1,
        message: `Relative import “${resolved.specifier}” has no matching file in this room.`
      });
      if (checks.length >= 100) return checks.slice(0, 100);
    }
  }
  return checks.slice(0, 100);
}
