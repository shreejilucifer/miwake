// Git, saved decisions and the review model that both the terminal and the visual view show.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { and, canon, cases, not, NO, parts, possible, show, type Case, type F } from './logic.ts';
import { extract, merged, type Unit } from './extract.ts';
import { compareFiles, phrase, trim, type Item, type Region, type UnitReport } from './compare.ts';

export const git = (cwd: string, ...a: string[]) => execFileSync('git', a, { cwd, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'pipe'] });
export type Kind = 'logic' | 'test' | 'generated' | 'docs' | 'other';
export function kindOf(f: string): Kind {
  if (/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$|\.snap$|\.min\.js$|\.generated\.|(^|\/)(dist|generated|__generated__)\//.test(f)) return 'generated';
  if (/\.(test|spec)\.[mc]?[jt]sx?$|(^|\/)(__tests__|e2e|tests?)\//.test(f)) return 'test';
  if (/\.(md|mdx|txt)$/.test(f)) return 'docs';
  return /\.[mc]?[jt]sx?$/.test(f) && !/\.d\.[mc]?ts$/.test(f) ? 'logic' : 'other';
}
type Line = { t: '+' | '-'; n: number; s: string };
export type FileDiff = { file: string; kind: Kind; lines: Line[]; binary: boolean };
export function diffOf(cwd: string, base: string, head?: string): FileDiff[] {
  const out: FileDiff[] = []; let cur: FileDiff | undefined, o = 0, n = 0, inHunk = false;
  const names = git(cwd, 'diff', '--no-ext-diff', '--no-renames', '--name-only', '-z', base, ...(head ? [head] : []), '--').split('\0').filter(Boolean); let at = 0;
  for (const l of git(cwd, 'diff', '--no-ext-diff', '--no-color', '--no-renames', '-U0', base, ...(head ? [head] : []), '--').split('\n')) {
    if (l.startsWith('diff --git ')) { const file = names[at++]!; cur = { file, kind: kindOf(file), lines: [], binary: false }; out.push(cur); inHunk = false; continue; }
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)/.exec(l); if (h) { o = +h[1]!; n = +h[2]!; inHunk = true; continue; }
    if (!cur) continue;
    if (!inHunk) { if (l.startsWith('Binary files')) cur.binary = true; continue; }
    if (l[0] === '+') cur.lines.push({ t: '+', n: n++, s: l.slice(1) }); else if (l[0] === '-') cur.lines.push({ t: '-', n: o++, s: l.slice(1) });
  }
  if (!head) for (const f of git(cwd, 'ls-files', '--others', '--exclude-standard', '-z').split('\0')) if (f) {
    const b = fs.readFileSync(path.join(cwd, f)), binary = b.includes(0);
    out.push({ file: f, kind: kindOf(f), binary, lines: binary ? [] : b.toString().replace(/\n$/, '').split('\n').map((s, i) => ({ t: '+', n: i + 1, s })) });
  }
  return out.filter(f => !f.file.startsWith('.decisions/'));
}

// ---- saved decisions
export type Decision = { id: string; answer: 'yes' | 'no'; question: string; note?: string; date: string; file: string; unit: string; item: string; regions: Region[] };
const dir = (cwd: string) => path.join(cwd, '.decisions');
export const readDecisions = (cwd: string): Decision[] => !fs.existsSync(dir(cwd)) ? [] : fs.readdirSync(dir(cwd)).filter(f => /^D\d+\.json$/.test(f)).map(f => JSON.parse(fs.readFileSync(path.join(dir(cwd), f), 'utf8')) as Decision).sort((a, b) => +a.id.slice(1) - +b.id.slice(1));
export function saveDecision(cwd: string, c: Card, answer: 'yes' | 'no', note = ''): Decision {
  fs.mkdirSync(dir(cwd), { recursive: true });
  const all = readDecisions(cwd), again = all.find(d => d.item === c.id && d.file === c.file && d.unit === c.unit);
  const id = again?.id ?? `D${Math.max(0, ...all.map(d => +d.id.slice(1))) + 1}`;
  const d: Decision = { id, answer, question: c.title, ...(note && { note }), date: new Date().toISOString().slice(0, 10), file: c.file, unit: c.unit, item: c.id, regions: c.regions };
  fs.writeFileSync(path.join(dir(cwd), `${id}.json`), JSON.stringify(d, null, 1) + '\n');
  return d;
}
export type Broken = { decision: Decision; why: string; missing: boolean };
/** Checks one decision against the current code: does each step still happen, or not happen, in the cases decided on? */
async function broken(d: Decision, units: { file: string; u: Unit }[], later: Decision[]): Promise<Broken | null> {
  const here = units.filter(x => x.file === d.file && x.u.name === d.unit), found = here.length ? here : units.filter(x => x.u.name === d.unit);
  if (found.length !== 1) return { decision: d, missing: true, why: `${d.unit} is no longer in ${d.file}, so this decision can't be checked` };
  const acts = merged(found[0]!.u);
  for (const r of d.regions) {
    const newer = later.flatMap(l => l.regions).filter(x => x.kind === r.kind && x.key === r.key && x.detail === r.detail).map(x => x.in);
    const area = and(r.in, ...newer.map(not)), now = acts.get(`${r.kind}|${r.key}|${r.detail}`)?.when ?? NO, must = r.happens === (d.answer === 'yes');
    if (await possible(area, must ? not(now) : now)) return { decision: d, missing: false, why: `${d.unit} ${must ? 'no longer' : 'now'} ${phrase(r)}${area.k === 'yes' ? '' : ` when ${show(area)}`}` };
  }
  return null;
}

// ---- the review model
export type Card = Omit<Item, 'was' | 'is'> & { id: string; title: string; cases: Case[]; answer: 'yes' | 'no' | null; code: Line[] };
export type Step = { kind: string; text: string; when: string; line: number };
export type Block = { id: string; file: string; unit: string; line: number; lane: 'decide' | 'walk' | 'glance'; why: string; changed: number; steps: Step[]; cards: string[]; values: string[]; code: Line[] };
export type Review = { base: string; head: string; cards: Card[]; blocks: Block[]; broken: { id: string; question: string; answer: string; why: string; note?: string; missing: boolean }[]; decided: number; totals: { files: number; lines: number; cards: number; values: number; walk: number; glance: number }; warnings: string[] };

const hash = (...s: string[]) => createHash('sha256').update(s.join('\0')).digest('hex').slice(0, 10);
export const isValue = (i: { type: string }) => i.type === 'value';
/** Only a change to when something happens, or to a stop, is a decision. New plain steps are read in the walk. */
export const isDecision = (i: Item) => i.type === 'condition' || (i.type === 'removed' && (i.sensitive || i.affects.length > 0 || /^throws/.test(i.what) || (/^returns/.test(i.what) && i.was.k !== 'yes'))) || (i.type === 'added' && (/^throws/.test(i.what) || (/^returns/.test(i.what) && i.is.k !== 'yes') || i.sensitive && i.is.k !== 'yes'));
export function titleOf(i: Item) {
  const w = i.what, name = i.unit.split(' › ').at(-1)!, own = /^[\w$]+$/.test(name) && name !== 'function';
  if (i.type === 'removed') return own ? `${name} no longer ${w}` : `No longer ${w}`;
  if (i.type === 'added') return own ? `${name} now also ${w}` : `Now also ${w}`;
  if (i.type === 'value') return `Changes ${w}`;
  return `${own ? `${name} ${w}` : w[0]!.toUpperCase() + w.slice(1)} in ${i.relation === 'more' ? 'more' : i.relation === 'fewer' ? 'fewer' : 'different'} cases`;
}
/** A new function as a short recipe: what stops it, then what it does. */
export function recipe(u: Unit): Step[] {
  const known = new Set<string>(), out: Step[] = [];
  for (const a of u.acts) {
    if (a.kind === 'value' && !/\(/.test(a.detail)) continue;
    const ps = parts(a.when), rest = ps.filter(p => !known.has(canon(p)));
    out.push({ kind: a.kind, text: a.kind === 'value' ? `gets ${a.key} from ${a.detail.length > 110 ? a.detail.slice(0, 107) + '…' : a.detail}` : phrase(a), when: rest.length ? show(and(...rest)) : '', line: a.line });
    if ((a.kind === 'return' || a.kind === 'throw') && rest.length) for (const p of parts(not(and(...rest)))) known.add(canon(p));
  }
  return out;
}

export async function compareAt(cwd: string, base: string, head?: string) {
  const diffs = diffOf(cwd, base, head), warnings: string[] = [];
  const at = (ref: string | undefined, f: string) => { try { return ref ? git(cwd, 'show', `${ref}:${f}`) : fs.readFileSync(path.join(cwd, f), 'utf8'); } catch { return undefined; } };
  const files = diffs.filter(d => d.kind === 'logic').map(d => {
    const a = at(base, d.file), b = at(head, d.file), x = a === undefined ? undefined : extract(d.file, a), y = b === undefined ? undefined : extract(d.file, b);
    if (y?.errors) warnings.push(`${d.file} has syntax errors, so read it yourself`);
    return { file: d.file, ...(x && { old: x }), ...(y && { new: y }) };
  });
  return { diffs, files, units: await compareFiles(files), warnings };
}
/** Gives each changed line to the innermost function that contains it. */
export function owners(diffs: FileDiff[], units: UnitReport[]) {
  const by = new Map<UnitReport, Line[]>(), byFile = Map.groupBy(units, u => u.file);
  for (const d of diffs) if (d.kind === 'logic') for (const l of d.lines) {
    let best: UnitReport | undefined, size = Infinity;
    for (const r of byFile.get(d.file) ?? []) { const u = l.t === '+' ? r.now : r.from ? undefined : r.old; if (u && l.n >= u.line && l.n < u.line + u.lines && u.lines <= size) { best = r; size = u.lines; } }
    if (best) by.set(best, [...(by.get(best) ?? []), l]); else { const top = byFile.get(d.file)?.[0]; if (top) by.set(top, [...(by.get(top) ?? []), l]); }
  }
  return by;
}

export async function review(cwd: string, base: string, head?: string): Promise<Review> {
  const { diffs, files, units, warnings } = await compareAt(cwd, base, head), own = owners(diffs, units);
  const saved = readDecisions(cwd), cards: Card[] = [], blocks: Block[] = [];
  for (const r of units) {
    const code = own.get(r) ?? [], mine: Card[] = [];
    for (const i of r.items) {
      if (!isDecision(i) && !isValue(i)) continue;
      const { was, is, ...rest } = i, id = hash(i.file, i.unit, i.type, i.what, canon(was), canon(is), i.before, i.now), t = trim(was, is);
      mine.push({ ...rest, id, title: titleOf(i), cases: isValue(i) ? [] : await cases(t.was, t.is), answer: saved.findLast(d => d.item === id)?.answer ?? null, code });
    }
    cards.push(...mine);
    if (!code.length && !r.items.length && r.status !== 'removed') continue;
    const decide = mine.filter(c => !isValue(c)), reads = r.status === 'new' ? (r.now?.acts.length ?? 0) > 0 : r.items.length > 0;
    const why = r.status === 'new' ? 'new' : r.status === 'moved' ? `moved from ${r.from}, otherwise the same` : r.status === 'removed' ? 'deleted' : r.status === 'same' ? 'only formatting, comments or types changed' : r.status === 'reworded' ? 'wording changed, but no step that this tool tracks' : 'changed';
    blocks.push({ id: hash(r.file, r.unit), file: r.file, unit: r.unit, line: r.line, lane: decide.length ? 'decide' : reads ? 'walk' : 'glance', why, changed: code.length, cards: decide.map(c => c.id), values: mine.filter(isValue).map(c => c.id), steps: r.status === 'new' && r.now ? recipe(r.now) : r.items.filter(i => !isValue(i) && !isDecision(i)).map(i => ({ kind: i.type, text: i.type === 'added' ? `now also ${i.what}` : `no longer ${i.what}`, when: i.type === 'removed' || i.is.k === 'yes' ? '' : i.now, line: i.line })), code });
  }
  for (const d of diffs) if (d.kind !== 'logic') {
    const dropped = d.kind === 'test' ? d.lines.filter(l => l.t === '-' && /\b(expect|assert)\b/.test(l.s)).length - d.lines.filter(l => l.t === '+' && /\b(expect|assert)\b/.test(l.s)).length : 0;
    const skips = d.kind === 'test' ? d.lines.filter(l => l.t === '+' && /\b(it|test|describe)\.(skip|only|todo)\b|\bx(it|describe)\(/.test(l.s)).length : 0, risky = /migration|\.sql$|\.prisma$|(^|\/)\.github\/|Dockerfile|\.env|package\.json$/.test(d.file);
    blocks.push({ id: hash(d.file), file: d.file, unit: d.file.split('/').at(-1)!, line: 1, lane: dropped > 0 || skips || risky ? 'walk' : 'glance', why: skips ? `${skips} test${skips > 1 ? 's' : ''} skipped or isolated` : dropped > 0 ? `${dropped} fewer check${dropped > 1 ? 's' : ''} in this test` : risky ? 'schema, build or dependency change' : d.binary ? 'binary file' : { test: 'test', docs: 'docs', generated: 'generated', other: 'not TypeScript or JavaScript', logic: '' }[d.kind], changed: d.lines.length, steps: [], cards: [], values: [], code: d.lines.slice(0, 400) });
  }
  const now = files.flatMap(f => (f.new?.units ?? []).map(u => ({ file: f.file, u }))), bad: Broken[] = [], seen = new Set(files.map(f => f.file));
  for (const d of saved) if (!seen.has(d.file)) { seen.add(d.file); let s: string | undefined; try { s = head ? git(cwd, 'show', `${head}:${d.file}`) : fs.readFileSync(path.join(cwd, d.file), 'utf8'); } catch { /* deleted */ } if (s !== undefined) now.push(...extract(d.file, s).units.map(u => ({ file: d.file, u }))); }
  for (const [i, d] of saved.entries()) { const b = await broken(d, now, saved.slice(i + 1)); if (b) bad.push(b); }
  const order = (c: Card) => (c.answer ? 4 : 0) + (isValue(c) ? 2 : 0) + (c.sensitive ? 0 : 1);
  cards.sort((a, b) => order(a) - order(b));
  const n = (l: string) => blocks.filter(b => b.lane === l).reduce((s, b) => s + b.changed, 0);
  return { base, head: head ?? 'working copy', cards, blocks, broken: bad.map(b => ({ id: b.decision.id, question: b.decision.question, answer: b.decision.answer, why: b.why, missing: b.missing, ...(b.decision.note && { note: b.decision.note }) })), decided: saved.length, totals: { files: diffs.length, lines: diffs.reduce((s, d) => s + d.lines.length, 0), cards: cards.filter(c => !isValue(c)).length, values: cards.filter(isValue).length, walk: n('walk'), glance: n('glance') }, warnings };
}
