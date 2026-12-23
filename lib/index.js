// dsh-deep-research: host half. Tells research agents how many subagents this setup can run.
//
//   settings   Plugins -> dsh-deep-research: max subagents (0 = auto) and parallel (auto/on/off)
//   detect     measures the active model: 1 tiny request alone vs. N at once. If N at once take
//              about as long as 1, the server runs them in parallel; if N times as long, they queue.
//   tool       research_limits -> { subagents, parallel, source }, read by the deep-research skill
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { effective, limitsText, probe } from './limits.js'

export const name = 'dsh-deep-research'

const STATE_FILE = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'deep-research', 'state.json')

export const Config = z.object({
  maxSubagents: z.number().min(0).max(16).default(0).volatile()
    .description('Most subagents a research run may use. 0 = auto: use what the detection measured.'),
  parallel: z.union([z.const('auto'), z.const('on'), z.const('off')]).default('auto').volatile()
    .description('Whether subagents may run at the same time. auto = what the detection measured. off = one after another.'),
})

export const snapshot = (c) => Object.fromEntries(Object.keys(c).map((k) => [k, c[k]?.get ? c[k].get() : c[k]]))

// ---- host ----

const readState = () => { try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')) } catch { return {} } }
const writeState = (s) => { mkdirSync(dirname(STATE_FILE), { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)) }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export function apply(ctx, config = {}) {
  const state = readState()
  let running

  /** Send one tiny request to the model the user has selected. */
  const runOne = async () => {
    const llm = ctx.get('llm')
    const sel = ctx.get('agentDefaultModel')?.currentSelection()
    if (!llm || !sel?.provider || !sel?.model) throw new Error('no model selected')
    const options = {
      provider: sel.provider, model: sel.model, maxTokens: 64, purpose: 'deep-research-probe',
      sessionId: `deep-research-probe-${Date.now()}`,
      system: 'Reply with the numbers 1 to 40 separated by spaces. Nothing else.',
      messages: [{ id: `probe-${Math.random().toString(36).slice(2)}`, role: 'user', content: [{ type: 'text', text: 'go' }], source: { kind: 'plugin', plugin: name } }],
    }
    for await (const chunk of llm.stream(options)) {
      if (chunk.type === 'finish' && ['error', 'aborted'].includes(chunk.reason?.kind)) throw new Error(`probe failed: ${chunk.reason.kind}`)
    }
  }

  const detect = () => running ??= probe(runOne).then((r) => { state.detected = r; writeState(state); return r }).finally(() => { running = undefined })

  const limits = () => effective(snapshot(config), state.detected)

  const tool = {
    name: 'research_limits',
    description: 'How many subagents this setup can run for research, and whether in parallel. Call once at the start of a research task.',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_a, text) => [{ type: 'text', text }] },
    async execute() { return limitsText(limits()) },
  }
  ctx.inject(['agents'], (ctx) => {
    const attach = (agent) => {
      if (ctx.agents.roots().includes(agent)) ctx.effect(() => agent.ctx.effect(() => agent.ctx.tools.register(tool)))
    }
    ctx.on('agent/created', ({ agent }) => attach(agent))
    for (const agent of ctx.agents.roots()) attach(agent)
  })

  ctx.inject(['connection'], (ctx) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/dsh-deep-research',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method === 'POST' && new URL(request.url).searchParams.get('do') === 'detect') {
        try { await detect(); return json(200, { ok: true, detected: state.detected, limits: limits() }) }
        catch (err) { return json(200, { ok: false, error: err.message }) }
      }
      return json(200, { detected: state.detected ?? null, limits: limits() })
    },
  }), 'dsh-deep-research: /api/dsh-deep-research'))

  // First run: measure once, a little after startup so boot stays quiet. Failure is fine: limits stay 0.
  if (!state.detected) {
    const t = setTimeout(() => detect().catch(() => {}), Number(process.env.DSH_DR_DETECT_DELAY_MS) || 30_000)
    t.unref?.()
    ctx.effect?.(() => () => clearTimeout(t))
  }
}
