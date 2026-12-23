// Helpers without dependencies, unit-tested.
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

const MAX_SUBAGENTS = 4
export const PROBE_N = 4


/** How many requests the server runs at once, from timings of 1 request alone vs. n at once. */
export function estimateSlots(tSingleMs, tManyMs, n = PROBE_N) {
  if (!(tSingleMs > 0) || !(tManyMs > 0)) return 1
  return Math.max(1, Math.min(n, Math.round((n * tSingleMs) / tManyMs)))
}

/** Subagents worth using for a measured slot count. The lead agent occupies one slot itself. */
export function recommend(slots) {
  const subagents = slots >= 2 ? Math.min(slots - 1, MAX_SUBAGENTS) : 0
  return { subagents, parallel: subagents >= 2 }
}

/** What research_limits reports: the user's settings win over the detection; unmeasured = 0, sequential. */
export function effective(cfg, detected) {
  const rec = detected ? recommend(detected.slots) : { subagents: 0, parallel: false }
  const manual = typeof cfg.subagents === 'number'
  const subagents = manual ? cfg.subagents : rec.subagents
  const parallel = cfg.parallel === 'on' ? subagents >= 2 : cfg.parallel === 'off' ? false : rec.parallel && subagents >= 2
  const source = manual || cfg.parallel !== 'auto' ? 'settings' : detected ? 'detected' : 'default (not measured yet)'
  return { subagents, parallel, source }
}

export const limitsText = (l) => l.subagents === 0
  ? `subagents: 0. Do every deep dive yourself, one sub-question at a time. (${l.source})`
  : `subagents: up to ${l.subagents}, ${l.parallel ? 'may run in parallel' : 'run one after another, never at the same time'}. (${l.source})`

/** Time 1 request, then n at once, three rounds; the median estimate wins, so one cold or noisy round cannot decide.
 *  `run` sends one tiny request and resolves when it is done. */
export async function probe(run, n = PROBE_N, now = Date.now, rounds = 3) {
  const time = async (k) => { const t = now(); await Promise.all(Array.from({ length: k }, run)); return now() - t }
  await run() // warm-up: the first request may load the model or fill the prompt cache
  await run()
  const rows = []
  for (let i = 0; i < rounds; i++) {
    const single = await time(1)
    const many = await time(n)
    rows.push({ single, many, slots: estimateSlots(single, many, n) })
  }
  const slots = rows.map((r) => r.slots).sort((a, b) => a - b)[Math.floor(rows.length / 2)]
  return { slots, rounds: rows, n, at: new Date().toISOString() }
}

/** Keep the skill in `skillsDir/deep-research/` in step with the package: install it, and update it when the package version changed.
 *  A different file that is not ours is backed up first, never silently overwritten. Returns what happened. */
export function syncSkill(srcFile, skillsDir, version) {
  const dir = join(skillsDir, 'deep-research')
  const dest = join(dir, 'SKILL.md')
  const marker = join(dir, '.managed-by-dsh-research-flow')
  const want = readFileSync(srcFile, 'utf8')
  const have = existsSync(dest) ? readFileSync(dest, 'utf8') : undefined
  if (have === want) { if (!existsSync(marker) || readFileSync(marker, 'utf8') !== version) writeFileSync(marker, version); return 'current' }
  if (have !== undefined && existsSync(marker) && readFileSync(marker, 'utf8') === version) return 'kept' // same version, user edited it: leave it
  mkdirSync(dir, { recursive: true })
  if (have !== undefined) renameSync(dest, `${dest}.bak-${Date.now()}`)
  copyFileSync(srcFile, dest)
  writeFileSync(marker, version)
  return have === undefined ? 'installed' : 'updated'
}
