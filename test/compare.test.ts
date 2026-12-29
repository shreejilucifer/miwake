import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { extract } from '../src/extract.ts';
import { compareFiles, type Item } from '../src/compare.ts';

after(() => { setTimeout(() => process.exit(), 50); }); // Z3 leaves worker threads running
const reports = (a: string, b: string, f = 'a.tsx') => compareFiles([{ file: f, old: extract(f, a), new: extract(f, b) }]);
const diff = async (a: string, b: string): Promise<Item[]> => (await reports(a, b)).flatMap(r => r.items);
const one = async (a: string, b: string) => { const i = await diff(a, b); assert.equal(i.length, 1, JSON.stringify(i.map(x => [x.type, x.what, x.before, x.now]))); return i[0]!; };

const cancel = (c: string) => `export async function cancelOrder(id: string, user: User) { const order = await db.order.find(id); if (${c}) { throw new Error('no'); } await refund(order); return order; }`;
test('a loosened guard in async code is one item, and says it now happens in more cases', async () => {
  const i = await one(cancel("order.status !== 'open'"), cancel("order.status !== 'open' && order.status !== 'shipped'"));
  assert.equal(i.type, 'condition'); assert.equal(i.sensitive, true);
  assert.deepEqual([i.what, ...i.affects].sort(), ['calls refund(order)', 'returns order', 'throws new Error("no")'].sort());
});
test('more and fewer are the right way round', async () => {
  const f = (c: string) => `function f(x: number) { if (${c}) send(x); }`;
  assert.equal((await one(f('x > 5'), f('x > 3'))).relation, 'more'); assert.equal((await one(f('x > 3'), f('x > 5'))).relation, 'fewer');
  assert.equal((await one(f('x > 3'), f('x < 9'))).relation, 'different');
});
test('a new early exit is reported once, with the steps it affects', async () => {
  const f = (g: string) => `async function save(u) { ${g} await write(u); notify(u); }`;
  const i = await one(f(''), f("if (!u.isAdmin) throw new Forbidden();"));
  assert.equal(i.type, 'added'); assert.match(i.what, /throws new Forbidden/); assert.deepEqual(i.affects, ['calls write(u)', 'calls notify(u)']);
});
test('a removed check is reported once', async () => {
  const f = (g: string) => `async function save(u) { ${g} await write(u); }`;
  const i = await one(f("if (!u.isAdmin) return null;"), f('')); assert.equal(i.type, 'removed'); assert.deepEqual(i.affects, ['calls write(u)']);
});
test('React: a changed condition for showing or disabling something', async () => {
  const f = (a: string, b: string) => `export const Page = ({ user, busy }) => { return <div>{(${a}) && <DeleteButton id="x" />}<Button disabled={${b}} onClick={() => go(user)}>Go</Button></div>; };`;
  const r = await diff(f('user.isAdmin', 'busy'), f('user.isAdmin || user.isOwner', 'busy || !user'));
  assert.deepEqual(r.map(i => [i.what, i.relation]), [['shows <DeleteButton id="x">', 'more'], ['turns on <Button> disabled', 'more']]);
});
test('changed values: query filters, constants and arguments', async () => {
  assert.match((await one('const LIMIT = 10;', 'const LIMIT = 100;')).now, /100/);
  const f = (w: string) => `async function get(id, userId) { const d = await db.doc.findFirst({ where: { ${w} } }); return d; }`;
  const i = await one(f('id, userId'), f('id')); assert.equal(i.type, 'value'); assert.match(i.before, /userId/); assert.doesNotMatch(i.now, /userId/);
});
test('an inline handler and a tRPC style route are looked into', async () => {
  const f = (c: string) => `export const r = proc.input(z.object({ id: z.string() })).mutation(async ({ input, ctx }) => { if (${c}) throw new E(); await del(input.id); });`;
  assert.equal((await one(f('!ctx.user'), f('!ctx.user || !ctx.user.admin'))).relation, 'more');
});

const quiet: [string, string, string][] = [
  ['formatting, comments and types', 'function f(a: any) { if (a.b) { go(a, 1) } }', '// hi\nfunction f(a: Thing): void {\n  if (a.b) go(\n    a,\n    1,\n  );\n}'],
  ['an early return instead of nesting', 'function f(a) { if (a.ok) { go(a); } }', 'function f(a) { if (!a.ok) { } else go(a); }'],
  ['a named condition', "function f(o, u) { if (o.owner === u.id && !o.locked) edit(o); }", "function f(o, u) { const canEdit = u.id === o.owner && !o.locked; if (canEdit) edit(o); }"],
  ['optional chaining for a null check', 'function f(u) { if (u && u.admin) go(); }', 'function f(u) { if (u?.admin) go(); }'],
  ['De Morgan', 'function f(a, b) { if (!(a.x || b.y)) go(); }', 'function f(a, b) { if (!a.x && !b.y) go(); }'],
  ['includes for equality', "function f(s) { if (s === 'a' || s === 'b') go(); }", "function f(s) { if (['a', 'b'].includes(s)) go(); }"],
  ['a switch for ifs', "function f(s) { if (s === 'a') x(); else if (s === 'b') y(); else z(); }", "function f(s) { switch (s) { case 'a': x(); break; case 'b': y(); break; default: z(); } }"],
  ['length checks', 'function f(l) { if (l.length > 0) go(l); }', 'function f(l) { if (l.length) go(l); }'],
  ['destructuring', 'function f(o) { if (o.total > 5) go(); }', 'function f(o) { const { total } = o; if (total > 5) go(); }'],
  ['logging', 'function f(a) { go(a); }', "function f(a) { console.log('x', a); go(a); }"],
];
for (const [name, a, b] of quiet) test(`says nothing about ${name}`, async () => { assert.deepEqual((await diff(a, b)).map(i => [i.type, i.what, i.before, i.now]), []); });

test('a renamed and a moved function are recognised', async () => {
  const body = '(a) { if (a.x) go(a); return 1; }';
  assert.equal((await reports(`function f${body}`, `function g${body}`)).find(r => r.unit === 'g')!.status, 'moved');
  const r = await compareFiles([{ file: 'a.ts', old: extract('a.ts', `function f${body}`), new: extract('a.ts', '') }, { file: 'b.ts', new: extract('b.ts', `function f${body.replace('a.x', '!a.x')}`) }]);
  assert.equal(r.find(x => x.unit === 'f')!.items[0]!.relation, 'different');
});
test('shadowed names are not mixed up', async () => {
  assert.equal((await diff('function f(a, b) { const ok = a.x; { const ok = b.y; if (ok) go(); } }', 'function f(a, b) { const ok = a.x; if (ok) go(); }')).length, 1);
});
test('inserting an unnamed handler does not disturb its neighbours', async () => {
  const b = (n: string) => `<Item onClick={() => go("${n}")} />`, f = (...n: string[]) => `const M = () => <div>${n.map(b).join('')}</div>;`;
  assert.deepEqual((await reports(f('a', 'b', 'c'), f('new', 'a', 'b', 'c'))).filter(r => r.items.length || r.status === 'new').map(r => r.status), ['new']);
});
test('a dropped condition is found even when the result is first given a name', async () => {
  const i = await one('function valid(s, now) { if (!s) return false; return s.exp > now && !s.revoked; }', 'function valid(s, now) { const live = !!s && s.exp > now; return live; }');
  assert.deepEqual([i.what, i.relation], ['returns true', 'more']);
});
test('a control inside a block that shows in more cases is part of the same decision', async () => {
  const f = (c: string) => `const P = ({ o, busy }) => <div>{(${c}) && <Btn disabled={busy} />}</div>;`;
  assert.deepEqual((await one(f("o.s === 'a'"), f("o.s === 'a' || o.s === 'b'"))).affects, ['turns on <Btn> disabled']);
});
test('a changed limit inside a condition is shown by its value', async () => {
  const f = (n: number, c = '') => `const MIN = ${n};\nfunction free(t, c) { if (t >= MIN${c}) ship(t); }`, i = (await diff(f(50, ' && c.a'), f(40, ' && c.b'))).find(i => i.type === 'condition')!;
  assert.match(i.before, /t >= 50/); assert.match(i.now, /t >= 40/);
});
