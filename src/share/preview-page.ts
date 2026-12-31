/**
 * The shared page as one HTML file on the person's own computer, for a share's
 * preview: they read what visitors would read before they say yes. Nothing in
 * it loads from anywhere, and it is never uploaded.
 */
import { readdirSync, rmSync, statSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { writePrivate } from '../util/private-fs.js';
import type { Removed, Snapshot } from './snapshot.js';
import { asksWorthListing, markdown, story, type Block, type Inline, type Part, type Turn } from './story.js';

const ENTITIES: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (s: unknown) => String(s ?? '').replace(/[&<>"']/g, (c) => ENTITIES[c]!);

const drawInline = (nodes: Inline[]): string =>
  nodes
    .map((n) => {
      if (n.t === 'text') return esc(n.text);
      if (n.t === 'code') return `<code>${esc(n.text)}</code>`;
      if (n.t === 'a') return `<a href="${esc(n.href)}" target="_blank" rel="noopener noreferrer">${drawInline(n.in)}</a>`;
      return `<${n.t}>${drawInline(n.in)}</${n.t}>`;
    })
    .join('');

function drawBlock(b: Block): string {
  if (b.b === 'code') return `<pre>${esc(b.text)}</pre>`;
  if (b.b === 'h') return `<h3>${drawInline(b.in)}</h3>`;
  if (b.b === 'quote') return `<blockquote>${drawInline(b.in)}</blockquote>`;
  if (b.b === 'table') {
    const row = (cells: Inline[][], tag: string) => `<tr>${cells.map((c) => `<${tag}>${drawInline(c)}</${tag}>`).join('')}</tr>`;
    return `<div class="wide"><table><thead>${row(b.head, 'th')}</thead><tbody>${b.rows.map((r) => row(r, 'td')).join('')}</tbody></table></div>`;
  }
  if (b.b === 'list') {
    const items = b.items.map((i) => `<li>${drawInline(i.in)}${i.sub.map(drawBlock).join('')}</li>`).join('');
    return b.start === null ? `<ul>${items}</ul>` : `<ol start="${b.start}">${items}</ol>`;
  }
  return `<p>${drawInline(b.in)}</p>`;
}
const prose = (text: string) => markdown(text).map(drawBlock).join('');

/** What they asked, as they typed it; a long paste is folded after its start. */
const ASK_SHOWN = 1200;
const ask = (text: string) =>
  text.length > ASK_SHOWN * 1.25
    ? `<p>${esc(text.slice(0, ASK_SHOWN))}…</p><details class="fold"><summary>Show the rest</summary><p>${esc(text.slice(ASK_SHOWN))}</p></details>`
    : `<p>${esc(text)}</p>`;

function part(p: Part): string {
  if (p.kind === 'reply') return `<div class="say">${prose(p.text)}</div>`;
  if (p.kind === 'wait') return `<p class="wait">${esc(p.text)}</p>`;
  if (p.kind === 'artifact') return `<p class="published">Published ${esc(p.title)}</p>`;
  const rows = p.rows.map((r) => {
    if ('note' in r) return `<li class="note">${prose(r.note)}</li>`;
    if (!r.command && !r.result) return `<li class="step">${esc(r.step)}</li>`;
    return `<li class="step"><details><summary>${esc(r.step)}</summary>${r.command ? `<pre class="cmd">${esc(r.command)}</pre>` : ''}${r.result ? `<pre class="out${r.error ? ' err' : ''}">${esc(r.result)}</pre>` : ''}</details></li>`;
  });
  const not = p.rows.filter((r) => 'step' in r && r.refused).length;
  const ran = p.steps - not;
  const steps = (n: number) => `${n} step${n === 1 ? '' : 's'}`;
  const line = [ran && `Worked through ${steps(ran)}`, not && `${steps(not)} not run`].filter(Boolean).join(', ');
  return `<details class="fold"><summary>${line}</summary><ul class="work">${rows.join('')}</ul></details>`;
}

const turn = (t: Turn, i: number, name: string) =>
  `<section class="turn" id="ask-${i + 1}">${t.ask === null ? '' : `<div class="ask"><span class="who">${esc(t.by ?? name)}</span>${ask(t.ask)}</div>`}${t.parts.length ? `<div class="reply"><span class="who">Claude</span>${t.parts.map(part).join('')}</div>` : ''}</section>`;

function removedLine({ context = 0, secrets = 0, coffeehouse = 0 }: Partial<Removed>): string {
  const n = (k: number, one: string) => `${k} ${one}${k === 1 ? '' : 's'}`;
  return [context && `${n(context, 'piece')} of context Claude Code adds`, secrets && `${n(secrets, 'thing')} that looked like a key or password`, coffeehouse && `${n(coffeehouse, 'step')} that made the share, or codes`].filter(Boolean).join(', ');
}

const CSS = `
:root{--bg:#0b0b0c;--card:#111113;--card-2:#18181b;--ink:#efede8;--ink-2:#c9c7c1;--muted:#9a9993;--line:rgba(255,255,255,.08);--line-2:rgba(255,255,255,.14);--accent:#d9a872;--mono:ui-monospace,"SF Mono",Menlo,Consolas,monospace;--sans:Inter,-apple-system,"Segoe UI",Helvetica,Arial,sans-serif}
*{box-sizing:border-box}html{color-scheme:dark;scroll-padding-top:60px}body{margin:0;background:var(--bg);color:var(--ink-2);font:400 16px/1.62 var(--sans);overflow-wrap:anywhere}
a{color:var(--ink)}h1,h2,h3{color:var(--ink);font-weight:600}
.bar{position:sticky;top:0;z-index:2;padding:8px 16px;background:#3a2f12;color:#f3dfa0;font:600 13px/1.4 var(--sans)}
.app{display:grid;grid-template-columns:minmax(0,740px) 340px;grid-template-rows:auto 1fr;column-gap:72px;max-width:1216px;margin:0 auto;padding:36px 32px 96px}
.brand{font:700 15px/1 var(--mono);color:var(--ink)}h1{margin:32px 0 0;font-size:34px;line-height:1.15;letter-spacing:-.02em}h1::first-letter{text-transform:uppercase}
.meta{margin:12px 0 0;color:var(--muted);font-size:14.5px}
.log{margin-top:20px}.turn{padding-top:44px}.who{display:block;margin-bottom:6px;font-weight:600;font-size:14px;color:var(--muted)}
.ask{padding:16px 20px 18px;background:var(--card-2);border:1px solid var(--line-2)}.ask .who{color:var(--accent)}.ask p{margin:0;white-space:pre-wrap;color:var(--ink);font-size:17px;line-height:1.55}
.reply{padding:24px 20px 0}.say+.say{margin-top:26px;padding-top:26px;border-top:1px solid var(--line)}
.say>:first-child,.note>:first-child{margin-top:0}.say>:last-child,.note>:last-child{margin-bottom:0}.reply p{margin:12px 0;white-space:pre-line}.reply h3{margin:24px 0 8px;font-size:17px}.reply strong{color:var(--ink)}
.say ul,.say ol{margin:12px 0;padding-left:22px}.say li{margin:6px 0;white-space:pre-line}blockquote{margin:12px 0;color:var(--muted);white-space:pre-line}
.reply code{padding:1px 5px;background:var(--card-2);color:var(--ink);font:400 .87em/1.5 var(--mono)}pre{margin:16px 0;padding:14px 16px;overflow-x:auto;background:var(--card);border:1px solid var(--line);font:400 13px/1.6 var(--mono);overflow-wrap:normal}
.wide{overflow-x:auto;margin:16px 0}table{border-collapse:collapse;font-size:14.5px;overflow-wrap:normal}th,td{padding:9px 14px 9px 0;text-align:left;vertical-align:top;border-bottom:1px solid var(--line)}th{color:var(--ink)}
.fold{margin:18px 0}.fold summary{cursor:pointer;color:var(--muted);font-size:14.5px}.work{margin:8px 0 26px;padding:16px 20px;background:var(--card);list-style:none;font-size:14.5px;line-height:1.5}.step{padding:3px 0 3px 17px;color:var(--muted)}.note:not(:first-child){margin-top:18px}.note+.step{margin-top:8px}.step summary{cursor:pointer}.cmd,.out{margin:6px 0;padding:8px 10px;font:12.5px/1.45 ui-monospace,Menlo,monospace;white-space:pre-wrap;overflow-wrap:anywhere;background:rgba(127,127,127,.08);border-radius:6px}.cmd::before{content:"$ ";opacity:.5}.out{max-height:22em;overflow:auto}.err{border-left:3px solid #c0392b}
.side{grid-column:2;grid-row:1/3}.stick{position:sticky;top:60px;max-height:calc(100vh - 80px);overflow-y:auto}
.asks{margin-top:32px}.asks h2{margin:0 0 8px;font-size:14.5px}.asks a{display:block;padding:5px 0;overflow:hidden;white-space:nowrap;text-overflow:ellipsis;color:var(--muted);font-size:13.5px;text-decoration:none}
.log>@media (max-width:980px){.app{display:block;max-width:740px;padding:24px 18px 64px}.stick{position:static;max-height:none;margin-top:28px}.asks{display:none}.reply{padding-inline:0}h1{font-size:28px}}
`;

export function pageHtml(snapshot: Pick<Snapshot, 'entries' | 'removed'>, { name, title }: { name: string; title: string }): string {
  const when = snapshot.entries.find((e) => e.at)?.at;
  const date = when ? new Date(when).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : null;
  const removed = removedLine(snapshot.removed ?? {});
  const turns = story(snapshot.entries);
  const asks = asksWorthListing(turns);
  return `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'">
<title>Preview: ${esc(title)}</title><style>${CSS}</style></head>
<body>
<div class="bar">Preview, on this computer only. Nothing is shared yet: this is what anyone with the link would see.</div>
<div class="app">
<header><span class="brand">trail</span><h1>${esc(title)}</h1><p class="meta">${esc(name)}’s Claude Code session${date ? `, ${esc(date)}` : ''}</p></header>
<aside class="side"><div class="stick">${asks.length > 1 ? `<nav class="asks"><h2>What was asked</h2>${asks.map((a) => `<a href="#ask-${a.turn + 1}">${esc(a.label)}</a>`).join('')}</nav>` : ''}</div></aside>
<main class="log">${turns.map((t, i) => turn(t, i, name)).join('')}${removed ? `<p class="fine">Removed before sharing: ${esc(removed)}.</p>` : ''}</main>
</div></body></html>`;
}

const KEPT = 5;
/** Writes the page, readable by the person alone, and gives its file:// address. */
export function writePreviewPage(home: string, key: string, snapshot: Pick<Snapshot, 'entries' | 'removed'>, about: { name: string; title: string }): string {
  const dir = path.join(home, 'previews');
  const file = path.join(dir, `${key.slice(0, 16)}.html`);
  writePrivate(file, pageHtml(snapshot, about));
  const old = readdirSync(dir).map((f) => path.join(dir, f)).filter((f) => f !== file).map((f) => ({ f, at: statSync(f, { throwIfNoEntry: false })?.mtimeMs ?? 0 }));
  for (const { f } of old.sort((a, b) => b.at - a.at).slice(KEPT - 1)) rmSync(f, { force: true });
  return pathToFileURL(file).href;
}
