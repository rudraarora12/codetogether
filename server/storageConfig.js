import 'dotenv/config';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const configured = process.env.CODETOGETHER_STORAGE_DIR?.trim();
if (process.env.NODE_ENV === 'production' && (!configured || !path.isAbsolute(configured))) {
  throw new Error('Set CODETOGETHER_STORAGE_DIR to the absolute path of the persistent volume.');
}

export const storageDir = configured ? path.resolve(configured) : fileURLToPath(new URL('./storage', import.meta.url));
