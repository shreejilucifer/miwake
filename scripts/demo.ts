// npm run demo: opens the review on a sample change to an invented shop.
import { spawn } from 'node:child_process';
import path from 'node:path';
import { makeSample } from './sample.ts';

const dir = makeSample();
console.log(`Sample shop created in ${dir}`);
spawn(process.execPath, [path.resolve(import.meta.dirname, '../src/cli.ts'), ...process.argv.slice(2)], { cwd: dir, stdio: 'inherit' }).on('exit', c => process.exit(c ?? 0));
process.on('SIGINT', () => {}); // the review stops itself
