// Conditions as formulas. Program terms such as `order.total` are opaque: the same text is assumed to mean the same value.
import { init } from 'z3-solver';

export type F =
  | { k: 'yes' } | { k: 'no' }
  | { k: 'is'; key: string; show: string }                                   // the term is truthy
  | { k: 'cmp'; op: '=' | '<'; l: string; r: string; show: string; neg: string } // `neg` is how to write the opposite
  | { k: 'not'; f: F } | { k: 'and' | 'or'; fs: F[] };

export const YES: F = { k: 'yes' }, NO: F = { k: 'no' };
export const not = (f: F): F => f.k === 'yes' ? NO : f.k === 'no' ? YES : f.k === 'not' ? f.f : { k: 'not', f };
const join = (k: 'and' | 'or', fs: F[]): F => {
  const unit = k === 'and' ? 'yes' : 'no', zero = k === 'and' ? 'no' : 'yes', out: F[] = [], seen = new Set<string>();
  for (const f of fs.flatMap(f => f.k === k ? f.fs : [f])) {
    if (f.k === zero) return f;
    if (f.k === unit || seen.has(canon(f))) continue;
    seen.add(canon(f)); out.push(f);
  }
  return out.length === 0 ? { k: unit } as F : out.length === 1 ? out[0]! : { k, fs: out };
};
export const and = (...fs: F[]) => join('and', fs);
export const or = (...fs: F[]) => join('or', fs);
export const parts = (f: F): F[] => f.k === 'and' ? f.fs : f.k === 'yes' ? [] : [f];

const memo = new WeakMap<F, string>();
export function canon(f: F): string {
  let s = memo.get(f);
  if (s === undefined) memo.set(f, s = f.k === 'yes' || f.k === 'no' ? f.k : f.k === 'is' ? `{${f.key}}` : f.k === 'cmp' ? `{${f.l} ${f.op} ${f.r}}` : f.k === 'not' ? `!${canon(f.f)}` : `${f.k}(${f.fs.map(canon).sort().join(',')})`);
  return s;
}
export function show(f: F, inner = false): string {
  switch (f.k) {
    case 'yes': return 'always'; case 'no': return 'never';
    case 'is': case 'cmp': return f.show;
    case 'not': {
      if (f.f.k === 'cmp') return f.f.neg;
      if (f.f.k === 'is') return /^[\w.$?]+(\(.*\))?$/.test(f.f.show) ? `!${f.f.show}` : `!(${f.f.show})`;
      if (f.f.k === 'or') return show({ k: 'and', fs: f.f.fs.map(not) }, inner);
      if (f.f.k === 'and') return show({ k: 'or', fs: f.f.fs.map(not) }, inner);
      return `!(${show(f.f)})`;
    }
    default: { const s = f.fs.map(x => show(x, true)).join(f.k === 'and' ? ' && ' : ' || '); return inner ? `(${s})` : s; }
  }
}

// ---- solver
// One solver environment for the whole run: Z3 never gives back the memory of a discarded one.
let shared: Promise<any> | undefined;
const solver = () => shared ??= init().then(({ Context }) => Context('main') as any);
const memoRel = new Map<string, Relation>();
const NUMBER = /^-?\d+(\.\d+)?$/, LITERAL = /^(-?\d+(\.\d+)?|"(?:[^"\\]|\\.)*"|null|undefined|true|false)$/s, FALSY = new Set(['0', '""', 'null', 'undefined', 'false']);
const owner = (t: string) => /^(.+)\.[\w$]+$/s.exec(t)?.[1];

function encode(z: any, fs: F[]) {
  const nums = new Map<string, any>(), bools = new Map<string, any>(), ids = new Map<string, number>(), axioms: any[] = [];
  const term = (t: string) => {
    let v = nums.get(t);
    if (!v) nums.set(t, v = NUMBER.test(t) ? z.Real.val(t) : LITERAL.test(t) ? z.Real.val(String(1e12 + (ids.get(t) ?? (ids.set(t, ids.size), ids.size - 1)))) : z.Real.const(`n:${t}`));
    return v;
  };
  const truthy = (t: string) => { let v = bools.get(t); if (!v) bools.set(t, v = z.Bool.const(`b:${t}`)); return v; };
  const go = (f: F): any => f.k === 'yes' || f.k === 'no' ? z.Bool.val(f.k === 'yes') : f.k === 'is' ? truthy(f.key)
    : f.k === 'cmp' ? (f.op === '=' ? term(f.l).eq(term(f.r)) : term(f.l).lt(term(f.r))) : f.k === 'not' ? z.Not(go(f.f)) : f.k === 'and' ? z.And(...f.fs.map(go)) : z.Or(...f.fs.map(go));
  const out = fs.map(go);
  // Facts of JavaScript that link the terms: falsy constants, `.length`, and that `a.b` only has a value when `a` does.
  const lits = [...nums.keys()].filter(t => LITERAL.test(t));
  for (const t of new Set([...nums.keys(), ...bools.keys()])) {
    if (LITERAL.test(t)) continue;
    const len = t.endsWith('.length'), o = owner(t);
    if (nums.has(t) || len) {
      if (bools.has(t)) { for (const l of lits) if (FALSY.has(l)) axioms.push(z.Implies(term(t).eq(term(l)), z.Not(truthy(t)))); else axioms.push(z.Implies(term(t).eq(term(l)), truthy(t))); if (len) axioms.push(truthy(t).eq(term(t).gt(0))); }
      if (len) axioms.push(term(t).ge(0));
      if (o && bools.has(o)) for (const l of lits) if (l !== 'undefined') axioms.push(z.Implies(term(t).eq(term(l)), truthy(o)));
    }
    if (o && bools.has(t) && bools.has(o)) axioms.push(z.Implies(truthy(t), truthy(o)));
  }
  return { out, axioms };
}
export type Relation = 'same' | 'more' | 'fewer' | 'different' | 'unknown';
/** How the cases covered by `b` relate to the cases covered by `a`. */
export async function relate(a: F, b: F): Promise<Relation> {
  const id = `${canon(a)}\n${canon(b)}`, old = canon(a) === canon(b) ? 'same' : memoRel.get(id); if (old) return old;
  const r = await solve(a, b); if (memoRel.size > 5000) memoRel.clear(); memoRel.set(id, r); return r;
}
async function solve(a: F, b: F): Promise<Relation> {
  const z = await solver();
  await new Promise(setImmediate); // lets earlier formulas be freed
  const { out: [x, y], axioms } = encode(z, [a, b]);
  const sat = async (f: any) => { const s = new z.Solver(); s.set('timeout', 1000); s.add(...axioms, f); return await s.check() as string; };
  const lost = await sat(z.And(x, z.Not(y))), won = await sat(z.And(y, z.Not(x)));
  if (lost === 'unknown' || won === 'unknown') return 'unknown';
  return lost === 'unsat' ? (won === 'unsat' ? 'same' : 'more') : won === 'unsat' ? 'fewer' : 'different';
}
/** Is there any case where all of these hold? Undecided counts as possible. */
export async function possible(...fs: F[]): Promise<boolean> {
  if (and(...fs).k === 'no') return false;
  const z = await solver();
  await new Promise(setImmediate);
  const { out, axioms } = encode(z, fs), s = new z.Solver(); s.set('timeout', 1000); s.add(...axioms, ...out);
  return await s.check() !== 'unsat';
}
export const atoms = (f: F, m = new Map<string, F>()): Map<string, F> => { if (f.k === 'not') atoms(f.f, m); else if (f.k === 'and' || f.k === 'or') f.fs.forEach(x => atoms(x, m)); else if (f.k === 'is' || f.k === 'cmp') m.set(canon(f), f); return m; };
const holds = (f: F, on: Set<string>): boolean => f.k === 'yes' ? true : f.k === 'no' ? false : f.k === 'not' ? !holds(f.f, on) : f.k === 'and' ? f.fs.every(x => holds(x, on)) : f.k === 'or' ? f.fs.some(x => holds(x, on)) : on.has(canon(f));
/** When two different facts read the same, such as a limit whose value changed, spell out what each one stands for. */
export function distinct(a: F, b: F): [F, F] {
  const all = [...atoms(a, atoms(b)).values()], count = Map.groupBy(all, f => show(f));
  if (count.size === all.length) return [a, b];
  const go = (f: F): F => {
    if (f.k === 'not') return { k: 'not', f: go(f.f) };
    if (f.k === 'and' || f.k === 'or') return { k: f.k, fs: f.fs.map(go) };
    if ((f.k !== 'is' && f.k !== 'cmp') || count.get(show(f))!.length < 2) return f;
    if (f.k === 'is') return { ...f, show: f.key };
    if (f.op === '=') return { ...f, show: `${f.l} === ${f.r}`, neg: `${f.l} !== ${f.r}` };
    return / > /.test(f.show) ? { ...f, show: `${f.r} > ${f.l}`, neg: `${f.r} <= ${f.l}` } : { ...f, show: `${f.l} < ${f.r}`, neg: `${f.l} >= ${f.r}` };
  };
  return [go(a), go(b)];
}
export type Case = { says: string[]; was: boolean; is: boolean };
/** Lists every combination of the facts two conditions depend on, or nothing if there are too many to be useful. */
export async function cases(was: F, is: F): Promise<Case[]> {
  const all = [...atoms(or(was, is), atoms(was, atoms(is))).values()], groups = new Map<string, F[]>();
  for (const a of all) { const g = a.k === 'cmp' && a.op === '=' && LITERAL.test(a.r) ? `=${a.l}` : canon(a); groups.set(g, [...(groups.get(g) ?? []), a]); }
  let rows: { on: F[]; off: F[]; says: string[] }[] = [{ on: [], off: [], says: [] }];
  for (const g of groups.values()) {
    const picks = [...g.map(a => ({ on: [a], off: g.filter(x => x !== a), says: show(a) })), { on: [] as F[], off: g, says: g.length > 1 ? `${show(g[0]!).split(' === ')[0]} is anything else` : show(not(g[0]!)) }];
    rows = rows.flatMap(r => picks.map(p => ({ on: [...r.on, ...p.on], off: [...r.off, ...p.off], says: [...r.says, p.says] })));
    if (rows.length > 16) return [];
  }
  const out: Case[] = [];
  for (const r of rows) if (rows.length === 1 || await possible(...r.on, ...r.off.map(not))) { const on = new Set(r.on.map(canon)); out.push({ says: r.says, was: holds(was, on), is: holds(is, on) }); }
  return out;
}
