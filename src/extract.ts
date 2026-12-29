// Reads a file into units (functions, handlers, callbacks) and, for each, what it does and under which condition.
import ts from 'typescript';
import { and, canon, not, NO, or, YES, type F } from './logic.ts';

export type Kind = 'return' | 'throw' | 'call' | 'set' | 'render' | 'value';
/** One thing a unit does. `key` says what, `detail` says with which values, `when` says in which cases. */
export type Act = { kind: Kind; key: string; detail: string; when: F; line: number };
export type Unit = { name: string; acts: Act[]; line: number; lines: number; raw: string };
type Env = Map<string, string>; // local constants, written in terms of what they were made from

const K = ts.SyntaxKind, QUIET = /^(console|logger|log)\b/, LOOKS = /^(className|class|style|key|ref|data-.*|aria-.*|size|variant)$/, SWITCHES = /^(disabled|hidden|open|readOnly|required|checked|enabled|isOpen|isDisabled)$/;

/** Source text without comments, formatting, types or nested function bodies. With `env`, local constants are expanded. */
export function text(n: ts.Node, env?: Env): string {
  const out: string[] = [];
  const go = (x: ts.Node): void => {
    if (ts.isFunctionLike(x)) { out.push('ƒ'); return; }
    if (ts.isJsxElement(x)) { out.push(`<${x.openingElement.tagName.getText()}>`); return; }
    if (ts.isJsxSelfClosingElement(x)) { out.push(`<${x.tagName.getText()}>`); return; }
    if (ts.isJsxFragment(x)) { out.push('<>'); return; }
    if (ts.isAsExpression(x) || ts.isNonNullExpression(x) || ts.isSatisfiesExpression(x)) return go(x.expression);
    if (ts.isStringLiteral(x) || ts.isNoSubstitutionTemplateLiteral(x)) { out.push(JSON.stringify(x.text)); return; }
    if (ts.isIdentifier(x)) {
      const p = x.parent, name = (ts.isPropertyAccessExpression(p) && p.name === x) || (ts.isPropertyAssignment(p) && p.name === x), v = name ? undefined : env?.get(x.text);
      out.push(v === undefined ? x.text : ts.isShorthandPropertyAssignment(p) ? `${x.text}: ${v}` : v); return;
    }
    const kids = x.getChildren();
    if (!kids.length) { const s = x.getText(); if (s) out.push(env && s === '?.' ? '.' : s); return; }
    const args = (x as any).typeArguments as ts.NodeArray<ts.Node> | undefined, isCall = ts.isCallExpression(x) || ts.isNewExpression(x);
    for (const c of kids) {
      if (args && isCall && (c.pos === args.pos || ((c.kind === K.LessThanToken || c.kind === K.GreaterThanToken) && c.pos >= args.pos - 1 && c.pos <= args.end))) continue;
      go(c);
    }
  };
  go(n);
  let s = '';
  for (const [i, t] of out.entries()) {
    if (t === ',' && /^[)\]}]$/.test(out[i + 1] ?? '')) continue;
    s += !s || /[.([!]$|\?\.$/.test(s) || /^(\.|\?\.|[)\],;:]|\()$/.test(t) && !(t === '(' && /(=>|&&|\|\||[=<>+\-*/?:,{]|return|await)$/.test(s)) ? t : ' ' + t;
  }
  return s;
}
/** Everything except comments, formatting, types and nested functions. Equal text means nothing here changed. */
function raw(root: ts.Node): string {
  const out: string[] = [], go = (x: ts.Node): void => {
    if (x !== root && ts.isFunctionLike(x) && (x as any).body) { out.push('ƒ'); return; }
    if (ts.isTypeNode(x) && !ts.isExpressionWithTypeArguments(x) || ts.isInterfaceDeclaration(x) || ts.isTypeAliasDeclaration(x) || ts.isJSDoc(x)) return;
    if (x.parent === root && ts.isFunctionLike(root) && (root as any).name === x) return; // renaming is reported separately
    const kids = x.getChildren(); if (kids.length) kids.forEach(go); else { const s = x.getText(); if (s && !/^[,;:]$/.test(s)) out.push(s.trim()); }
  };
  go(root); return out.join(' ');
}
const strip = (e: ts.Expression): ts.Expression => { while (ts.isParenthesizedExpression(e) || ts.isAsExpression(e) || ts.isNonNullExpression(e) || ts.isSatisfiesExpression(e)) e = e.expression; return e; };

export function cond(e0: ts.Expression, env: Env): F {
  const e = strip(e0), term = (x: ts.Expression) => text(strip(x), env), seen = (x: ts.Node) => text(x);
  if (e.kind === K.TrueKeyword) return YES;
  if (e.kind === K.FalseKeyword || e.kind === K.NullKeyword) return NO;
  if (ts.isPrefixUnaryExpression(e) && e.operator === K.ExclamationToken) return not(cond(e.operand, env));
  if (ts.isCallExpression(e) && e.arguments.length === 1) {
    if (ts.isIdentifier(e.expression) && e.expression.text === 'Boolean') return cond(e.arguments[0]!, env);
    if (ts.isPropertyAccessExpression(e.expression) && e.expression.name.text === 'includes') {
      const list = strip(e.expression.expression), l = term(e.arguments[0]!), name = seen(e.arguments[0]!);
      if (ts.isArrayLiteralExpression(list) && list.elements.length && !list.elements.some(ts.isSpreadElement)) return or(...list.elements.map(x => equal(l, term(x), name, seen(x))));
    }
  }
  if (ts.isBinaryExpression(e)) {
    const op = e.operatorToken.kind, { left: a, right: b } = e;
    if (op === K.AmpersandAmpersandToken) return and(cond(a, env), cond(b, env));
    if (op === K.BarBarToken) return or(cond(a, env), cond(b, env));
    const A = term(a), B = term(b), sa = seen(a), sb = seen(b);
    if (op === K.EqualsEqualsEqualsToken) return equal(A, B, sa, sb);
    if (op === K.ExclamationEqualsEqualsToken) return not(equal(A, B, sa, sb));
    if (op === K.EqualsEqualsToken || op === K.ExclamationEqualsToken) {
      const f = B === 'null' || B === 'undefined' ? or(equal(A, 'null', sa, 'null'), equal(A, 'undefined', sa, 'undefined')) : equal(A, B, sa, sb);
      return op === K.EqualsEqualsToken ? f : not(f);
    }
    if (op === K.LessThanToken) return { k: 'cmp', op: '<', l: A, r: B, show: `${sa} < ${sb}`, neg: `${sa} >= ${sb}` };
    if (op === K.GreaterThanToken) return { k: 'cmp', op: '<', l: B, r: A, show: `${sa} > ${sb}`, neg: `${sa} <= ${sb}` };
    if (op === K.GreaterThanEqualsToken) return not({ k: 'cmp', op: '<', l: A, r: B, show: `${sa} < ${sb}`, neg: `${sa} >= ${sb}` });
    if (op === K.LessThanEqualsToken) return not({ k: 'cmp', op: '<', l: B, r: A, show: `${sa} > ${sb}`, neg: `${sa} <= ${sb}` });
  }
  if (ts.isIdentifier(e)) { const f = flags.get(env)?.get(e.text); if (f) return f; }
  return { k: 'is', key: term(e), show: seen(e) };
}
function equal(l: string, r: string, sl: string, sr: string): F {
  const lit = (s: string) => /^(-?\d|"|null$|undefined$|true$|false$)/.test(s);
  if (lit(l) && !lit(r) || (!lit(l) && !lit(r) && r < l)) [l, r, sl, sr] = [r, l, sr, sl];
  if (r === 'true' || r === 'false') { const f: F = { k: 'is', key: l, show: sl }; return r === 'true' ? f : not(f); }
  return { k: 'cmp', op: '=', l, r, show: `${sl} === ${sr}`, neg: `${sl} !== ${sr}` };
}
// Boolean local constants keep their full formula, so that naming a condition does not look like a change.
const flags = new WeakMap<Env, Map<string, F>>();
const fork = (env: Env): Env => { const e = new Map(env); flags.set(e, new Map(flags.get(env))); return e; };

const isBool = (e0: ts.Expression): boolean => {
  const e = strip(e0);
  if (e.kind === K.TrueKeyword || e.kind === K.FalseKeyword) return true;
  if (ts.isPrefixUnaryExpression(e)) return e.operator === K.ExclamationToken;
  if (ts.isBinaryExpression(e)) {
    const o = e.operatorToken.kind;
    if (o === K.AmpersandAmpersandToken || o === K.BarBarToken) return isBool(e.left) && isBool(e.right);
    return [K.EqualsEqualsEqualsToken, K.ExclamationEqualsEqualsToken, K.EqualsEqualsToken, K.ExclamationEqualsToken, K.LessThanToken, K.LessThanEqualsToken, K.GreaterThanToken, K.GreaterThanEqualsToken, K.InKeyword, K.InstanceOfKeyword].includes(o);
  }
  if (ts.isCallExpression(e)) return /(^|\.)(Boolean|includes|some|every|startsWith|endsWith|has|test|(is|has|can|should)[A-Z]\w*)$/.test(e.expression.getText());
  return ts.isIdentifier(e) && /^(is|has|can|should)[A-Z]/.test(e.text);
};
const pure = (n: ts.Node): boolean => !(ts.isCallExpression(n) || ts.isNewExpression(n) || ts.isAwaitExpression(n) || ts.isFunctionLike(n) || ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n) || ts.isObjectLiteralExpression(n) || ts.isArrayLiteralExpression(n)) && !ts.forEachChild(n, c => !pure(c));

export function extract(file: string, source: string): { units: Unit[]; errors: number } {
  const sf = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true, /x$/.test(file) ? ts.ScriptKind.TSX : /\.[mc]?js$/.test(file) ? ts.ScriptKind.JSX : ts.ScriptKind.TS);
  const units: Unit[] = [], used = new Map<string, number>(), at = (n: ts.Node) => sf.getLineAndCharacterOfPosition(n.getStart(sf)).line + 1;

  function unit(name: string, node: ts.Node, body: (u: Unit) => void) {
    const n = (used.get(name) ?? 0) + 1; used.set(name, n);
    const u: Unit = { name: n > 1 ? `${name} #${n}` : name, acts: [], line: at(node), lines: node.getText(sf).split('\n').length, raw: raw(node) };
    units.push(u); body(u);
  }
  const named = (n: ts.Node): string => {
    const p = n.parent;
    if ((ts.isFunctionDeclaration(n) || ts.isFunctionExpression(n) || ts.isMethodDeclaration(n) || ts.isAccessor(n)) && n.name) return n.name.getText(sf);
    if (ts.isConstructorDeclaration(n)) return 'constructor';
    if (ts.isVariableDeclaration(p) || ts.isPropertyDeclaration(p) || ts.isPropertyAssignment(p)) return p.name.getText(sf);
    if (ts.isJsxExpression(p) && ts.isJsxAttribute(p.parent)) return `<${p.parent.parent.parent.tagName.getText(sf)}> ${p.parent.name.getText(sf)}`;
    if (ts.isCallExpression(p)) {
      const f = p.expression, callee = ts.isPropertyAccessExpression(f) ? f.name.text : f.getText(sf).slice(0, 40), first = p.arguments[0];
      const holder = p.parent; // const x = useCallback(() => …): the name of x is more useful
      if (ts.isVariableDeclaration(holder) && ts.isIdentifier(holder.name) && !/^(map|filter|find|some|every|reduce|flatMap|sort)$/.test(callee)) return `${holder.name.text}`;
      return first && ts.isStringLiteral(first) ? `${callee}(${JSON.stringify(first.text)})` : `${callee} callback`;
    }
    return 'function';
  };
  function fn(f: ts.FunctionLikeDeclaration, env: Env, outer: string) {
    if (!f.body) return;
    const body = f.body, name = outer ? `${outer} › ${named(f)}` : named(f);
    unit(name, f, u => {
      const e = fork(env), hide = (b: ts.BindingName) => { if (ts.isIdentifier(b)) { e.delete(b.text); flags.get(e)!.delete(b.text); } else for (const x of b.elements) if (ts.isBindingElement(x)) hide(x.name); };
      const c = walker(u, name);
      for (const p of f.parameters) { hide(p.name); if (p.initializer) c.add('value', `default for ${p.name.getText(sf)}`, text(p.initializer), YES, p); }
      if (ts.isBlock(body)) c.block(body.statements, YES, e); else c.ret(body, YES, e);
    });
  }

  function walker(u: Unit, path: string) {
    const add = (kind: Kind, key: string, detail: string, when: F, n: ts.Node) => { if (when.k !== 'no') u.acts.push({ kind, key, detail, when, line: at(n) }); };

    /** Finds nested functions and conditional rendering inside an expression. */
    function dig(n: ts.Node, g: F, env: Env): void {
      if (ts.isFunctionLike(n)) return fn(n as ts.FunctionLikeDeclaration, env, path);
      if (ts.isClassLike(n)) return cls(n, env);
      if (ts.isConditionalExpression(n)) { const c = cond(n.condition, env); dig(n.condition, g, env); branch(n.whenTrue, and(g, c), env); branch(n.whenFalse, and(g, not(c)), env); return; }
      if (ts.isBinaryExpression(n) && (n.operatorToken.kind === K.AmpersandAmpersandToken || n.operatorToken.kind === K.BarBarToken)) {
        const c = cond(n.left, env); dig(n.left, g, env); branch(n.right, and(g, n.operatorToken.kind === K.BarBarToken ? not(c) : c), env); return;
      }
      if (ts.isJsxOpeningElement(n) || ts.isJsxSelfClosingElement(n)) {
        const tag = label(n);
        for (const a of n.attributes.properties) {
          if (!ts.isJsxAttribute(a)) { dig(a, g, env); continue; }
          const key = a.name.getText(sf), v = a.initializer;
          if (v && ts.isJsxExpression(v) && v.expression) {
            const e = strip(v.expression);
            if (SWITCHES.test(key)) add('set', `<${tag}> ${key}`, 'on', and(g, cond(e, env)), a);
            else if (!LOOKS.test(key) && !ts.isFunctionLike(e)) add('value', `<${tag}> ${key}`, text(e), g, a);
            dig(e, g, env);
          } else if (!v && SWITCHES.test(key)) add('set', `<${tag}> ${key}`, 'on', g, a);
        }
        return;
      }
      if (ts.isJsxText(n) && n.text.trim()) { add('value', `text in ${holder(n)}`, JSON.stringify(n.text.trim().replace(/\s+/g, ' ')), g, n); return; }
      if (ts.isJsxExpression(n) && n.expression && !ts.isJsxAttribute(n.parent) && pure(strip(n.expression)) && !isGate(strip(n.expression))) add('value', `text in ${holder(n)}`, text(n.expression), g, n);
      ts.forEachChild(n, c => dig(c, g, env));
    }
    function holder(n: ts.Node) { const p = n.parent; return ts.isJsxElement(p) ? `<${label(p.openingElement)}>` : '<>'; }
    function isGate(e: ts.Expression) { return ts.isConditionalExpression(e) || ts.isBinaryExpression(e) && [K.AmpersandAmpersandToken, K.BarBarToken].includes(e.operatorToken.kind); }
    function branch(e0: ts.Expression, g: F, env: Env) {
      const e = strip(e0);
      if (ts.isJsxElement(e) || ts.isJsxSelfClosingElement(e)) add('render', `<${label(ts.isJsxElement(e) ? e.openingElement : e)}>`, '', g, e);
      dig(e, g, env);
    }
    function label(n: ts.JsxOpeningLikeElement) {
      const id = n.attributes.properties.find(a => ts.isJsxAttribute(a) && /^(name|id|href|to|type)$/.test(a.name.getText(sf)) && a.initializer && ts.isStringLiteral(a.initializer)) as ts.JsxAttribute | undefined;
      return n.tagName.getText(sf) + (id ? ` ${id.getText(sf)}` : '');
    }
    /** An expression used for its effect. */
    function act(e0: ts.Expression, g: F, env: Env): void {
      let e = strip(e0); while (ts.isAwaitExpression(e) || ts.isVoidExpression(e)) e = strip(e.expression);
      if (ts.isConditionalExpression(e)) { const c = cond(e.condition, env); act(e.whenTrue, and(g, c), env); act(e.whenFalse, and(g, not(c)), env); return; }
      if (ts.isBinaryExpression(e)) {
        const o = e.operatorToken.kind;
        if (o === K.AmpersandAmpersandToken || o === K.BarBarToken) { const c = cond(e.left, env); act(e.right, and(g, o === K.BarBarToken ? not(c) : c), env); return; }
        if (o >= K.FirstAssignment && o <= K.LastAssignment) { add('set', text(e.left), (o === K.EqualsToken ? '' : `${e.operatorToken.getText(sf)} `) + text(e.right), g, e); dig(e.right, g, env); return; }
      }
      if (ts.isCallExpression(e)) { const c = text(e.expression); if (!QUIET.test(c)) add('call', c, e.arguments.map(a => text(a)).join(', '), g, e); }
      else if (ts.isDeleteExpression(e) || ts.isPostfixUnaryExpression(e) || ts.isPrefixUnaryExpression(e)) add('call', text(e), '', g, e);
      dig(e, g, env);
    }
    function ret(e0: ts.Expression, g: F, env: Env): void {
      const e = strip(e0);
      if (ts.isConditionalExpression(e)) { const c = cond(e.condition, env); dig(e.condition, g, env); ret(e.whenTrue, and(g, c), env); ret(e.whenFalse, and(g, not(c)), env); return; }
      if (isBool(e) || ts.isIdentifier(e) && flags.get(env)!.has(e.text)) { const c = cond(e, env); add('return', '', 'true', and(g, c), e); add('return', '', 'false', and(g, not(c)), e); }
      else add('return', '', ts.isJsxElement(e) || ts.isJsxFragment(e) || ts.isJsxSelfClosingElement(e) ? 'the view' : text(e), g, e);
      dig(e, g, env);
    }
    function bind(d: ts.VariableDeclaration, isConst: boolean, g: F, env: Env) {
      const fl = flags.get(env)!, forget = (b: ts.BindingName) => { if (ts.isIdentifier(b)) { env.delete(b.text); fl.delete(b.text); } else for (const x of b.elements) if (ts.isBindingElement(x)) forget(x.name); };
      forget(d.name);
      const init = d.initializer; if (!init) return;
      const e = strip(init);
      if (!ts.isFunctionLike(e)) add('value', d.name.getText(sf).replace(/\s+/g, ' '), text(init), g, d);
      dig(init, g, env);
      if (!isConst) return;
      if (ts.isIdentifier(d.name)) {
        if (isBool(e) && !ts.isIdentifier(e)) fl.set(d.name.text, cond(e, env));
        if (pure(e)) { const t = text(e, env); if (t.length < 200) env.set(d.name.text, /^[\w.$"]+$/.test(t) ? t : `(${t})`); }
      } else if (ts.isObjectBindingPattern(d.name) && pure(e)) {
        const base = text(e, env);
        for (const x of d.name.elements) if (ts.isIdentifier(x.name) && !x.dotDotDotToken && !x.initializer && (!x.propertyName || ts.isIdentifier(x.propertyName))) env.set(x.name.text, `${base}.${((x.propertyName ?? x.name) as ts.Identifier).text}`);
      }
    }
    function cls(c: ts.ClassLikeDeclaration, env: Env) {
      const name = c.name?.text ?? 'class', p = path ? `${path} › ${name}` : name;
      for (const m of c.members) {
        if (ts.isMethodDeclaration(m) || ts.isConstructorDeclaration(m) || ts.isAccessor(m)) fn(m, env, p);
        else if (ts.isPropertyDeclaration(m) && m.initializer) { const e = strip(m.initializer); if (ts.isArrowFunction(e) || ts.isFunctionExpression(e)) fn(e, env, p); else { add('value', `${name}.${m.name.getText(sf)}`, text(e), YES, m); dig(e, YES, env); } }
      }
    }

    /** Walks statements and returns the condition under which control gets past them. */
    function block(ss: readonly ts.Statement[], g: F, env: Env): F { for (const s of ss) g = stmt(s, g, env); return g; }
    function stmt(s: ts.Statement, g: F, env: Env): F {
      const inner = (b: ts.Statement, h: F) => ts.isBlock(b) ? block(b.statements, h, fork(env)) : stmt(b, h, fork(env));
      if (ts.isReturnStatement(s)) { if (s.expression) ret(s.expression, g, env); else add('return', '', 'nothing', g, s); return NO; }
      if (ts.isThrowStatement(s)) { add('throw', '', text(s.expression), g, s); return NO; }
      if (ts.isBreakOrContinueStatement(s)) return NO;
      if (ts.isBlock(s)) return inner(s, g);
      if (ts.isIfStatement(s)) {
        const c = cond(s.expression, env); dig(s.expression, g, env);
        const a = and(g, c), b = and(g, not(c)), x = inner(s.thenStatement, a), y = s.elseStatement ? inner(s.elseStatement, b) : b;
        return x === a && y === b ? g : or(x, y);
      }
      if (ts.isVariableStatement(s)) { for (const d of s.declarationList.declarations) bind(d, !!(s.declarationList.flags & ts.NodeFlags.Const), g, env); return g; }
      if (ts.isExpressionStatement(s)) { act(s.expression, g, env); return g; }
      if (ts.isFunctionDeclaration(s)) { fn(s, env, path); return g; }
      if (ts.isClassDeclaration(s)) { cls(s, env); return g; }
      if (ts.isExportAssignment(s)) { const e = strip(s.expression); if (!ts.isFunctionLike(e) && !ts.isIdentifier(e)) add('value', 'default export', text(e), g, s); dig(e, g, env); return g; }
      if (ts.isForOfStatement(s) || ts.isForInStatement(s)) { const t = `for each ${text(s.expression)}`; dig(s.expression, g, env); inner(s.statement, and(g, { k: 'is', key: t, show: t })); return g; }
      if (ts.isForStatement(s)) { const t = `loop while ${s.condition ? text(s.condition) : 'true'}`; inner(s.statement, and(g, { k: 'is', key: t, show: t })); return g; }
      if (ts.isWhileStatement(s) || ts.isDoStatement(s)) { inner(s.statement, and(g, cond(s.expression, env))); return g; }
      if (ts.isTryStatement(s)) {
        const x = inner(s.tryBlock, g), h = and(g, { k: 'is', key: 'an error was caught', show: 'an error was caught' }), y = s.catchClause ? inner(s.catchClause.block, h) : NO;
        const z = x === g ? g : or(x, y); return s.finallyBlock ? (inner(s.finallyBlock, g).k === 'no' ? NO : z) : z;
      }
      if (ts.isSwitchStatement(s)) {
        const on = strip(s.expression), l = text(on, env), sl = text(on), always = on.kind === K.TrueKeyword, tests = s.caseBlock.clauses.map(c => ts.isCaseClause(c) ? (always ? cond(c.expression, env) : equal(l, text(strip(c.expression), env), sl, text(c.expression))) : null);
        const none = and(...tests.filter(t => t !== null).map(not)); let fall: F = NO, out: F = tests.includes(null) ? NO : and(g, none);
        s.caseBlock.clauses.forEach((c, i) => {
          const enter = or(fall, and(g, tests[i] ?? none)), list = c.statements.flatMap(x => ts.isBlock(x) ? [...x.statements] : [x]), stop = list.findIndex(ts.isBreakStatement);
          const end = block(stop < 0 ? list : list.slice(0, stop), enter, fork(env));
          if (stop >= 0 || i === s.caseBlock.clauses.length - 1) { out = or(out, end); fall = NO; } else fall = end;
        });
        return out;
      }
      if (ts.isLabeledStatement(s)) return stmt(s.statement, g, env);
      return g;
    }
    return { add, block, ret };
  }

  const env: Env = new Map(); flags.set(env, new Map());
  unit('(top of file)', sf, u => { walker(u, '').block(sf.statements, YES, env); });
  return { units, errors: ((sf as any).parseDiagnostics ?? []).length };
}

/** The same act can appear in several places. Together, their conditions say when it happens at all. */
export function merged(u: Unit): Map<string, Act> {
  const m = new Map<string, Act>();
  for (const a of u.acts) { const id = `${a.kind}|${a.key}|${a.detail}`, b = m.get(id); m.set(id, b ? { ...b, when: or(b.when, a.when) } : a); }
  return m;
}
export const signature = (u: Unit) => [...merged(u)].map(([k, a]) => `${k}@${canon(a.when)}`).sort().join('\n');
