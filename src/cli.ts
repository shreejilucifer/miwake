#!/usr/bin/env node
import { randomBytes } from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import { parseArgs } from 'node:util';
import { git, isValue, review, saveDecision, type Review } from './repo.ts';

const HELP = `miwake: review the decisions in a change, not every line

  miwake [open]            open the visual review in your browser
  miwake check             list open decisions and broken ones (exit 1 if any are broken or answered "no")
  miwake decide <id> yes|no [note]
  miwake export <file>     save the visual review as one HTML file (it contains your code)

  --base <ref>   compare against this (default: where this branch left main)
  --head <ref>   review this version instead of the files on disk
  --strict       with check, also fail (exit 2) while decisions are unanswered`;

const { values: o, positionals: [cmd = 'open', ...args] } = parseArgs({ allowPositionals: true, options: { base: { type: 'string' }, head: { type: 'string' }, strict: { type: 'boolean' }, port: { type: 'string' }, help: { type: 'boolean', short: 'h' } } });
if (o.help || cmd === 'help') { console.log(HELP); process.exit(0); }

const tryGit = (cwd: string, ...a: string[]) => { try { return git(cwd, ...a).trim(); } catch { return ''; } };
function baseOf(cwd: string) {
  if (o.base) return tryGit(cwd, 'merge-base', o.base, o.head ?? 'HEAD') || o.base;
  for (const b of ['origin/HEAD', 'origin/main', 'main', 'origin/master', 'master']) { const m = tryGit(cwd, 'merge-base', b, o.head ?? 'HEAD'); if (m) return m; }
  return 'HEAD';
}
export const page = (r: Review, token = '') => fs.readFileSync(new URL('./view.html', import.meta.url), 'utf8').replace('/*DATA*/null', () => JSON.stringify({ ...r, token }).replace(/</g, '\\u003c').replace(/\u2028|\u2029/g, ' '));

async function main(): Promise<number> {
  const cwd = tryGit(process.cwd(), 'rev-parse', '--show-toplevel'); if (!cwd) { console.error('This is not a git repository.'); return 3; }
  for (const ref of [o.base, o.head]) if (ref && (ref.startsWith('-') || !tryGit(cwd, 'rev-parse', '--verify', '--quiet', `${ref}^{commit}`))) { console.error(`Git doesn't know "${ref}".`); return 3; }
  const base = baseOf(cwd), r = await review(cwd, base, o.head);
  if (cmd === 'check') {
    for (const w of r.warnings) console.log(`! ${w}`);
    for (const b of r.broken) console.log(`${b.missing ? '? ' : 'x '}${b.id} (${b.question}: ${b.answer}): ${b.why}`);
    const open = r.cards.filter(c => !isValue(c) && !c.answer), no = r.cards.filter(c => c.answer === 'no');
    for (const c of no) console.log(`x ${c.id} ${c.file}:${c.line} ${c.unit}: ${c.title}. You answered no, so it still needs fixing.`);
    for (const c of open) console.log(`- ${c.id} ${c.file}:${c.line} ${c.unit}: ${c.title}\n    before: ${c.before}\n    now:    ${c.now}`);
    console.log(`\n${open.length} open, ${no.length} to fix, ${r.broken.filter(b => !b.missing).length} broken. ${r.totals.values} changed values and ${r.totals.lines} changed lines in total.`);
    return r.broken.some(b => !b.missing) || no.length ? 1 : o.strict && open.length ? 2 : 0;
  }
  if (cmd === 'decide') {
    const [id, answer, ...note] = args, c = r.cards.find(c => c.id === id);
    if (answer !== 'yes' && answer !== 'no') { console.error('Answer yes or no: miwake decide <id> yes|no [note]'); return 3; }
    if (!c) { console.error(`There is no "${id}" in this change. Run miwake check to see the ids.`); return 3; }
    const d = saveDecision(cwd, c, answer, note.join(' ')); console.log(`Saved ${d.id}: ${c.title} → ${answer}`); return 0;
  }
  if (cmd === 'export') { if (!args[0]) { console.error('Name a file to write.'); return 3; } fs.writeFileSync(args[0], page(r)); console.log(`Saved ${args[0]}`); return 0; }
  if (cmd !== 'open') { console.error(HELP); return 3; }

  const token = randomBytes(16).toString('hex');
  const server = http.createServer((q, s) => {
    const port = (server.address() as any).port, end = (code: number, body: string, type = 'application/json') => { s.writeHead(code, { 'content-type': type, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY' }); s.end(body); };
    if (![`127.0.0.1:${port}`, `localhost:${port}`].includes(q.headers.host ?? '')) return end(403, '{}'); // stops other sites reaching in
    const url = new URL(q.url!, 'http://x');
    if (q.method === 'GET' && url.pathname === '/' && url.searchParams.get('key') === token) {
      review(cwd, base, o.head).then(r2 => end(200, page(r2, token), 'text/html; charset=utf-8'), e => end(500, String(e.message), 'text/plain')); return;
    }
    if (q.method === 'POST' && url.pathname === '/answer' && q.headers['x-token'] === token) {
      let b = ''; q.on('data', x => { b += x; if (b.length > 1e5) q.destroy(); }); q.on('end', async () => {
        try { const { id, answer, note } = JSON.parse(b), c = r.cards.find(c => c.id === id) ?? (await review(cwd, base, o.head)).cards.find(c => c.id === id); if (!c || !['yes', 'no'].includes(answer)) return end(404, '{}'); end(200, JSON.stringify({ saved: saveDecision(cwd, c, answer, String(note ?? '').slice(0, 2000)).id })); } catch { end(400, '{}'); }
      }); return;
    }
    end(404, '{}');
  });
  server.listen(Number(o.port ?? 0), '127.0.0.1', () => console.log(`Review ready: http://127.0.0.1:${(server.address() as any).port}/?key=${token}\nPress Ctrl+C to stop.`));
  return new Promise(() => {});
}
main().then(c => process.exit(c), e => { console.error(e.message); process.exit(3); });
