// Turns examples/shop into a real git repository: "before" is committed, "after" is the change waiting for review.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { git } from '../src/repo.ts';

const shop = path.resolve(import.meta.dirname, '../examples/shop');
export function commit(dir: string, message: string) {
  git(dir, 'add', '-A'); git(dir, '-c', 'user.name=sample', '-c', 'user.email=sample@example.com', '-c', 'commit.gpgsign=false', 'commit', '-qm', message);
}
export function makeSample(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'miwake-shop-'));
  fs.cpSync(path.join(shop, 'before'), dir, { recursive: true });
  git(dir, 'init', '-q', '-b', 'main'); commit(dir, 'Shop');
  fs.cpSync(path.join(shop, 'after'), dir, { recursive: true });
  return dir;
}
