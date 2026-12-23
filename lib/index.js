// dsh-research-flow: host half. Tells research agents how many subagents this setup can run.
//
//   settings   Plugins -> dsh-research-flow: max subagents (0 = auto) and parallel (auto/on/off)
//   detect     measures a model the first time research_limits is called for it (then cached per model):
//              1 tiny request alone vs. N at once. If N at once take about as long as 1, the server runs
//              them in parallel; if N times as long, they queue. Re-measured after 30 days or on request.
//   tool       research_limits -> { subagents, parallel, source }, read by the deep-research skill
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import z from '@deepseek-ai/schemastery'
import { effective, limitsText, probe, syncSkill } from './limits.js'
import { fileURLToPath } from 'node:url'

export const name = 'dsh-research-flow'

const STATE_FILE = join(process.env.DSH_HOME || join(homedir(), '.dsh'), 'deep-research', 'state.json')

export const Config = z.object({
  subagents: z.union([z.const('auto'), z.number().min(0).max(16)]).default('auto').volatile()
    .description('Subagents a research run may use. auto (default): measured once per model on your hardware. A number (0 to 16) overrides the measurement; 0 = never use subagents.'),
  notify: z.boolean().default(true).volatile()
    .description('Tell the user in chat when the hardware is being calibrated for the first time with a model.'),
  parallel: z.union([z.const('auto'), z.const('on'), z.const('off')]).default('auto').volatile()
    .description('Whether subagents may run at the same time. auto = what the detection measured. off = one after another.'),
})

export const snapshot = (c) => Object.fromEntries(Object.keys(c).map((k) => [k, c[k]?.get ? c[k].get() : c[k]]))

// ---- host ----

const readState = () => { try { return JSON.parse(readFileSync(STATE_FILE, 'utf8')) } catch { return {} } }
const writeState = (s) => { mkdirSync(dirname(STATE_FILE), { recursive: true }); writeFileSync(STATE_FILE, JSON.stringify(s, null, 2)) }
const json = (status, body) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

export function apply(ctx, config = {}) {
  // The skill ships inside this package: put it where dsh looks for skills, and keep it current.
  try {
    const version = JSON.parse(readFileSync(fileURLToPath(new URL('../package.json', import.meta.url)), 'utf8')).version
    const how = syncSkill(fileURLToPath(new URL('../skill/SKILL.md', import.meta.url)), process.env.DSH_SKILLS_DIR || join(homedir(), '.dsh', 'skills'), version)
    if (how === 'installed' || how === 'updated') console.log(`[${name}] skill ${how} in ~/.dsh/skills/deep-research`)
  } catch (err) { console.error(`[${name}] could not install the skill:`, err instanceof Error ? err.message : err) }
  const state = readState()
  const running = {}

  const selection = () => {
    const sel = ctx.get('agentDefaultModel')?.currentSelection()
    return sel?.provider && sel?.model ? sel : undefined
  }
  const keyOf = (sel) => `${sel.provider}/${sel.model}`

  /** Send one tiny request to the given model. */
  const runOne = async (sel) => {
    const llm = ctx.get('llm')
    if (!llm) throw new Error('no llm service')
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

  state.byModel ??= {}
  const fresh = (m) => m && Date.now() - Date.parse(m.at) < 30 * 86_400_000
  /** Measure `sel` (one probe at a time) unless a recent result exists; `force` re-measures. */
  const detect = (sel, force = false) => {
    const key = keyOf(sel)
    if (!force && fresh(state.byModel[key])) return Promise.resolve(state.byModel[key])
    return (running[key] ??= probe(() => runOne(sel)).then((r) => { state.byModel[key] = r; writeState(state); return r }).finally(() => { delete running[key] }))
  }

  const limits = () => { const sel = selection(); return effective(snapshot(config), sel ? state.byModel[keyOf(sel)] : undefined) }

  const tool = {
    name: 'research_limits',
    description: 'How many subagents this setup can run for research, and whether in parallel. Call once at the start of a research task.',
    parameters: { type: 'object', properties: {} },
    output: { schema: { type: 'string' }, render: (_a, text) => [{ type: 'text', text }] },
    async execute() {
      const sel = selection()
      // first research with this model: measure it now (about 10 s); the agent is waiting on this call, so the server is idle
      if (sel && !fresh(state.byModel[keyOf(sel)]) && snapshot(config).subagents === 'auto') {
        const t0 = Date.now()
        await Promise.race([detect(sel).catch(() => {}), new Promise((r) => setTimeout(r, 120_000))])
        if (snapshot(config).notify) {
          return `${limitsText(limits())}\nNOTE FOR THE USER: tell them in ONE short line before you continue: "Calibrated how many subagents this hardware handles (first time with this model, ${Math.round((Date.now() - t0) / 1000)} s). You can change this in Plugins > dsh-research-flow."`
        }
      }
      return limitsText(limits())
    },
  }
  ctx.inject(['agents'], (ctx) => {
    const attach = (agent) => {
      if (ctx.agents.roots().includes(agent)) ctx.effect(() => agent.ctx.effect(() => agent.ctx.tools.register(tool)))
    }
    ctx.on('agent/created', ({ agent }) => attach(agent))
    for (const agent of ctx.agents.roots()) attach(agent)
  })

  ctx.inject(['connection'], (ctx) => ctx.effect(() => ctx.connection.fetch.register({
    path: '/api/dsh-research-flow',
    methods: ['GET', 'POST'],
    requestBody: 'buffered',
    fetch: async (request) => {
      if (request.method === 'POST' && new URL(request.url).searchParams.get('do') === 'detect') {
        const sel = selection()
        if (!sel) return json(200, { ok: false, error: 'no model selected' })
        try { const d = await detect(sel, true); return json(200, { ok: true, model: keyOf(sel), detected: d, limits: limits() }) }
        catch (err) { return json(200, { ok: false, error: err.message }) }
      }
      return json(200, { detected: state.byModel, limits: limits() })
    },
  }), 'dsh-research-flow: /api/dsh-research-flow'))
}
