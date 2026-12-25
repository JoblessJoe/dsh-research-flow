#!/usr/bin/env node
// dsh-research-flow CLI, the helper of the deep-research skill:
//   install [--searxng URL] | doctor | engines | search <q> [--engines a,b] | fetch <url> | find <keywords> | init <slug> | check <slug> <plan|evidence|challenge|report> [--live]
import { mkdirSync, existsSync, readFileSync, writeFileSync, copyFileSync, renameSync, readdirSync, statSync, realpathSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { homedir } from 'node:os';
import { fileURLToPath } from 'node:url';

const URL_RE = /https?:\/\/[^\s)>\]"']+/g;
const cleanUrl = (u) => u.replace(/[.,;]+$/, '');

export function checkPlan(text) {
  const qs = text.split('\n').filter((l) => /^Q\d+\s*\|/.test(l) && !l.includes('<question>'));
  return qs.length ? [] : ['plan.md has no sub-question lines like "Q1 | question | engines | open"'];
}

export function parseEvidence(text) {
  return text.split('\n').filter((l) => /^E\d+\s*\|/.test(l)).map((l) => {
    const [id, q, tier, url, ...rest] = l.split('|').map((s) => s.trim());
    return { id, q, tier, url: cleanUrl(url || ''), rest: rest.join('|').trim() };
  });
}

export function checkEvidence(text) {
  const ev = parseEvidence(text);
  if (!ev.length) return ['evidence.md has no evidence lines'];
  const errs = [];
  for (const e of ev) {
    if (!/^https?:\/\//.test(e.url)) errs.push(`${e.id}: missing URL`);
    if (!['primary', 'secondary', 'opinion'].includes(e.tier)) errs.push(`${e.id}: tier must be primary|secondary|opinion`);
    if (!/"[^"]{5,}"/.test(e.rest)) errs.push(`${e.id}: missing verbatim "quote"`);
  }
  return errs;
}

export function checkChallenge(text, evidenceText, strength = 'standard') {
  const cs = text.split('\n').filter((l) => /^C\d+\s*\|/.test(l));
  if (!cs.length) return ['challenge.md has no lines like "C1 | claim | counter-argument | E-ids | holds|weakened|refuted"'];
  const ev = parseEvidence(evidenceText);
  const con = new Set(ev.filter((e) => /-con$/i.test(e.q)).map((e) => e.id));
  const need = /deep/i.test(strength) ? 2 : 1;
  const errs = [];
  for (const l of cs) {
    const f = l.split('|').map((x) => x.trim());
    if (!/^(outcome:\s*)?(holds|weakened|refuted)\b/i.test(f[4] || '')) errs.push(`${f[0]}: 5th field must start with holds|weakened|refuted (got "${(f[4] || '').slice(0, 30)}"); line needs exactly 4 "|" separators, so no "|" inside the text`);
    if (!f[2] || f[2].startsWith('<')) errs.push(`${f[0]}: counter-argument is empty`);
    const ids = f[3].match(/E\d+/g) || [];
    const nCon = ids.filter((i) => con.has(i)).length;
    if (nCon < need) errs.push(`${f[0]}: cite at least ${need} opposing evidence line(s) (Q id ending -con) in the E-ids field, found ${nCon}`);
    if (/^(outcome:\s*)?(holds|weakened)/i.test(f[4] || '') && ids.length === nCon) errs.push(`${f[0]}: a claim that holds or is weakened needs the evidence that answers the counter-argument too (a non -con E-id)`);
    const n = (f[0].match(/\d+/) || [''])[0];
    const dl = text.split('\n').find((x) => new RegExp(`^D${n}\\s*\\|`).test(x));
    if (!dl) errs.push(`${f[0]}: add a line "D${n} | query one ; query two ; query three" listing the dissent searches you ran for this claim`);
    else {
      const body = dl.slice(dl.indexOf('|') + 1);
      const qs = new Set(body.split(';').map((x) => x.trim().toLowerCase()).filter(Boolean));
      if (qs.size < 3 && !/no credible dissent/i.test(body)) errs.push(`D${n}: list at least 3 different dissent queries separated by ";" (found ${qs.size})`);
    }
  }
  const hosts = new Set(ev.filter((e) => con.has(e.id)).map((e) => { try { return new URL(e.url).hostname; } catch { return e.url; } }));
  if (hosts.size < Math.min(cs.length, 3)) errs.push(`opposing evidence comes from only ${hosts.size} site(s); use at least ${Math.min(cs.length, 3)} different ones`);
  return errs;
}

export function checkReport(report, evidenceText) {
  const errs = [];
  const evUrls = new Set(parseEvidence(evidenceText).map((e) => e.url));
  const m = report.match(/^#*\s*\**Sources:?\**\s*$/im);
  if (!m) return ['report.md has no "Sources:" section'];
  const body = report.slice(0, m.index);
  const srcText = report.slice(m.index + m[0].length);
  if (!/confidence/i.test(report)) errs.push('missing Confidence');
  if (!/gaps/i.test(report)) errs.push('missing Gaps / unverified');
  if (!/counter-argument/i.test(report)) errs.push('missing Strongest counter-argument');
  if (!/case against/i.test(report)) errs.push('missing "Case against" section (one line per challenged claim: counter, outcome, E-ids)');
  const sources = new Map();
  for (const l of srcText.split('\n')) {
    const n = l.match(/^\s*[-*]?\s*\[(\d+)\]/);
    const u = l.match(URL_RE);
    if (n && u) sources.set(n[1], cleanUrl(u[0]));
  }
  if (!sources.size) errs.push('Sources section has no "[n] url" lines');
  for (const m of body.matchAll(/\[(\d+[^\d\]\s][^\]]*)\]/g)) errs.push(`bad citation "[${m[1]}]": use one number per bracket, like [3][4]`);
  const cited = new Set([...body.matchAll(/\[(\d+)\]/g)].map((x) => x[1]));
  for (const n of cited) if (!sources.has(n)) errs.push(`[${n}] cited but not in Sources`);
  for (const [n, u] of sources) {
    if (!evUrls.has(u)) errs.push(`[${n}] ${u} is not in evidence.md`);
    if (!cited.has(n)) errs.push(`[${n}] listed in Sources but never cited`);
  }
  return errs;
}

/** Refuse loopback / private-network targets (a prompt-injected page must not steer the agent into the user's LAN). Hostname check only: no DNS lookup. */
export function isPrivateHost(urlStr) {
  let h;
  try { h = new URL(urlStr).hostname.toLowerCase(); } catch { return true; }
  h = h.replace(/^\[|\]$/g, '');
  return h === 'localhost' || h.endsWith('.local') || h.endsWith('.internal') || h === '::1' || /^f[cd][0-9a-f]{2}:/.test(h) || /^fe80:/.test(h)
    || /^(127\.|10\.|0\.|192\.168\.|169\.254\.|172\.(1[6-9]|2\d|3[01])\.)/.test(h);
}

async function live(report) {
  const errs = [];
  for (const u of new Set(report.match(URL_RE) || [])) {
    if (isPrivateHost(u)) { errs.push(`${u} -> private address, not checked`); continue; }
    try {
      const r = await fetch(cleanUrl(u), { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15000) });
      r.body?.cancel().catch(() => {});
      if (r.status >= 400 && r.status !== 403 && r.status !== 429) errs.push(`${u} -> HTTP ${r.status}`);
    } catch (e) { errs.push(`${u} -> ${e.message}`); }
  }
  return errs;
}

const PLAN = `# Plan
Question:
Real goal:
Angles (>=2 beyond the literal request):
Type: selection | improvement | general
Strength: quick | standard | deep
Success criteria:
Current state (improvement only, file:line):

## Sub-questions
Q1 | <question> | <engines> | open
`;
const CHAL = `# Challenge\n# C<n> | <claim> | <strongest counter-argument> | <E ids> | holds|weakened|refuted\n`;
const EVID = `# Evidence
# E<n> | <Qid> | primary|secondary|opinion | <url> | "<verbatim quote>" | <claim>
`;

/** `research/` of this project: this folder or the nearest parent that has one (agents often cd into a subfolder). */
export function researchRoot(from = process.cwd()) {
  for (let d = from; ; d = dirname(d)) {
    if (existsSync(join(d, 'research'))) return join(d, 'research');
    if (dirname(d) === d) return 'research';
  }
}

const STOP = new Set('the a an of for to in on and or is are what how best with by from about this that'.split(' '));
const words = (t) => (t.toLowerCase().match(/[a-z0-9äöüß][a-z0-9äöüß-]{2,}/g) || []).filter((w) => !STOP.has(w));

/** Earlier runs under `root` ranked by keyword overlap with `query`. */
export function findPrior(root, query, now = Date.now()) {
  if (!existsSync(root)) return [];
  const q = new Set(words(query));
  const out = [];
  for (const slug of readdirSync(root)) {
    const dir = join(root, slug);
    const plan = existsSync(join(dir, 'plan.md')) ? readFileSync(join(dir, 'plan.md'), 'utf8') : '';
    const report = existsSync(join(dir, 'report.md')) ? readFileSync(join(dir, 'report.md'), 'utf8') : '';
    if (!plan && !report) continue;
    const have = new Set(words(`${slug} ${plan} ${report}`));
    const hits = [...q].filter((w) => have.has(w));
    if (!hits.length) continue;
    const file = existsSync(join(dir, 'report.md')) ? 'report.md' : 'plan.md';
    out.push({ slug, hits: hits.length, ageDays: Math.floor((now - statSync(join(dir, file)).mtimeMs) / 86400000),
      done: !!report, question: (plan.match(/^Question:\s*(.+)$/m) || [])[1] || '' });
  }
  return out.sort((a, b) => b.hits - a.hits).slice(0, 5);
}

const CONF = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'deep-research', 'config.json');
const readConf = () => { try { return JSON.parse(readFileSync(CONF, 'utf8')); } catch { return {}; } };
const searxUrl = () => (process.env.SEARXNG_URL || readConf().searxngUrl || '').replace(/\/+$/, '');

/** One-line-per-result view of a SearXNG JSON answer. */
export function formatResults(data, max = 8) {
  const seen = new Set();
  const out = [];
  for (const r of data.results || []) {
    if (!r.url || seen.has(r.url)) continue;
    seen.add(r.url);
    out.push(`${r.title || '(no title)'} | ${r.url} | ${String(r.content || '').replace(/\s+/g, ' ').slice(0, 180)}`);
    if (out.length >= max) break;
  }
  return out;
}

/** Plain text of an HTML page, tags and scripts removed. */
export function htmlToText(html) {
  return html.replace(/<(script|style|noscript|svg)[\s\S]*?<\/\1>/gi, ' ').replace(/<br\s*\/?>|<\/(p|div|li|h\d|tr)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ').replace(/\n\s*\n+/g, '\n').trim();
}

async function search(args) {
  const url = searxUrl();
  if (!url) { console.log('no SearXNG address. `search`/`doctor`/`engines` only work with SearXNG: set SEARXNG_URL, or run dsh-research-flow install --searxng http://host:port. With any other search backend, use the web_search tool of the host instead'); return 1; }
  const eng = args.indexOf('--engines');
  const engines = eng >= 0 ? args.splice(eng, 2)[1] : '';
  const q = args.join(' ').trim();
  if (!q) { console.log('usage: dsh-research-flow search <query> [--engines arxiv,pubmed]'); return 2; }
  const lang = process.env.SEARXNG_LANG || readConf().language || 'en'; // bing etc. otherwise localise to the server's country
  const u = `${url}/search?format=json&language=${encodeURIComponent(lang)}&q=${encodeURIComponent(q)}${engines ? `&engines=${encodeURIComponent(engines)}` : ''}`;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(u, { signal: AbortSignal.timeout(30000) });
      if (!r.ok) throw new Error(`HTTP ${r.status}`);
      const lines = formatResults(await r.json());
      console.log(lines.length ? lines.join('\n') : 'no results (try other words or other --engines)');
      return 0;
    } catch (e) { if (attempt) { console.log(`search failed: ${e.message}`); return 1; } }
  }
}

const ENGINES = 'arxiv pubmed openalex crossref hackernews github stackoverflow wikipedia bing brave duckduckgo startpage yandex mojeek'.split(' ');

/** Which engines answered: [{ engine, n }] -> { working, broken } */
export const summarize = (rows) => ({ working: rows.filter((r) => r.n > 0).map((r) => r.engine), broken: rows.filter((r) => !(r.n > 0)).map((r) => r.engine) });

/** Test each engine on the user's SearXNG and remember which ones work. */
async function doctor() {
  const url = searxUrl();
  if (!url) { console.log('no SearXNG address. `search`/`doctor`/`engines` only work with SearXNG: set SEARXNG_URL, or run dsh-research-flow install --searxng http://host:port. With any other search backend, use the web_search tool of the host instead'); return 1; }
  const rows = [];
  for (const engine of ENGINES) {
    let n = 0;
    try {
      const r = await fetch(`${url}/search?format=json&engines=${engine}&q=${encodeURIComponent('open source database')}`, { signal: AbortSignal.timeout(20000) });
      if (r.ok) n = ((await r.json()).results || []).length;
    } catch { /* counts as broken */ }
    rows.push({ engine, n });
    console.log(`${n > 0 ? 'ok    ' : 'BROKEN'} ${engine}${n > 0 ? ` (${n} results)` : ''}`);
  }
  const res = summarize(rows);
  mkdirSync(dirname(CONF), { recursive: true });
  writeFileSync(CONF, JSON.stringify({ ...readConf(), workingEngines: res.working, checkedAt: new Date().toISOString() }, null, 2));
  console.log(`\nworking engines saved: ${res.working.join(', ') || 'none'}`);
  return res.working.length ? 0 : 1;
}

async function engines() {
  const c = readConf();
  console.log(c.workingEngines ? `${c.workingEngines.join(', ')} (checked ${c.checkedAt})` : 'unknown: run `doctor` once');
  return 0;
}

async function fetchPage(args) {
  const url = args.find((a) => /^https?:\/\//.test(a));
  const mi = args.indexOf('--max');
  const max = mi >= 0 ? Number(args[mi + 1]) || 6000 : 6000;
  if (!url) { console.log('usage: dsh-research-flow fetch <url> [--max 6000] [--out file]'); return 2; }
  if (isPrivateHost(url)) { console.log('refused: private or local address'); return 1; }
  try {
    const r = await fetch(url, { redirect: 'follow', signal: AbortSignal.timeout(25000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; dsh-research-flow)' } });
    if (r.status >= 400) { console.log(`HTTP ${r.status}`); return 1; }
    const type = r.headers.get('content-type') || '';
    if (type && !/text|html|json|xml/i.test(type)) { console.log(`not a text page (${type.split(';')[0]}); for arXiv use the /abs/ page instead of the PDF`); return 1; }
    const body = await r.text();
    const text = /html/i.test(type) ? htmlToText(body) : body;
    if (/just a moment|enable javascript and cookies/i.test(text.slice(0, 400))) { console.log('blocked by a bot check; try another source'); return 1; }
    const oi = args.indexOf('--out');
    if (oi >= 0 && args[oi + 1]) { writeFileSync(args[oi + 1], text); console.log(`saved ${text.length} chars to ${args[oi + 1]}; read it with grep/sed or the read tool`); }
    else console.log(text.slice(0, max) + (text.length > max ? `\n... (cut, ${text.length} chars; use --max ${text.length} for all, or --out <file> to save it)` : ''));
    if (text.trim().length < 400) console.log(`WARNING: only ${text.trim().length} chars of text. The page probably needs JavaScript or is empty; do not cite it, use another source.`);
    return 0;
  } catch (e) { console.log(`fetch failed: ${e.message}`); return 1; }
}

function install(args = []) {
  const si = args.indexOf('--searxng');
  if (si >= 0 && args[si + 1]) {
    mkdirSync(dirname(CONF), { recursive: true });
    writeFileSync(CONF, JSON.stringify({ ...readConf(), searxngUrl: args[si + 1] }, null, 2));
    console.log(`saved SearXNG address to ${CONF}`);
  }
  const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'skill', 'SKILL.md');
  const dir = join(process.env.DSH_SKILLS_DIR || join(homedir(), '.dsh', 'skills'), 'deep-research');
  const dest = join(dir, 'SKILL.md');
  mkdirSync(dir, { recursive: true });
  if (existsSync(dest) && readFileSync(dest, 'utf8') === readFileSync(src, 'utf8')) { console.log(`already up to date: ${dest}`); return 0; }
  if (existsSync(dest)) { renameSync(dest, `${dest}.bak-${Date.now()}`); console.log('backed up the existing skill'); }
  copyFileSync(src, dest);
  console.log(`installed ${dest}`);
  return 0;
}

async function main([cmd, slug, phase, ...flags]) {
  if (cmd === 'install') return install([slug, phase, ...flags].filter(Boolean));
  if (cmd === 'doctor') return doctor();
  if (cmd === 'engines') return engines();
  if (cmd === 'search') return search([slug, phase, ...flags].filter(Boolean));
  if (cmd === 'fetch') return fetchPage([slug, phase, ...flags].filter(Boolean));
  if (cmd === 'find') {
    const hits = findPrior(researchRoot(), [slug, phase, ...flags].filter(Boolean).join(' '));
    console.log(hits.length ? hits.map((h) => `${h.slug} | ${h.done ? 'report' : 'unfinished'} | ${h.ageDays}d old | ${h.hits} matching words | ${h.question}`).join('\n') : 'none');
    return 0;
  }
  if (!cmd || !slug) { console.log('usage: dsh-research-flow install [--searxng URL] | doctor | engines | search <query> [--engines a,b] | fetch <url> | find <keywords> | init <slug> | dr check <slug> <plan|evidence|challenge|report> [--live]'); return 2; }
  const dir = cmd === 'init' ? join('research', slug) : join(researchRoot(), slug);
  if (cmd === 'init') {
    mkdirSync(dir, { recursive: true });
    for (const [f, t] of [['plan.md', PLAN], ['evidence.md', EVID], ['challenge.md', CHAL]]) if (!existsSync(join(dir, f))) writeFileSync(join(dir, f), t);
    console.log(`created ${dir}/ (plan.md, evidence.md, challenge.md)`);
    return 0;
  }
  if (cmd !== 'check') { console.log('unknown command'); return 2; }
  const rd = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const need = { plan: ['plan.md'], evidence: ['evidence.md'], report: ['report.md', 'evidence.md'], challenge: ['challenge.md', 'evidence.md', 'plan.md'] }[phase];
  if (!need) { console.log('phase must be plan|evidence|challenge|report'); return 2; }
  const missing = need.filter((f) => rd(f) === null);
  if (missing.length) { console.log(`FAIL missing: ${missing.join(', ')}`); return 1; }
  let errs = phase === 'plan' ? checkPlan(rd('plan.md')) : phase === 'evidence' ? checkEvidence(rd('evidence.md')) : phase === 'challenge' ? checkChallenge(rd('challenge.md'), rd('evidence.md'), (rd('plan.md')?.match(/^Strength:\s*(quick|standard|deep)/im) || [])[1]) : checkReport(rd('report.md'), rd('evidence.md'));
  if (phase === 'report' && flags.includes('--live')) errs = errs.concat(await live(rd('report.md')));
  console.log(errs.length ? `FAIL\n- ${errs.join('\n- ')}` : `OK ${phase}`);
  return errs.length ? 1 : 0;
}

// realpath: npx/.bin runs this through a symlink
if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) process.exitCode = await main(process.argv.slice(2));
