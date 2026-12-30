#!/usr/bin/env node
// Renders the approval page for one task (ADR-0057). One self-contained HTML file
// for Claude Artifacts, Codex Sites or a local browser. Everything taken from the
// specs is escaped; figures are declared as data, never as markup.
//
// Usage: node render-approval-page.ts --feature <f> --task <T-001> [--root <dir>] [--out <file>]
import fs from 'node:fs';
import path from 'node:path';
import { parseArgs } from 'node:util';
import { normalizeNewlines } from './v2-pure-lib.mjs';
import {
  approvalDataRelPath,
  computeRev,
  findProjectDir,
  findTaskSection,
  formatApprovalLine,
  readImage,
  resolveInFeature,
} from './approval-core.ts';

const SOURCES = ['実画面', '再現', 'イメージ'] as const;
type Source = (typeof SOURCES)[number];

interface FlowFigure {
  type: 'flow';
  title: string;
  steps: Array<{ text: string; changed: boolean }>;
}
interface Box { x: number; y: number; w: number; h: number; note: string }
interface Arrow { x1: number; y1: number; x2: number; y2: number; note: string }
interface ImageFigure {
  type: 'image';
  title: string;
  src: string;
  width: number;
  height: number;
  source: Source;
  boxes: Box[];
  arrows: Arrow[];
}
export interface PageData {
  title: string;
  summary: string;
  figures: Array<FlowFigure | ImageFigure>;
  noFigureReason: string;
  risks: string[];
  localOnly: boolean;
}

type Json = Record<string, unknown>;

function asObject(value: unknown, where: string): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw new Error(`${where} must be an object`);
  return value as Json;
}
function asText(value: unknown, where: string): string {
  if (typeof value !== 'string' || value.trim() === '') throw new Error(`${where} must be a non-empty string`);
  return value;
}
function asNumber(value: unknown, where: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) throw new Error(`${where} must be a number >= 0`);
  return value;
}
function asList(value: unknown, where: string): unknown[] {
  if (value === undefined) return [];
  if (!Array.isArray(value)) throw new Error(`${where} must be an array`);
  return value;
}

function parseFigure(value: unknown, index: number): FlowFigure | ImageFigure {
  const where = `figures[${index}]`;
  const figure = asObject(value, where);
  const title = asText(figure.title, `${where}.title`);
  if (figure.type === 'flow') {
    const steps = asList(figure.steps, `${where}.steps`).map((entry, i) => {
      const step = asObject(entry, `${where}.steps[${i}]`);
      return { text: asText(step.text, `${where}.steps[${i}].text`), changed: step.changed === true };
    });
    if (steps.length === 0) throw new Error(`${where}.steps must not be empty`);
    return { type: 'flow', title, steps };
  }
  if (figure.type !== 'image') throw new Error(`${where}.type must be "flow" or "image"`);
  const source = SOURCES.find((name) => name === figure.source);
  if (!source) throw new Error(`${where}.source must be one of ${SOURCES.join(' / ')}`);
  const width = asNumber(figure.width, `${where}.width`);
  const height = asNumber(figure.height, `${where}.height`);
  if (width === 0 || height === 0) throw new Error(`${where} needs the image's pixel width and height`);
  const inside = (x: number, y: number, label: string): void => {
    if (x > width || y > height) throw new Error(`${label} is outside the image`);
  };
  const boxes = asList(figure.boxes, `${where}.boxes`).map((entry, i): Box => {
    const at = `${where}.boxes[${i}]`;
    const box = asObject(entry, at);
    const result = {
      x: asNumber(box.x, `${at}.x`),
      y: asNumber(box.y, `${at}.y`),
      w: asNumber(box.w, `${at}.w`),
      h: asNumber(box.h, `${at}.h`),
      note: asText(box.note, `${at}.note`),
    };
    inside(result.x + result.w, result.y + result.h, at);
    return result;
  });
  const arrows = asList(figure.arrows, `${where}.arrows`).map((entry, i): Arrow => {
    const at = `${where}.arrows[${i}]`;
    const arrow = asObject(entry, at);
    const result = {
      x1: asNumber(arrow.x1, `${at}.x1`),
      y1: asNumber(arrow.y1, `${at}.y1`),
      x2: asNumber(arrow.x2, `${at}.x2`),
      y2: asNumber(arrow.y2, `${at}.y2`),
      note: asText(arrow.note, `${at}.note`),
    };
    inside(result.x1, result.y1, at);
    inside(result.x2, result.y2, at);
    return result;
  });
  return { type: 'image', title, src: asText(figure.src, `${where}.src`), width, height, source, boxes, arrows };
}

export function parsePageData(text: string): PageData {
  const data = asObject(JSON.parse(text), 'approval data');
  const figures = asList(data.figures, 'figures').map(parseFigure);
  const noFigureReason = typeof data.noFigureReason === 'string' ? data.noFigureReason.trim() : '';
  if (figures.length === 0 && noFigureReason === '') {
    throw new Error('Add at least one figure, or say why in "noFigureReason"');
  }
  return {
    title: asText(data.title, 'title'),
    summary: asText(data.summary, 'summary'),
    figures,
    noFigureReason,
    risks: asList(data.risks, 'risks').map((risk, i) => asText(risk, `risks[${i}]`)),
    localOnly: data.publish === 'local-only',
  };
}

const esc = (text: string): string =>
  text.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c] ?? c);

const MIME: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };

function renderFlow(figure: FlowFigure): string {
  const steps = figure.steps
    .map((s) => `<li class="${s.changed ? 'step changed' : 'step'}">${esc(s.text)}${s.changed ? '<span class="tag">変更</span>' : ''}</li>`)
    .join('');
  return `<section><h2>${esc(figure.title)}</h2><ol class="flow">${steps}</ol></section>`;
}

function renderImage(figure: ImageFigure, index: number, dataUri: string): string {
  // Marks are drawn in image pixels inside one viewBox, so they cannot drift when the page is resized.
  const unit = Math.max(figure.width, figure.height) / 100;
  const badge = (x: number, y: number, n: number): string => {
    const cx = Math.min(Math.max(x, unit * 3), figure.width - unit * 3);
    const cy = Math.min(Math.max(y, unit * 3), figure.height - unit * 3);
    return `<circle class="dot" cx="${cx}" cy="${cy}" r="${unit * 3}"/><text class="dt" x="${cx}" y="${cy}" font-size="${unit * 3.6}">${n}</text>`;
  };
  const head = `head-${index}`;
  const boxes = figure.boxes
    .map((b, i) => `<rect class="hl" x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" stroke-width="${unit * 0.8}"/>${badge(b.x, b.y, i + 1)}`)
    .join('');
  const arrows = figure.arrows
    .map((a, i) => `<line class="ar" x1="${a.x1}" y1="${a.y1}" x2="${a.x2}" y2="${a.y2}" stroke-width="${unit * 0.8}" marker-end="url(#${head})"/>${badge(a.x1, a.y1, figure.boxes.length + i + 1)}`)
    .join('');
  const notes = [...figure.boxes, ...figure.arrows].map((mark) => `<li>${esc(mark.note)}</li>`).join('');
  return `<section><h2>${esc(figure.title)} <span class="meta">（${figure.source}）</span></h2>
<svg viewBox="0 0 ${figure.width} ${figure.height}" role="img" aria-label="${esc(figure.title)}">
<defs><marker id="${head}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto"><path class="mr" d="M0 0L10 5L0 10z"/></marker></defs>
<image href="${dataUri}" width="${figure.width}" height="${figure.height}"/>${boxes}${arrows}</svg>
<ol class="notes">${notes}</ol></section>`;
}

function subsection(lines: string[], name: string): string[] {
  const start = lines.findIndex((line) => line.trim() === `### ${name}`);
  if (start === -1) return [];
  const rest = lines.slice(start + 1);
  const end = rest.findIndex((line) => line.startsWith('### '));
  return (end === -1 ? rest : rest.slice(0, end))
    .map((line) => line.replace(/^\s*[-*]\s*(\[[ xX]\]\s*)?/, '').trim())
    .filter((line) => line !== '');
}

const STYLE = `:root{--bg:#f4f6f8;--card:#fff;--ink:#17222c;--mut:#5b6875;--line:#b9c4ce;--red:#c8102e;--redbg:#fdecee;--act:#155e75;--actink:#fff;color-scheme:light}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--bg:#11171d;--card:#1a232b;--ink:#e6edf3;--mut:#9fadba;--line:#4a5966;--red:#ff6b7d;--redbg:#3a1c22;--act:#67c5dc;--actink:#08222a;color-scheme:dark}}
:root[data-theme="dark"]{--bg:#11171d;--card:#1a232b;--ink:#e6edf3;--mut:#9fadba;--line:#4a5966;--red:#ff6b7d;--redbg:#3a1c22;--act:#67c5dc;--actink:#08222a;color-scheme:dark}
*{box-sizing:border-box}body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.7 system-ui,"Hiragino Sans","Noto Sans JP",sans-serif}
main{max-width:640px;margin:0 auto;padding:16px;display:flex;flex-direction:column;gap:14px}
section,header{background:var(--card);border-radius:12px;padding:14px;min-width:0;overflow-wrap:anywhere}
h1{font-size:21px;margin:0;line-height:1.4}h2{font-size:16px;margin:0 0 8px}p{margin:0}ul,ol{margin:0;padding-left:1.4em}
.meta{color:var(--mut);font-size:13px;font-weight:400}svg{width:100%;height:auto;display:block}
.flow{list-style:none;padding:0;counter-reset:s}.step{counter-increment:s;border:1.5px solid var(--line);border-radius:10px;padding:8px 10px}
.step::before{content:counter(s) ". ";font-weight:700}.step+.step{margin-top:24px;position:relative}.step+.step::before{content:counter(s) ". "}
.step+.step::after{content:"↓";position:absolute;top:-25px;left:50%;color:var(--mut)}
.changed{border:2px solid var(--red);background:var(--redbg)}.tag{color:var(--red);font-weight:700;font-size:12px;margin-left:8px}
.hl{fill:none;stroke:var(--red)}.ar{stroke:var(--red)}.mr,.dot{fill:var(--red)}.dt{fill:#fff;font-weight:700;text-anchor:middle;dominant-baseline:central}
.notes{margin-top:8px}.warn{border:2px solid var(--red)}
pre{white-space:pre-wrap;overflow-wrap:anywhere;font:12.5px/1.6 ui-monospace,Menlo,monospace;margin:8px 0 0}summary{cursor:pointer;font-weight:700}
button{font:inherit;font-weight:700;border-radius:10px;padding:12px;border:1.5px solid var(--act);background:var(--card);color:var(--ink);cursor:pointer}
button.go{background:var(--act);color:var(--actink)}button:disabled{opacity:.45;cursor:default}
button:focus-visible,textarea:focus-visible,summary:focus-visible{outline:3px solid var(--act);outline-offset:2px}
.btns{display:grid;grid-template-columns:2fr 1fr;gap:10px;margin-bottom:10px}
textarea{width:100%;font:inherit;background:var(--bg);color:var(--ink);border:1.5px solid var(--line);border-radius:8px;padding:8px;margin:6px 0}
#out{margin-top:10px;background:var(--bg);border-radius:8px;padding:10px}#line{font:13px ui-monospace,Menlo,monospace;user-select:all;margin-bottom:8px}`;

// Fixed script. The only page-specific values come from data attributes holding the validated approval line.
const SCRIPT = `const $ = (id) => document.getElementById(id);
const line = $("form").dataset.line;
const key = "sdd-sent:" + line;
let comments = null;
if (window.claude?.use) window.claude.use("comments").then((c) => { comments = c; }).catch(() => {});
const show = (text, message) => { $("line").textContent = text; $("out").hidden = false; $("status").textContent = message; };
const lock = (text) => { $("ok").disabled = true; $("ng").disabled = true; show(text, "送りました。始まらない場合は、下の1行を会話に貼ってください。"); };
let busy = false;
async function send(button, text) {
  if (busy) return;
  if (!comments) { show(text, "下の1行をコピーして、会話に貼って送ってください。"); return; }
  busy = true; $("status").textContent = "送っています…";
  try {
    await comments.sendToClaude({ anchor: await comments.anchorFor(button), text });
    try { localStorage.setItem(key, text); } catch {}
    lock(text);
  } catch { show(text, "送れませんでした。下の1行をコピーして、会話に貼ってください。"); }
  finally { busy = false; }
}
$("ok").addEventListener("click", () => send($("ok"), line));
$("ng").addEventListener("click", () => {
  const why = $("why").value.trim().replace(/\\s+/g, " ");
  send($("ng"), line.replace("SDD承認", "SDD差し戻し") + (why ? " 理由: " + why : ""));
});
$("copy").addEventListener("click", async () => {
  try { await navigator.clipboard.writeText($("line").textContent); $("copy").textContent = "コピーしました"; }
  catch { getSelection().selectAllChildren($("line")); $("copy").textContent = "選択しました。長押しでコピー"; }
});
try { const sent = localStorage.getItem(key); if (sent) lock(sent); } catch {}`;

export function renderApprovalPage(root: string, feature: string, taskId: string): { html: string; localOnly: boolean } {
  const read = (name: string): string | null => {
    const file = resolveInFeature(root, feature, name);
    return fs.existsSync(file) ? normalizeNewlines(fs.readFileSync(file, 'utf8')) : null;
  };
  const tasks = read('tasks.md');
  const section = tasks === null ? null : findTaskSection(tasks, taskId);
  if (!section) throw new Error(`Task not found: ${feature}/${taskId}`);
  const dataText = read(approvalDataRelPath(taskId));
  if (dataText === null) throw new Error(`Missing specs/${feature}/${approvalDataRelPath(taskId)}`);
  const data = parsePageData(dataText);
  const draft = section.lines.some((line) => line.trimEnd() === 'Approval: Draft');
  const line = formatApprovalLine({ feature, taskId, rev: computeRev(root, feature, taskId) });

  const figures = data.figures
    .map((figure, index) => {
      if (figure.type === 'flow') return renderFlow(figure);
      const mime = MIME[path.extname(figure.src).toLowerCase()];
      return renderImage(figure, index, `data:${mime};base64,${readImage(root, feature, figure.src).toString('base64')}`);
    })
    .join('\n');
  const list = (title: string, items: string[], cls = ''): string =>
    items.length === 0 ? '' : `<section class="${cls}"><h2>${title}</h2><ul>${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul></section>`;
  const details = [['タスク', section.lines.join('\n')], ...['requirements.md', 'design.md', 'acceptance-tests.md'].map((n) => [n, read(n)])]
    .filter((entry): entry is [string, string] => typeof entry[1] === 'string')
    .map(([name, text]) => `<details><summary>${esc(name)}</summary><pre>${esc(text)}</pre></details>`)
    .join('');
  const decision = draft
    ? `<section id="form" data-line="${esc(line)}"><h2>あなたの判断</h2>
<div class="btns"><button class="go" id="ok" type="button">承認して実装開始</button><button id="ng" type="button">差し戻す</button></div>
<label for="why" class="meta">差し戻しの理由（任意）</label><textarea id="why" rows="2"></textarea>
<p id="status" role="status" class="meta">承認すると、このタスクの実装が始まります。</p>
<div id="out" hidden><p id="line"></p><button id="copy" type="button">この1行をコピー</button></div></section>`
    : '<section><h2>このタスクは承認済みです</h2></section>';

  const html = `<!DOCTYPE html>
<html lang="ja"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(`承認: ${feature}/${taskId}`)}</title><style>${STYLE}</style></head><body><main>
<header><p class="meta">${esc(`${feature} / ${taskId}`)}</p><h1>${esc(data.title)}</h1><p>${esc(data.summary)}</p></header>
${figures}
${data.noFigureReason ? `<section><h2>図がない理由</h2><p>${esc(data.noFigureReason)}</p></section>` : ''}
${list('作業範囲', subsection(section.lines, 'Scope'))}
${list('完了条件', subsection(section.lines, 'Done When'))}
${list('承認前に知っておくこと', data.risks, 'warn')}
<section><h2>仕様の全文</h2>${details}</section>
${decision}
</main>${draft ? `<script>${SCRIPT}</script>` : ''}</body></html>
`;
  return { html, localOnly: data.localOnly };
}

if (import.meta.main ?? process.argv[1]?.endsWith('render-approval-page.ts')) {
  const { values } = parseArgs({
    options: { feature: { type: 'string' }, task: { type: 'string' }, root: { type: 'string' }, out: { type: 'string' } },
  });
  try {
    if (!values.feature || !values.task) throw new Error('--feature and --task are required');
    const root = values.root ?? findProjectDir(process.cwd());
    const page = renderApprovalPage(root, values.feature, values.task);
    const out = values.out ?? path.join(root, '.sdd', 'approval', `${values.feature}-${values.task}.html`);
    fs.mkdirSync(path.dirname(out), { recursive: true });
    fs.writeFileSync(out, page.html);
    const localOnly = page.localOnly || process.env.SDD_APPROVAL_SURFACE === 'local';
    process.stdout.write(`${out}\n${localOnly ? 'PUBLISH: local-only（外部に公開しない）' : 'PUBLISH: private（本人のみ閲覧）'}\n`);
  } catch (error) {
    process.stderr.write(`render-approval-page: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exit(1);
  }
}
