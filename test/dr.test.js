import test from 'node:test';
import assert from 'node:assert/strict';
import { checkChallenge, checkPlan, checkEvidence, checkReport } from '../scripts/dr.mjs';

const ev = `E1 | Q1 | primary | https://a.org/x | "hello world quote" | claim one
E2 | Q1 | opinion | https://b.org/y | "another quote here" | claim two`;
const good = `Answer is yes [1]. Also maybe [2].\nConfidence: high\nStrongest counter-argument: none found\nGaps / unverified: none\nSources:\n[1] https://a.org/x\n[2] https://b.org/y\n`;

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
  assert.deepEqual(checkChallenge('C1 | claim | critic says no | E3 | holds', evc), []);
  assert.match(checkChallenge('C1 | claim | critic says no | E3 | maybe', evc).join(), /outcome/);
  assert.match(checkChallenge('C1 | claim | critic | E1 | holds', ev).join(), /no opposing evidence/);
});
