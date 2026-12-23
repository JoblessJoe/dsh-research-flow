#!/usr/bin/env node
// dr — tiny helper for the deep-research skill: `dr init <slug>` and `dr check <slug> <plan|evidence|challenge|report> [--live]`
import { mkdirSync, existsSync, readFileSync, writeFileSync, copyFileSync, renameSync } from 'node:fs';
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

export function checkChallenge(text, evidenceText) {
  const cs = text.split('\n').filter((l) => /^C\d+\s*\|/.test(l));
  if (!cs.length) return ['challenge.md has no lines like "C1 | claim | counter-argument | E-ids | holds|weakened|refuted"'];
  const errs = [];
  for (const l of cs) {
    const f = l.split('|').map((x) => x.trim());
    if (!['holds', 'weakened', 'refuted'].includes((f[4] || '').toLowerCase())) errs.push(`${f[0]}: outcome must be holds|weakened|refuted`);
    if (!f[2] || f[2].startsWith('<')) errs.push(`${f[0]}: counter-argument is empty`);
  }
  if (!parseEvidence(evidenceText).some((e) => /-con$/i.test(e.q))) errs.push('evidence.md has no opposing evidence (Q id ending -con)');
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
  const sources = new Map();
  for (const l of srcText.split('\n')) {
    const n = l.match(/^\s*[-*]?\s*\[(\d+)\]/);
    const u = l.match(URL_RE);
    if (n && u) sources.set(n[1], cleanUrl(u[0]));
  }
  if (!sources.size) errs.push('Sources section has no "[n] url" lines');
  const cited = new Set([...body.matchAll(/\[(\d+)\]/g)].map((x) => x[1]));
  for (const n of cited) if (!sources.has(n)) errs.push(`[${n}] cited but not in Sources`);
  for (const [n, u] of sources) {
    if (!evUrls.has(u)) errs.push(`[${n}] ${u} is not in evidence.md`);
    if (!cited.has(n)) errs.push(`[${n}] listed in Sources but never cited`);
  }
  return errs;
}

async function live(report) {
  const errs = [];
  for (const u of new Set(report.match(URL_RE) || [])) {
    try {
      const r = await fetch(cleanUrl(u), { method: 'GET', redirect: 'follow', signal: AbortSignal.timeout(15000) });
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

function install() {
  const src = join(dirname(fileURLToPath(import.meta.url)), '..', 'skill', 'SKILL.md');
  const dir = join(process.env.DSH_SKILLS_DIR || join(homedir(), '.dsh', 'skills'), 'deep-research');
  const dest = join(dir, 'SKILL.md');
  mkdirSync(dir, { recursive: true });
  if (existsSync(dest)) { renameSync(dest, `${dest}.bak-${Date.now()}`); console.log('backed up the existing skill'); }
  copyFileSync(src, dest);
  console.log(`installed ${dest}`);
  return 0;
}

async function main([cmd, slug, phase, ...flags]) {
  if (cmd === 'install') return install();
  if (!cmd || !slug) { console.log('usage: dsh-deep-research install | init <slug> | dr check <slug> <plan|evidence|challenge|report> [--live]'); return 2; }
  const dir = join('research', slug);
  if (cmd === 'init') {
    mkdirSync(dir, { recursive: true });
    for (const [f, t] of [['plan.md', PLAN], ['evidence.md', EVID], ['challenge.md', CHAL]]) if (!existsSync(join(dir, f))) writeFileSync(join(dir, f), t);
    console.log(`created ${dir}/ (plan.md, evidence.md, challenge.md)`);
    return 0;
  }
  if (cmd !== 'check') { console.log('unknown command'); return 2; }
  const rd = (f) => (existsSync(join(dir, f)) ? readFileSync(join(dir, f), 'utf8') : null);
  const need = { plan: ['plan.md'], evidence: ['evidence.md'], report: ['report.md', 'evidence.md'], challenge: ['challenge.md', 'evidence.md'] }[phase];
  if (!need) { console.log('phase must be plan|evidence|challenge|report'); return 2; }
  const missing = need.filter((f) => rd(f) === null);
  if (missing.length) { console.log(`FAIL missing: ${missing.join(', ')}`); return 1; }
  let errs = phase === 'plan' ? checkPlan(rd('plan.md')) : phase === 'evidence' ? checkEvidence(rd('evidence.md')) : phase === 'challenge' ? checkChallenge(rd('challenge.md'), rd('evidence.md')) : checkReport(rd('report.md'), rd('evidence.md'));
  if (phase === 'report' && flags.includes('--live')) errs = errs.concat(await live(rd('report.md')));
  console.log(errs.length ? `FAIL\n- ${errs.join('\n- ')}` : `OK ${phase}`);
  return errs.length ? 1 : 0;
}

if (import.meta.url === `file://${process.argv[1]}`) process.exit(await main(process.argv.slice(2)));
