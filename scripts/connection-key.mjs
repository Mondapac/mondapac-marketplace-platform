#!/usr/bin/env node
// Makes the wrapping key of a pilot on one computer (ADR-0080 decision 3): 32 random bytes in
// .local/connection-key.txt, readable by its owner only. It seals the keys that an admin saves in
// Settings > Connections. An existing file is never changed: the saved keys could not be read any more.
// Prints where the file is, never what it holds.
import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const folder = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../.local');
const file = path.join(folder, 'connection-key.txt');

mkdirSync(folder, { recursive: true });
try {
  writeFileSync(file, `${randomBytes(32).toString('base64url')}\n`, { flag: 'wx', mode: 0o600 });
  console.log(`Made ${path.relative(process.cwd(), file)}. Keep it, and never send it to anybody.`);
} catch (error) {
  if (error.code !== 'EEXIST') throw error;
  console.log(`Kept the existing key in ${path.relative(process.cwd(), file)}.`);
}
