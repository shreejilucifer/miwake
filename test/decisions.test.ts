import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { diffOf, git, isValue, recipe, review, saveDecision } from '../src/repo.ts';
import { extract } from '../src/extract.ts';

const cli = path.resolve(import.meta.dirname, '../src/cli.ts'), made: string[] = [];
after(() => { for (const d of made) fs.rmSync(d, { recursive: true, force: true }); setTimeout(() => process.exit(), 50); });
function repo(files: Record<string, string>) {
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-')); made.push(d);
  const put = (f: Record<string, string>) => { for (const [k, v] of Object.entries(f)) { fs.mkdirSync(path.dirname(path.join(d, k)), { recursive: true }); fs.writeFileSync(path.join(d, k), v); } };
  put(files); git(d, 'init', '-q', '-b', 'main'); git(d, 'add', '.'); git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'x'); return { d, put };
}
const run = (d: string, ...a: string[]) => { try { return { code: 0, out: execFileSync('node', [cli, ...a], { cwd: d, encoding: 'utf8', stdio: 'pipe' }) }; } catch (e: any) { return { code: e.status, out: e.stdout + e.stderr }; } };
const src = (guard: string, tail = '') => `export async function cancel(order, user) {\n  if (${guard}) throw new Error('no');\n  await refund(order);${tail}\n}\n`;

test('a "no" fails until the code is fixed, then keeps protecting it', async () => {
  const { d, put } = repo({ 'a.ts': src("order.status !== 'open'") });
  put({ 'a.ts': src("order.status !== 'open' && order.status !== 'shipped'") });
  const r = await review(d, 'HEAD'), c = r.cards.filter(c => !isValue(c)); assert.equal(c.length, 1);
  assert.deepEqual(c[0]!.cases.filter(x => x.was !== x.is).length, 1);
  assert.equal(run(d, 'check').code, 0); assert.equal(run(d, 'check', '--strict').code, 2);
  assert.equal(run(d, 'decide', c[0]!.id, 'no', 'shipped', 'orders', 'go', 'to', 'returns').code, 0); assert.equal(run(d, 'check').code, 1);
  put({ 'a.ts': src("order.status !== 'open'") }); assert.equal(run(d, 'check').code, 0);
  put({ 'a.ts': src("!['open', 'shipped'].includes(order.status)") }); // the same mistake, written differently
  const x = run(d, 'check'); assert.equal(x.code, 1); assert.match(x.out, /D1/);
});
test('a "yes" is not broken by unrelated edits, and a newer answer wins', async () => {
  const { d, put } = repo({ 'a.ts': src("order.status !== 'open'") });
  put({ 'a.ts': src("order.status !== 'open' && order.status !== 'shipped'") });
  saveDecision(d, (await review(d, 'HEAD')).cards[0]!, 'yes');
  put({ 'a.ts': '// note\n' + src("order.status !== 'open' && order.status !== 'shipped'", '\n  await email(order);') });
  assert.deepEqual((await review(d, 'HEAD')).broken, []);
  git(d, 'add', '.'); git(d, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '-qm', 'y');
  put({ 'a.ts': src("order.status !== 'open'") });
  const r = await review(d, 'HEAD'); assert.equal(r.broken.length, 1);
  saveDecision(d, r.cards.find(c => !isValue(c))!, 'yes'); assert.deepEqual((await review(d, 'HEAD')).broken, []);
});
test('every changed line lands in exactly one block', async () => {
  const { d, put } = repo({ 'a.tsx': src('order.x') + "import z from 'z';\nconst A = 1;\n", 'b.test.ts': 'expect(1);\nexpect(2);\n', 'old.ts': 'export const f = () => go();\n' });
  put({ 'a.tsx': src('order.y') + "import q from 'q';\nconst A = 2;\nexport const New = ({ a }) => { if (!a) return null; return <b title=\"x\">hi {a.b}</b>; };\n", 'b.test.ts': 'expect(1);\n', 'new dir/é.ts': 'export const n = () => 1;\n' }); fs.rmSync(path.join(d, 'old.ts'));
  const r = await review(d, 'HEAD'); assert.equal(r.blocks.reduce((s, b) => s + b.changed, 0), r.totals.lines);
  assert.equal(r.totals.lines, diffOf(d, 'HEAD').reduce((s, f) => s + f.lines.length, 0));
  assert.equal(r.blocks.find(b => b.file === 'b.test.ts')!.lane, 'walk');
  assert.ok(r.blocks.find(b => b.unit === 'New')!.steps.some(s => s.when === '!a'));
});
test('code in the change cannot inject markup into the page', async () => {
  const { d, put } = repo({ 'a.ts': 'const a = 1;' }); put({ 'a.ts': 'const a = "</script><script>alert(1)</script>";' });
  assert.equal(run(d, 'export', path.join(d, 'o.html')).code, 0); assert.doesNotMatch(fs.readFileSync(path.join(d, 'o.html'), 'utf8'), /<script>alert/);
});
test('a recipe states each stop once, without repeating it on later steps', () => {
  const u = extract('a.ts', 'function f(c, u) { if (c.first && u.n > 0) throw new E(); save(c); return c; }').units.find(u => u.name === 'f')!;
  assert.deepEqual(recipe(u).map(s => [s.text, s.when]), [['throws new E()', 'c.first && u.n > 0'], ['calls save(c)', ''], ['returns c', '']]);
});
test('clear errors for bad input', () => { const { d } = repo({ 'a.ts': '' }); assert.equal(run(d, 'check', '--base', 'nope').code, 3); assert.equal(run(d, 'decide', 'x', 'yes').code, 3); });
