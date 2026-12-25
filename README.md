# dsh-research-flow

<p align="center">
  <a href="https://www.npmjs.com/package/dsh-research-flow"><img src="https://img.shields.io/npm/v/dsh-research-flow?color=4d6bfe&label=npm" alt="npm version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/github/license/JoblessJoe/dsh-research-flow?color=4d6bfe" alt="MIT license"></a>
  <a href="https://joblessjoe.com/dsh-research-flow"><img src="https://img.shields.io/badge/website-joblessjoe.com-4d6bfe" alt="project page on joblessjoe.com"></a>
  <a href="https://github.com/topics/dsh-plugin"><img src="https://img.shields.io/badge/topic-dsh--plugin-0b6bcb" alt="dsh-plugin topic"></a>
</p>

A phased **deep-research skill** for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) agents, plus a tiny checker that rejects reports whose citations aren't backed by real, logged sources.

Small and local models drift on long research tasks: they search for what confirms their first idea, lose their plan, and invent URLs. This skill gives the agent a protocol and keeps its state in files.

```bash
npx @deepseek-ai/dsh plugin --profile web add dsh-research-flow
```

Restart dsh once. The plugin installs the skill into `~/.dsh/skills/deep-research/` by itself and keeps it up to date (a skill file that is not ours is backed up first; if you edit ours, your edit stays until the next package version). It also measures how many subagents your hardware can run (see below).

Skill only, without the plugin: `npx -y dsh-research-flow install`. dsh hot-reloads skills, so no restart is needed. Set `DSH_SKILLS_DIR` to install somewhere else.

## Use it

Ask in chat: *"research the best X for Y"*, *"compare A and B"*, *"how can this project be improved regarding Z"*. Add *quick* or *thorough* to set the effort; the default is standard.

## The flow

| Phase | What happens |
| --- | --- |
| **0 Scope** | Pick the type (selection, improvement, general) and strength. Write down the **real goal** behind the request and 3 to 5 **angles**, at least 2 beyond what was literally asked. |
| **1 Plan** | Non-overlapping sub-questions, each with the search engines to use, in `plan.md`. |
| **2 Gather** | Search, fetch, and log one line per source: tier (primary, secondary, opinion), URL, verbatim quote, claim. Keeps rival answers alive; no early winner. |
| **3 Challenge** | Pre-mortem, then commit to a leading answer and try to break it: at least 3 dissent queries per claim (failure reports, the rival's fans, HN and Stack Exchange), from independent sites. Each claim ends as `holds`, `weakened` or `refuted`, and the checker demands opposing evidence for every one. |
| **4 Verify** | Re-open the original source for the claims the answer depends on. |
| **5 Synthesize** | Write the report from the evidence file only. Every claim carries `[n]`, plus confidence, the strongest counter-argument, and gaps. |
| **6 Check** | `check` fails on any citation without a logged URL. |

Budgets by strength:

| | quick | standard | deep |
| --- | --- | --- | --- |
| searches | 2 to 4 | 8 to 15 | 20 to 35 |
| pages fetched | 0 to 1 | 3 to 6 | 8 to 15 |
| subagents | 0 | 0 to 1 | 1 to 2 |
| Challenge | skipped | top 2 claims | every key claim |

Subagents are used to dig into **one** sub-question each and write their own evidence file. Planning, challenge, verification and the report stay with the lead agent.

## Earlier research

At the start, the agent runs `find <keywords>` over your `research/` folders and reads close matches. It then chooses to **reuse** (re-check only prices, versions and dates), **extend** (research only the gaps and unresolved claims) or **redo** (treat the old conclusions as hypotheses to challenge). Reused claims still need their own evidence line.

## Subagent limits for your hardware

Some setups run one request at a time, others dozens. With the plugin installed, the agent calls a `research_limits` tool and gets the number of subagents it may use and whether they may run in parallel.

- **Automatic, once per model:** the first time a research task asks for its limits with a model, the plugin measures that model: it sends tiny requests, one alone and then four at once, in three rounds, and takes the median. Four taking about as long as one means a parallel server; four taking four times as long means a queue. That is about 15 small requests and can take up to a minute; the agent tells you in one line ("Calibrated how many subagents this hardware handles...") and the result is saved per model in `~/.dsh/deep-research/state.json`, re-measured after 30 days. A server with 4 slots gets 3 subagents, because the lead agent needs one slot.
- **Settings:** Plugins → dsh-research-flow. *Subagents*: `auto` (default) or a number from 0 to 16 (0 = never use subagents). *Parallel*: auto, on or off. *Notify*: show the calibration line in chat. Your values always win over the measurement.
- **Re-measure** after changing the server or its settings: `POST /api/dsh-research-flow?do=detect` (a button is planned).
- **Without the plugin:** the skill assumes 0 subagents and does every deep dive itself, one after another. The protocol is the same.

## Sources by question

The skill tells the agent which engine fits: arXiv, PubMed, OpenAlex and Crossref for science; GitHub and official docs for tools; Hacker News and Stack Exchange for real-world experience (always graded as opinion). Engine prefixes like `!arxiv` and `!pubmed` need a SearXNG-backed `web_search`; with other providers the agent falls back to plain queries.

## The checker

Run by the agent, or by hand from your project folder:

```bash
npx -y dsh-research-flow init my-topic            # creates research/my-topic/
npx -y dsh-research-flow check my-topic plan
npx -y dsh-research-flow check my-topic evidence
npx -y dsh-research-flow check my-topic challenge
npx -y dsh-research-flow check my-topic report    # add --live to test that each URL resolves
```

The report check fails when a `[n]` has no source, a source URL isn't in `evidence.md`, a source is never cited, or the Confidence, Gaps and Strongest counter-argument sections are missing. It proves the citations are traceable, not that the claims are true; that is what the Challenge and Verify phases are for.

## Develop

```bash
npm test
```

## License

MIT

## Search backends
The research protocol works with any `web_search`/`web_fetch` tool the host provides. The skill tells the agent to probe once what the tool supports (bangs, engine lists, date/domain/depth flags) and to fall back to plain query craft otherwise. Only the optional `dr search`/`dr doctor`/`dr engines` helpers need a SearXNG address.
