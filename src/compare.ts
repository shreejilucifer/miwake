// Compares two versions of a unit and groups what changed into items a person can answer.
import { and, atoms, canon, distinct, NO, not, parts, relate, show, YES, type F, type Relation } from './logic.ts';
import { merged, signature, type Act, type Kind, type Unit } from './extract.ts';

/** In the cases `in`, the step must (or must not) happen if the change is intended. */
export type Region = { kind: Kind; key: string; detail: string; in: F; happens: boolean };
export type Item = {
  type: 'condition' | 'value' | 'added' | 'removed';
  file: string; unit: string; line: number;
  what: string;                       // "calls refund(order)"
  relation?: Relation;                // for conditions: does it now happen in more or fewer cases
  before: string; now: string;        // conditions, or values for type "value"
  shared: string;                     // the part of the condition that did not change
  was: F; is: F;
  affects: string[];                  // later steps that changed only because of this
  regions: Region[];
  sensitive: boolean;
};
export type UnitReport = { file: string; unit: string; line: number; lines: number; status: 'same' | 'reworded' | 'changed' | 'new' | 'removed' | 'moved'; from?: string; old?: Unit; now?: Unit; items: Item[] };

const SENSITIVE = /auth|permi|role|admin|owner|access|token|secret|password|session|pay|price|amount|total|refund|charge|invoice|billing|credit|delete|destroy|limit|quota|expire/i;
const VERB: Record<Kind, string> = { return: 'returns', throw: 'throws', call: 'calls', set: 'sets', render: 'shows', value: 'uses' };
export const phrase = (a: { kind: Kind; key: string; detail: string }) => {
  const d = a.detail.length > 90 ? a.detail.slice(0, 87) + '…' : a.detail;
  return a.kind === 'call' ? `calls ${a.key}${/^[\w.$?]+$/.test(a.key) ? `(${d})` : ''}` : a.kind === 'set' ? (d === 'on' ? `turns on ${a.key}` : `sets ${a.key} to ${d}`) : a.kind === 'render' ? `shows ${a.key}` : `${VERB[a.kind]} ${[a.key, d].filter(Boolean).join(' = ')}`;
};

/** Removes what two conditions have in common, so that only the difference is shown. */
export function trim(a: F, b: F): { shared: F; was: F; is: F } {
  const A = parts(a), B = parts(b), inA = new Set(A.map(canon)), inB = new Set(B.map(canon));
  if (a.k === 'no' || b.k === 'no') { // something appeared or went away: its last condition is the interesting one
    const ps = a.k === 'no' ? B : A, last = ps.at(-1); if (!last) return { shared: YES, was: a, is: b };
    return { shared: and(...ps.slice(0, -1)), was: a.k === 'no' ? NO : last, is: b.k === 'no' ? NO : last };
  }
  return { shared: and(...A.filter(x => inB.has(canon(x)))), was: and(...A.filter(x => !inB.has(canon(x)))), is: and(...B.filter(x => !inA.has(canon(x)))) };
}
/** Shortens two long values to the part that differs, with a little context. */
export function focus(a: string, b: string, max = 160): [string, string] {
  if (a.length + b.length <= 120) return [a, b];
  const T = (s: string) => s.match(/"(?:[^"\\]|\\.)*"|[\w$.]+|\s+|./gs) ?? [], x = T(a), y = T(b);
  let i = 0, j = 0; while (i < x.length && i < y.length && x[i] === y[i]) i++;
  while (j < x.length - i && j < y.length - i && x[x.length - 1 - j] === y[y.length - 1 - j]) j++;
  const cut = (t: string[]) => { const s = Math.max(0, i - 8), e = Math.min(t.length, t.length - j + 6), m = t.slice(s, e).join(''); return (s ? '… ' : '') + (m.length > max ? m.slice(0, max) + '…' : m) + (e < t.length ? ' …' : ''); };
  return [cut(x), cut(y)];
}

export async function compareUnits(file: string, a: Unit, b: Unit): Promise<Item[]> {
  if (signature(a) === signature(b)) return [];
  const A = merged(a), B = merged(b), items: Item[] = [];
  const regions = (x: Act, was: F, is: F): Region[] => [{ in: and(is, not(was)), happens: true }, { in: and(was, not(is)), happens: false }].filter(r => r.in.k !== 'no').map(r => ({ kind: x.kind, key: x.key, detail: x.detail, ...r }));
  const make = (type: Item['type'], x: Act, was: F, is: F, relation?: Relation): Item => {
    [was, is] = distinct(was, is);
    const t = trim(was, is);
    return { type, file, unit: b.name, line: x.line, what: phrase(x), ...(relation && { relation }), before: show(t.was), now: show(t.is), shared: t.shared.k === 'yes' ? '' : show(t.shared), was, is, affects: [], regions: regions(x, was, is), sensitive: false };
  };
  const goneA: Act[] = [], newB: Act[] = [];
  for (const [id, x] of A) {
    const y = B.get(id);
    if (!y) { goneA.push(x); continue; }
    if (x.kind === 'value') continue; // where a value is computed matters only through what uses it
    const r = await relate(x.when, y.when);
    if (r !== 'same') items.push(make('condition', y, x.when, y.when, r));
  }
  for (const [id, y] of B) if (!A.has(id)) newB.push(y);

  // The same step with different values: pair within the same kind and key, preferring the same condition.
  const pair = (test: (x: Act, y: Act) => boolean) => {
    for (const y of [...newB]) {
      const x = goneA.find(x => x.kind === y.kind && x.key === y.key && test(x, y)); if (!x) continue;
      goneA.splice(goneA.indexOf(x), 1); newB.splice(newB.indexOf(y), 1);
      const it = make('value', y, x.when, y.when), [p, q] = focus(x.detail, y.detail), t = trim(x.when, y.when);
      const name = y.kind === 'value' || y.kind === 'set' ? y.key : y.kind === 'call' ? `calls ${y.key}` : VERB[y.kind];
      items.push({ ...it, what: name, before: p, now: q, shared: y.when.k === 'yes' ? '' : show(y.when), regions: regions(y, NO, y.when) });
      if (canon(t.was) !== canon(t.is)) changedToo.push([x, y]);
    }
  };
  const changedToo: [Act, Act][] = [];
  pair((x, y) => canon(x.when) === canon(y.when));
  pair((_x, y) => y.kind !== 'return' && y.kind !== 'throw');
  for (const [x, y] of changedToo) if (y.kind !== 'value') { const r = await relate(x.when, y.when); if (r !== 'same') items.push(make('condition', y, x.when, y.when, r)); }
  for (const x of goneA) if (x.kind !== 'value') items.push(make('removed', x, x.when, NO));
  for (const y of newB) if (y.kind !== 'value') items.push(make('added', y, NO, y.when));
  return group(items);
}

async function group(items: Item[]): Promise<Item[]> {
  // A yes/no result is one decision, not two.
  const bool = (d: string) => items.find(i => i.type === 'condition' && i.what === `returns ${d}`), t = bool('true'), f = bool('false');
  if (t && f) { items = items.filter(i => i !== f); t.regions.push(...f.regions); }
  // One decision often changes several steps: a new early exit stops everything after it. Compare the cases that changed.
  const gained = (i: Item) => and(i.is, not(i.was)), lost = (i: Item) => and(i.was, not(i.is));
  const within = async (a: F, b: F) => a.k === 'no' || ['same', 'fewer'].includes(await relate(b, a));
  const absorb = (into: Item, i: Item) => { into.affects.push(i.what, ...i.affects); };
  const trimmed = (i: Item) => trim(i.was, i.is);
  const isExit = (i: Item) => i.type !== 'value' && /^(returns|throws)/.test(i.what);
  const heads: Item[] = [], out: Item[] = [];
  const rank = (i: Item) => i.what.startsWith('throws') ? 0 : isExit(i) && i.type !== 'condition' ? 1 : isExit(i) ? 2 : 3;
  for (const i of [...items].sort((a, b) => rank(a) - rank(b))) {
    let home: Item | undefined;
    const mine = atoms(trimmed(i).was, atoms(trimmed(i).is));
    if (i.type === 'condition') for (const h of heads.slice(0, 40)) {
      if (![...atoms(h.was, atoms(h.is)).keys()].some(k => mine.has(k))) continue; // unrelated, so no need to ask the solver
      if (isExit(h) && await within(lost(i), gained(h)) && await within(gained(i), lost(h))) { home = h; break; }
      if (h.type === 'condition' && await within(gained(i), gained(h)) && await within(lost(i), lost(h))) { home = h; break; }
    }
    if (home) absorb(home, i); else { out.push(i); if (i.type !== 'value') heads.push(i); }
  }
  for (const i of out) i.sensitive = SENSITIVE.test([i.unit, i.what, i.before, i.now, ...i.affects].join(' '));
  return out.sort((a, b) => a.line - b.line);
}

/** Unnamed functions share a name and are numbered, so one inserted in between must not shift the rest. */
function align(a: Unit[], b: Unit[]): Map<Unit, Unit> {
  const out = new Map<Unit, Unit>(), base = (u: Unit) => u.name.replace(/ #\d+/g, ''), olds = Map.groupBy(a, base);
  for (const [name, news] of Map.groupBy(b, base)) {
    const left = [...(olds.get(name) ?? [])], take = (n: Unit, i: number) => { if (i >= 0) out.set(n, left.splice(i, 1)[0]!); };
    for (const n of news) take(n, left.findIndex(o => o.name === n.name && o.raw === n.raw));
    for (const n of news) if (!out.has(n)) take(n, left.findIndex(o => o.raw === n.raw));
    const rest = news.filter(n => !out.has(n));
    if (rest.length === left.length) rest.forEach(n => take(n, 0)); // otherwise it isn't clear which is which
    else for (const n of rest) { const words = new Set(n.raw.split(' ')), score = left.map(o => { const w = new Set(o.raw.split(' ')); return w.intersection(words).size / w.union(words).size; }), best = Math.max(...score, 0); if (best > 0.5) take(n, score.indexOf(best)); }
  }
  return out;
}
export type Files = { file: string; old?: { units: Unit[] }; new?: { units: Unit[] } }[];
export async function compareFiles(files: Files): Promise<UnitReport[]> {
  const out: UnitReport[] = [], gone: { file: string; u: Unit }[] = [], fresh: { file: string; u: Unit }[] = [];
  const rep = async (file: string, a: Unit, b: Unit, from?: string) => {
    const items = await compareUnits(file, a, b);
    out.push({ file, unit: b.name, line: b.line, lines: b.lines, status: items.length ? 'changed' : a.raw !== b.raw ? 'reworded' : from ? 'moved' : 'same', old: a, now: b, ...(from && { from }), items });
  };
  for (const f of files) {
    const a = new Map((f.old?.units ?? []).map(u => [u.name, u])), b = f.new?.units ?? [], pairs = align([...a.values()], b);
    for (const u of b) { const o = pairs.get(u); if (o) { a.delete(o.name); await rep(f.file, o, u); } else if (u.acts.length || u.name !== '(top of file)') fresh.push({ file: f.file, u }); }
    for (const u of a.values()) gone.push({ file: f.file, u });
  }
  // Code that moved or was renamed is compared with where it came from.
  const claim = async (test: (g: Unit, n: Unit) => boolean) => {
    for (const n of [...fresh]) {
      const c = gone.filter(g => test(g.u, n.u)); if (c.length !== 1) continue;
      gone.splice(gone.indexOf(c[0]!), 1); fresh.splice(fresh.indexOf(n), 1);
      await rep(n.file, c[0]!.u, n.u, c[0]!.file === n.file ? c[0]!.u.name : `${c[0]!.file} → ${c[0]!.u.name}`);
    }
  };
  await claim((g, n) => n.acts.length > 0 && signature(g) === signature(n));
  await claim((g, n) => g.name === n.name && g.name !== '(top of file)' && !/callback|function/.test(g.name.split(' › ').at(-1)!));
  for (const { file, u } of fresh) out.push({ file, unit: u.name, line: u.line, lines: u.lines, status: 'new', now: u, items: [] });
  for (const { file, u } of gone) if (u.name !== '(top of file)') out.push({ file, unit: u.name, line: u.line, lines: u.lines, status: 'removed', old: u, items: [] });
  return out;
}
