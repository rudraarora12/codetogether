const blockedFolders = new Set(['node_modules', 'dist', 'build', '__pycache__', 'coverage', 'vendor']);
const textExtension = /\.(?:[cm]?[jt]sx?|py|java|kts?|go|rs|rb|php|cs|swift|c|cc|cpp|h|hpp|vue|svelte|html?|s?css|less|json|ya?ml|toml|mdx?|txt|xml|sql|sh|bash)$/i;
const textFilename = /^(?:Dockerfile|Makefile|Gemfile|Procfile)$/;

export const ASSISTANT_FILE_LIMIT = 6;
export const ASSISTANT_FILE_BYTES = 24 * 1024;
export const ASSISTANT_REQUEST_LENGTH = 3000;

export function isAssistantFile(path) {
  if (typeof path !== 'string' || !path || path.length > 400 || /[\\:<>"|?*\u0000-\u001f]/.test(path)) return false;
  const segments = path.toLowerCase().split('/');
  if (segments.some(segment => !segment || segment.startsWith('.') || /[. ]$/.test(segment) || blockedFolders.has(segment))) return false;
  const filename = segments.at(-1);
  if (/(?:^|[._-])(?:secrets?|credentials?|service[-_]?accounts?|private[-_]?keys?)(?:[._-]|$)|(?:-lock\.json|\.min\.[jt]s)$/i.test(filename)) return false;
  return textExtension.test(filename) || textFilename.test(path.split('/').at(-1));
}
