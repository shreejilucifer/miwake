// npm run media: records the images in docs/media from the real tool running on the sample shop.
// Needs ffmpeg and Chrome. Set CHROME to its path if it isn't found.
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { git } from '../src/repo.ts';
import { commit, makeSample } from './sample.ts';

const root = path.resolve(import.meta.dirname, '..'), out = path.join(root, 'docs/media'), tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'dd-media-'));
const chromePath = process.env.CHROME ?? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/usr/bin/google-chrome', '/usr/bin/chromium'].find(p => fs.existsSync(p));
if (!chromePath) throw new Error('Chrome was not found. Set CHROME to its path.');
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;');
const cli = (cwd: string, ...a: string[]) => { try { return execFileSync(process.execPath, [path.join(root, 'src/cli.ts'), ...a], { cwd, encoding: 'utf8', stdio: 'pipe' }); } catch (e: any) { return String(e.stdout); } };

// ---- a small remote control for headless Chrome
const chrome = spawn(chromePath, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${tmp}/profile`, '--no-first-run', '--hide-scrollbars', '--allow-file-access-from-files', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
const port = await new Promise<string>((ok, no) => { let s = ''; chrome.stderr.on('data', d => { s += d; const m = /127\.0\.0\.1:(\d+)/.exec(s); if (m) ok(m[1]!); }); chrome.on('exit', () => no(new Error('Chrome did not start.'))); });
const tab = (await (await fetch(`http://127.0.0.1:${port}/json`)).json() as any[]).find(t => t.type === 'page');
const ws = new WebSocket(tab.webSocketDebuggerUrl), waiting = new Map<number, [(v: any) => void, (e: Error) => void]>(); let n = 0;
await new Promise(r => ws.addEventListener('open', r));
ws.addEventListener('message', e => { const m = JSON.parse(String(e.data)), w = waiting.get(m.id); if (w) { waiting.delete(m.id); m.error ? w[1](new Error(m.error.message)) : w[0](m.result); } });
const send = (method: string, params = {}) => new Promise<any>((ok, no) => { waiting.set(++n, [ok, no]); ws.send(JSON.stringify({ id: n, method, params })); });
const run = async (js: string) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${js}})()`, awaitPromise: true, returnByValue: true }); if (r.exceptionDetails) throw new Error(r.exceptionDetails.exception?.description); return r.result.value; };
const size = (width: number, height: number, deviceScaleFactor: number) => send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor, mobile: false });
const theme = (value: 'light' | 'dark') => send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
const open = async (file: string) => { await send('Page.navigate', { url: pathToFileURL(file).href }); await new Promise(r => setTimeout(r, 700)); await run('try{localStorage.clear()}catch{}'); await send('Page.reload'); await new Promise(r => setTimeout(r, 700)); };
const shot = async (file: string) => fs.writeFileSync(file, Buffer.from((await send('Page.captureScreenshot', { format: 'png' })).data, 'base64'));
const key = (k: string) => run(`document.dispatchEvent(new KeyboardEvent('keydown',{key:'${k}',bubbles:true}))`);

function gif(name: string) {
  const frames: [string, number][] = [];
  return {
    async frame(seconds: number) { const f = path.join(tmp, `${name}-${frames.length}.png`); await shot(f); frames.push([f, seconds]); },
    save(width: number) {
      const list = path.join(tmp, `${name}.txt`), last = frames.at(-1)!;
      fs.writeFileSync(list, frames.map(([f, s]) => `file '${f}'\nduration ${s}`).join('\n') + `\nfile '${last[0]}'\n`);
      execFileSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', list, '-vf', `fps=10,scale=${width}:-1:flags=lanczos,split[a][b];[a]palettegen=max_colors=96[p];[b][p]paletteuse=dither=none:diff_mode=rectangle`, path.join(out, `${name}.gif`)]);
    },
  };
}

try {
  fs.mkdirSync(out, { recursive: true });
  const shop = makeSample(), page = path.join(tmp, 'review.html'); cli(shop, 'export', page);

  // 1. A whole review, start to finish.
  await theme('light'); await size(1000, 700, 1.5); await open(page);
  const say = (t: string) => run(`let c=document.getElementById('cap');if(!c){c=document.createElement('div');c.id='cap';c.style='position:fixed;left:0;right:0;bottom:0;z-index:9;background:#0b1f4b;color:#fff;padding:13px 5vw;font:600 19px system-ui';document.body.append(c)}c.textContent=${JSON.stringify(t)}`);
  const g = gif('review'), tabTo = (t: string) => run(`document.querySelector('#tab-${t}').click();document.activeElement.blur();scrollTo(0,0)`);
  const tick = () => run(`const b=[...document.querySelectorAll('[data-seen]')].find(b=>b.textContent!=='Undo');b?.click();document.activeElement.blur();scrollTo(0,0)`);
  await say('A change to a shop: 56 lines, but only 4 decisions'); await g.frame(2.6);
  await say('Revoked sessions are accepted now? Press N: not intended'); await g.frame(3); await key('n');
  await say('Shipped orders can be cancelled now. Press Y: intended'); await g.frame(3); await key('y');
  await say('Free shipping from 40 instead of 50, and for Ireland. Y'); await g.frame(3.2); await key('y');
  await say('And the button shows for shipped orders. Y'); await g.frame(2.2); await key('y');
  await say('Next, the same steps with different values'); await g.frame(2.8);
  for (let i = 0; i < 3; i++) { await tick(); await g.frame(0.5); }
  await tabTo('walk'); await run(`document.querySelector('nav').scrollIntoView()`); await say('New code reads as steps: what stops it, then what it does'); await g.frame(4.2);
  await run('scrollTo(0,0)'); for (let i = await run(`return document.querySelectorAll('[data-seen]').length`); i > 0; i--) { await tick(); await g.frame(0.45); }
  await tabTo('glance'); await say('The rest needs a glance'); await g.frame(2); await run(`document.querySelector('[data-all]')?.click();scrollTo(0,0)`);
  await say('Done. Every square is cleared'); await g.frame(3.4); g.save(900);

  // 2. Stills, for light and dark pages.
  for (const t of ['light', 'dark'] as const) {
    await theme(t); await size(1000, 760, 2); await open(page); await shot(path.join(out, `decide-${t}.png`));
    await run(`document.querySelector('#tab-walk').click();document.activeElement.blur();document.querySelector('nav').scrollIntoView()`); await size(1000, 620, 2); await shot(path.join(out, `walk-${t}.png`));
  }

  // 3. The same change as a normal diff and as a decision.
  const diff = git(shop, 'diff', '-U1', '--', 'src/auth/session.ts').split('\n').slice(4).filter(l => l && !l.startsWith('@@'));
  const css = `*{box-sizing:border-box}body{margin:0;font:16px/1.5 system-ui}h2{font-size:22px;margin:0 0 14px}pre{font:15px/1.9 ui-monospace,Menlo,monospace;margin:0}`;
  fs.writeFileSync(path.join(tmp, 'compare.html'), `<!DOCTYPE html><meta charset=utf-8><style>${css}body{background:#fff;color:#0b1f4b;display:grid;grid-template-columns:700px 1fr;height:470px}section{padding:28px}section+section{padding:28px 0 0 28px;background:#eef1f8;overflow:hidden}pre div{padding:0 10px;white-space:pre;overflow:hidden}.a{background:#dff5e8}.d{background:#fde3ec}iframe{border:0;width:640px;height:380px;border-radius:8px 0 0 0;background:#fff}</style>
<section><h2>What a diff shows you</h2><pre>${diff.map(l => `<div class="${l[0] === '+' ? 'a' : l[0] === '-' ? 'd' : ''}">${esc(l)}</div>`).join('')}</pre></section><section><h2>What Miwake asks you</h2><iframe src="review.html"></iframe></section>`);
  await theme('light'); await size(1360, 470, 2); await open(path.join(tmp, 'compare.html'));
  await run(`const d=document.querySelector('iframe').contentDocument;d.querySelector('header').remove();d.querySelector('nav').remove();d.querySelector('.top').remove();d.querySelector('main').style.padding='22px'`); await shot(path.join(out, 'compare.png'));

  // 4. A saved answer catches the same mistake later. Everything printed is the tool's real output.
  const session = path.join(shop, 'src/auth/session.ts'), changed = fs.readFileSync(session, 'utf8'), lines: string[] = [], t = gif('protect');
  git(shop, 'checkout', '-q', 'HEAD', '--', 'src/auth/session.ts'); commit(shop, 'Everything else');
  const term = path.join(tmp, 'term.html'); fs.writeFileSync(term, `<!DOCTYPE html><meta charset=utf-8><style>${css}body{background:#0b1f4b;color:#dfe6fa;height:100vh;padding:26px 30px;overflow:hidden}pre{font-size:16px;line-height:1.55;white-space:pre-wrap}b{color:#fff}i{color:#9fb0dc;font-style:normal}.x{color:#ff7aa8}.k{color:#7fe0b4}</style><pre></pre>`);
  await size(1000, 430, 1.5); await open(term);
  const show = async (html: string, s: number) => { lines.push(html); await run(`document.querySelector('pre').innerHTML=${JSON.stringify(lines.join('\n'))}`); await t.frame(s); };
  const out1 = (s: string) => esc(s.trim()).replace(/^x .*$/gm, '<span class="x">$&</span>').replace(/^(Saved .*|0 open, 0 to fix, 0 broken\..*)$/gm, '<span class="k">$1</span>');
  const cmd = async (a: string[], typed = `miwake ${a.map(x => /\s/.test(x) ? `"${x}"` : x).join(' ')}`) => { await show(`<b>$ ${esc(typed)}</b>`, 0.9); await show(out1(cli(shop, ...a)) + '\n', 2.8); };
  fs.writeFileSync(session, changed); await show('<i># An agent rewrites the session check and drops "revoked"</i>', 1.6); await cmd(['check']);
  const id = /^- (\w+)/m.exec(cli(shop, 'check'))![1]!; await cmd(['decide', id, 'no', 'Revoked sessions must stay out']);
  lines.length = 0; git(shop, 'checkout', '-q', 'HEAD', '--', 'src/auth/session.ts'); await show('<i># The code is fixed</i>', 1.2); await cmd(['check']);
  fs.writeFileSync(session, 'export const sessionValid = (session: Session | null, now: number) =>\n  Boolean(session) && now < session.expiresAt;\n');
  await show('<i># Weeks later: the same mistake, written differently</i>', 1.8); await cmd(['check']); await t.frame(3); t.save(900);
  fs.rmSync(shop, { recursive: true, force: true });
} finally {
  ws.close(); const gone = new Promise(r => chrome.once('exit', r)); chrome.kill(); await gone;
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
for (const f of fs.readdirSync(out)) console.log(f, `${Math.round(fs.statSync(path.join(out, f)).size / 1024)} KB`);
