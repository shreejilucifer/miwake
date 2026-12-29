// Runs over a repository's past commits. Reads history only; never runs its code.
// size:   how much a reviewer is asked, per commit
// recall: for each "fix" commit, find the commit that last wrote the lines it changed (git blame), and ask whether the
//         (skipping bulk commits of over 2,000 lines, which mostly move code they did not write)
//         decision diff of THAT commit had an item in the function that later needed fixing.
// node eval/history.ts <repo> <shard> <shards> <seconds> <out.json>
import fs from 'node:fs';
import { git, compareAt, isDecision, isValue, kindOf, diffOf, owners } from '../src/repo.ts';
const [repo, shard, shards, secs, file] = process.argv.slice(2) as [string, string, string, string, string];
const end = Date.now() + +secs * 1000, log = git(repo, 'log', '--no-merges', '--format=%H%x09%s').trim().split('\n').map(l => l.split('\t') as [string, string]);
const known = new Set(log.map(l => l[0])), out = { size: [] as any[], fixes: [] as any[], errors: 0 }, cache = new Map<string, ReturnType<typeof compareAt>>();
const at = (s: string) => { let c = cache.get(s); if (!c) cache.set(s, c = compareAt(repo, s + '^', s)); return c; };
const save = () => fs.writeFileSync(file, JSON.stringify(out)), fixes = log.filter(([, s]) => /^fix\b|\bfix(es|ed)?\b/i.test(s) && !/typo|lint|test|docs?\b|build|ci\b|deps|style/i.test(s));
let turn = 0;
for (let i = +shard; Date.now() < end && (i < fixes.length || i < log.length); i += +shards) {
  try {
    const f = fixes[i];
    if (f) {
      const removed = diffOf(repo, f[0] + '^', f[0]).filter(d => kindOf(d.file) === 'logic').flatMap(d => d.lines.filter(l => l.t === '-' && /[\w]/.test(l.s) && !/^\s*(import|\/\/|\*)/.test(l.s)).map(l => ({ file: d.file, n: l.n })));
      if (removed.length && removed.length <= 30) {
        const votes = new Map<string, { file: string; line: number }[]>();
        for (const r of removed) { const m = /^(\w{40}) (\d+)[\s\S]*?\nfilename (.+)/m.exec(git(repo, 'blame', '--porcelain', '-L', `${r.n},${r.n}`, f[0] + '^', '--', r.file)); if (m && known.has(m[1]!) && m[1] !== log.at(-1)![0]) votes.set(m[1]!, [...(votes.get(m[1]!) ?? []), { file: m[3]!, line: +m[2]! }]); }
        const top = [...votes].sort((a, b) => b[1].length - a[1].length)[0];
        if (top && diffOf(repo, top[0] + '^', top[0]).filter(d => d.kind === 'logic').reduce((s, d) => s + d.lines.length, 0) <= 2000) {
          const { units, diffs } = await at(top[0]), inside = (l: { file: string; line: number }) => units.filter(u => u.file === l.file && u.now && l.line >= u.now.line && l.line < u.now.line + u.now.lines).sort((a, b) => a.now!.lines - b.now!.lines)[0];
          const us = [...new Set(top[1].map(inside).filter(u => u !== undefined))], items = units.flatMap(u => u.items), lines = diffs.filter(d => d.kind === 'logic').reduce((s, d) => s + d.lines.length, 0), own = owners(diffs, units);
          if (us.length && lines <= 2000) out.fixes.push({ fix: f[0].slice(0, 9), title: f[1], from: top[0].slice(0, 9), lines, asked: items.filter(isDecision).length, values: items.filter(isValue).length,
            decision: us.some(u => u.items.some(isDecision)), value: us.some(u => u.items.some(isValue)), isNew: us.some(u => u.status === 'new'), shownLines: units.filter(u => u.items.some(isDecision)).reduce((s, u) => s + (own.get(u)?.length ?? 0), 0), shownAll: units.filter(u => u.items.length || u.status === 'new').reduce((s, u) => s + (own.get(u)?.length ?? 0), 0), valueLines: units.filter(u => u.items.some(i => isDecision(i) || isValue(i))).reduce((s, u) => s + (own.get(u)?.length ?? 0), 0), unit: us[0]!.unit, status: us[0]!.status });
        }
      }
    }
    const c = log[i];
    if (c && i < log.length - 1 && turn++ % 4 === 0) {
      const t = Date.now(), { units, diffs } = await at(c[0]), logic = diffs.filter(d => d.kind === 'logic'), own = owners(diffs, units), items = units.flatMap(u => u.items);
      if (logic.length) out.size.push({ sha: c[0].slice(0, 9), ms: Date.now() - t, lines: logic.reduce((s, d) => s + d.lines.length, 0), decisions: items.filter(isDecision).length, values: items.filter(isValue).length, sensitive: items.filter(x => isDecision(x) && x.sensitive).length,
        by: Object.fromEntries(['same', 'reworded', 'changed', 'new', 'removed', 'moved'].map(s => [s, units.filter(u => u.status === s).reduce((n, u) => n + (own.get(u)?.length ?? 0), 0)])) });
    }
  } catch (e: any) { out.errors++; if (out.errors < 4) console.error(String(e.message).slice(0, 200)); }
}
save(); process.exit(0);
