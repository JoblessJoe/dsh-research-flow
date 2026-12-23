import test from 'node:test';
import assert from 'node:assert/strict';
import { checkChallenge, checkPlan, checkEvidence, checkReport } from '../scripts/dr.mjs';

const ev = `E1 | Q1 | primary | https://a.org/x | "hello world quote" | claim one
E2 | Q1 | opinion | https://b.org/y | "another quote here" | claim two`;
const good = `Answer is yes [1]. Also maybe [2].\nConfidence: high\nStrongest counter-argument: none found\nCase against: none\nGaps / unverified: none\nSources:\n[1] https://a.org/x\n[2] https://b.org/y\n`;

test('plan needs Q lines', () => {
  assert.equal(checkPlan('Q1 | what | web | open').length, 0);
  assert.equal(checkPlan('# empty').length, 1);
});
test('evidence needs url, tier, quote', () => {
  assert.equal(checkEvidence(ev).length, 0);
  assert.ok(checkEvidence('E1 | Q1 | great | nourl | no quote').length >= 3);
});
test('good report passes', () => assert.deepEqual(checkReport(good, ev), []));
test('fabricated, uncited, dangling all caught', () => {
  const bad = good.replace('https://b.org/y', 'https://fake.org/z').replace('Also maybe [2].', 'Also [3].');
  const errs = checkReport(bad, ev).join('\n');
  assert.match(errs, /not in evidence/);
  assert.match(errs, /\[3\] cited but not in Sources/);
  assert.match(errs, /never cited/);
});

test('challenge needs counter evidence and valid outcome', () => {
  const evc = ev + '\nE3 | Q1-con | secondary | https://c.org/z | "criticism quote" | counter';
  assert.deepEqual(checkChallenge('C1 | claim | critic says no | E1, E3 | holds\nD1 | a b ; c d ; e f', evc), []);
  assert.match(checkChallenge('C1 | claim | critic says no | E1, E3 | maybe', evc).join(), /5th field/);
  assert.match(checkChallenge('C1 | claim | critic | E1 | holds', ev).join(), /at least 1 opposing/);
});

import { estimateSlots, recommend, effective, limitsText, probe, syncSkill } from '../lib/limits.js';

test('estimateSlots: parallel vs queued vs in between', () => {
  assert.equal(estimateSlots(1000, 1100), 4); // 4 at once ~ as fast as 1
  assert.equal(estimateSlots(1000, 4000), 1); // fully queued
  assert.equal(estimateSlots(1000, 2000), 2);
  assert.equal(estimateSlots(0, 0), 1);
});
test('recommend keeps one slot for the lead agent', () => {
  assert.deepEqual(recommend(1), { subagents: 0, parallel: false });
  assert.deepEqual(recommend(2), { subagents: 1, parallel: false });
  assert.deepEqual(recommend(4), { subagents: 3, parallel: true });
});
test('effective: settings win, unmeasured = 0', () => {
  const auto = { subagents: 'auto', parallel: 'auto' };
  assert.equal(effective(auto, undefined).subagents, 0);
  assert.deepEqual(effective(auto, { slots: 4 }), { subagents: 3, parallel: true, source: 'detected' });
  assert.equal(effective({ subagents: 2, parallel: 'off' }, { slots: 4 }).parallel, false);
  assert.equal(effective({ subagents: 1, parallel: 'on' }, undefined).parallel, false); // 1 subagent cannot run "in parallel"
  assert.match(limitsText(effective(auto, undefined)), /subagents: 0/);
});
test('probe measures a mock server with 2 slots', async () => {
  let clock = 0, busy = 0; const queue = [];
  // virtual-time server: each request takes 100ms of service, 2 at a time
  const run = () => new Promise((res) => { queue.push(res); });
  const now = () => clock;
  // drive: resolve requests in waves of 2, advancing the clock 100 per wave
  const pump = setInterval(() => { if (!queue.length) return; for (const r of queue.splice(0, 2)) r(); clock += 100; busy++; }, 0);
  const r = await probe(run, 4, now);
  clearInterval(pump);
  assert.equal(r.slots, 2);
});

import { findPrior } from '../scripts/dr.mjs';
import { mkdtempSync, mkdirSync as mk, writeFileSync as wf } from 'node:fs';
import { tmpdir } from 'node:os';
import { join as j } from 'node:path';
test('findPrior ranks by keyword overlap', () => {
  const root = mkdtempSync(j(tmpdir(), 'dr-'));
  mk(j(root, 'vector-db'), { recursive: true }); wf(j(root, 'vector-db', 'plan.md'), 'Question: best vector database for rag\n'); wf(j(root, 'vector-db', 'report.md'), 'qdrant wins');
  mk(j(root, 'cats'), { recursive: true }); wf(j(root, 'cats', 'plan.md'), 'Question: cat food\n');
  const r = findPrior(root, 'which vector database for RAG');
  assert.equal(r.length, 1); assert.equal(r[0].slug, 'vector-db'); assert.equal(r[0].done, true);
  assert.deepEqual(findPrior(j(root, 'nope'), 'x'), []);
});

import { formatResults, htmlToText } from '../scripts/dr.mjs';
test('formatResults dedupes and trims; htmlToText strips scripts', () => {
  const r = formatResults({ results: [{ title: 'A', url: 'http://a', content: 'x  y' }, { title: 'A2', url: 'http://a' }, { title: 'B', url: 'http://b' }] });
  assert.deepEqual(r, ['A | http://a | x y', 'B | http://b | ']);
  assert.equal(htmlToText('<p>Hi &amp; bye</p><script>evil()</script><div>2</div>'), 'Hi & bye\n 2');
});
test('checker: lenient outcome text, strict citations', () => {
  const evc = ev + '\nE3 | Q1-con | secondary | https://c.org/z | "criticism quote" | counter';
  assert.deepEqual(checkChallenge('C1 | claim | critic | E1, E3 | Outcome: holds - answered\nD1 | a b ; c d ; e f', evc), []);
  assert.match(checkReport(good.replace('[2].', '[2+HN].'), ev).join(), /bad citation/);
});

import { summarize } from '../scripts/dr.mjs';
test('summarize splits working and broken engines', () => {
  assert.deepEqual(summarize([{ engine: 'a', n: 3 }, { engine: 'b', n: 0 }]), { working: ['a'], broken: ['b'] });
});

test('two-digit citations are fine', () => {
  const ev12 = Array.from({ length: 11 }, (_, i) => `E${i + 1} | Q1 | primary | https://x.org/${i + 1} | "quote text ${i}" | c`).join('\n');
  const rep = 'Claim [10][11].\nCase against: none\nConfidence: high\nGaps / unverified: none\nStrongest counter-argument: none\nSources:\n[10] https://x.org/10\n[11] https://x.org/11\n';
  assert.deepEqual(checkReport(rep, ev12), []);
});

import { researchRoot } from '../scripts/dr.mjs';
test('researchRoot finds research/ in a parent folder', () => {
  const root = mkdtempSync(j(tmpdir(), 'dr-')); mk(j(root, 'research', 'x', 'pages'), { recursive: true });
  assert.equal(researchRoot(j(root, 'research', 'x', 'pages')), j(root, 'research'));
});

test('challenge: holds needs a rebuttal id, deep needs two con, sites must differ', () => {
  const evc = ev + '\nE3 | Q1-con | secondary | https://c.org/z | "criticism quote" | counter\nE4 | Q1-con | opinion | https://d.org/w | "other criticism" | counter';
  assert.match(checkChallenge('C1 | claim | critic | E3 | holds', evc).join(), /answers the counter-argument/);
  assert.match(checkChallenge('C1 | claim | critic | E1, E3 | holds', evc, 'deep').join(), /at least 2 opposing/);
  assert.deepEqual(checkChallenge('C1 | claim | critic | E1, E3, E4 | holds\nD1 | a b ; c d ; e f', evc, 'deep'), []);
  const same = ev + '\nE3 | Q1-con | secondary | https://c.org/a | "q one one" | c\nE4 | Q2-con | secondary | https://c.org/b | "q two two" | c';
  assert.match(checkChallenge('C1 | x | y | E1, E3 | holds\nC2 | x | y | E1, E4 | holds', same).join(), /only 1 site/);
});

import { isPrivateHost } from '../scripts/dr.mjs';
test('isPrivateHost blocks local targets only', () => {
  for (const u of ['http://localhost:8080/x', 'http://127.0.0.1/', 'http://192.168.2.5/', 'http://172.20.1.1/', 'http://169.254.169.254/', 'http://[::1]/', 'http://nas.local/', 'not a url']) assert.equal(isPrivateHost(u), true, u);
  for (const u of ['https://github.com/x', 'http://172.15.0.1/', 'https://arxiv.org/abs/1']) assert.equal(isPrivateHost(u), false, u);
});

test('probe: one cold round does not decide (median of 3)', async () => {
  // virtual time; request k costs 100ms and the server runs 1 at a time, except round 1 whose single request is cold (slow)
  let clock = 0, calls = 0; const queue = [];
  const run = () => new Promise((res) => { queue.push(res); });
  const pump = setInterval(() => { for (const r of queue.splice(0, 1)) { calls++; clock += calls === 5 ? 900 : 100; r(); } }, 0);
  const r = await probe(run, 4, () => clock);
  clearInterval(pump);
  assert.equal(r.slots, 1);
});

import { readdirSync, readFileSync as rf } from 'node:fs';
test('syncSkill installs, updates on a new version, keeps user edits, backs up foreign files', () => {
  const root = mkdtempSync(j(tmpdir(), 'sk-')); const src = j(root, 'SKILL.md'); const skills = j(root, 'skills');
  wf(src, 'v1');
  assert.equal(syncSkill(src, skills, '1.0.0'), 'installed');
  assert.equal(syncSkill(src, skills, '1.0.0'), 'current');
  wf(j(skills, 'deep-research', 'SKILL.md'), 'my edit');
  assert.equal(syncSkill(src, skills, '1.0.0'), 'kept');
  assert.equal(rf(j(skills, 'deep-research', 'SKILL.md'), 'utf8'), 'my edit');
  wf(src, 'v2');
  assert.equal(syncSkill(src, skills, '1.1.0'), 'updated');
  assert.equal(rf(j(skills, 'deep-research', 'SKILL.md'), 'utf8'), 'v2');
  assert.ok(readdirSync(j(skills, 'deep-research')).some((f) => f.includes('.bak-')));
  const other = mkdtempSync(j(tmpdir(), 'sk-')); mk(j(other, 'deep-research'), { recursive: true }); wf(j(other, 'deep-research', 'SKILL.md'), 'someone elses old skill');
  assert.equal(syncSkill(src, other, '1.1.0'), 'updated'); // no marker: backed up, not lost
  assert.ok(readdirSync(j(other, 'deep-research')).some((f) => f.includes('.bak-')));
});

test('CLI runs when started through a symlink (npx .bin)', async () => {
  const { symlinkSync, mkdtempSync } = await import('node:fs');
  const { execFileSync } = await import('node:child_process');
  const { tmpdir } = await import('node:os');
  const { join, resolve } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'drlink-'));
  const link = join(dir, 'dsh-research-flow');
  symlinkSync(resolve('scripts/dr.mjs'), link);
  const out = execFileSync('node', [link, 'engines'], { encoding: 'utf8' });
  assert.ok(out.trim().length > 0);
});

test('challenge needs 3 different dissent queries per claim', () => {
  const evc = '# x\nE1 | Q1 | primary | https://a.com/x | "q" | c\nE3 | Q1-con | opinion | https://b.com/y | "q" | c\n';
  const c = 'C1 | claim | critic | E1, E3 | holds';
  assert.match(checkChallenge(c, evc).join(), /add a line "D1/);
  assert.match(checkChallenge(c + '\nD1 | a ; a ; b', evc).join(), /at least 3 different/);
  assert.deepEqual(checkChallenge(c + '\nD1 | no credible dissent found: a ; b', evc), []);
});
