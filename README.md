# dsh-deep-research

A phased **deep-research skill** for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) agents, plus a tiny checker that rejects reports whose citations aren't backed by real, logged sources.

Small and local models drift on long research tasks: they search for what confirms their first idea, lose their plan, and invent URLs. This skill gives the agent a protocol and keeps its state in files.

```bash
npx @deepseek-ai/dsh plugin --profile web add dsh-deep-research   # optional: subagent limits for your hardware
npx -y dsh-deep-research install                                   # the skill
```

`install` copies the skill to `~/.dsh/skills/deep-research/` (an existing one is backed up). dsh hot-reloads skills, so no restart is needed. Set `DSH_SKILLS_DIR` to install somewhere else.

## Use it

Ask in chat: *"research the best X for Y"*, *"compare A and B"*, *"how can this project be improved regarding Z"*. Add *quick* or *thorough* to set the effort; the default is standard.

## The flow

| Phase | What happens |
| --- | --- |
| **0 Scope** | Pick the type (selection, improvement, general) and strength. Write down the **real goal** behind the request and 3 to 5 **angles**, at least 2 beyond what was literally asked. |
| **1 Plan** | Non-overlapping sub-questions, each with the search engines to use, in `plan.md`. |
| **2 Gather** | Search, fetch, and log one line per source: tier (primary, secondary, opinion), URL, verbatim quote, claim. Keeps rival answers alive; no early winner. |
| **3 Challenge** | Pre-mortem, then commit to a leading answer and try to break it: at least 3 dissent queries per claim (failure reports, the rival's fans, Reddit and HN), from independent sites. Each claim ends as `holds`, `weakened` or `refuted`, and the checker demands opposing evidence for every one. |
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

- **Auto-detected:** a little after first start the plugin sends tiny requests to your selected model: one alone, then four at once. Four taking about as long as one means a parallel server; four taking four times as long means a queue. It keeps one slot for the lead agent, so a server with 4 slots gets 3 subagents.
- **Settings:** Plugins → dsh-deep-research. *Max subagents* (0 = use the detection) and *Parallel* (auto, on, off). Your values always win.
- **Re-detect** after changing the model or server: `POST /api/dsh-deep-research?do=detect` (a button is planned).
- **Without the plugin:** the skill assumes 0 subagents and does every deep dive itself, one after another. The protocol is the same.

## Sources by question

The skill tells the agent which engine fits: arXiv, PubMed, OpenAlex and Crossref for science; GitHub and official docs for tools; Reddit and Hacker News for real-world experience (always graded as opinion). Engine prefixes like `!arxiv` and `!pubmed` need a SearXNG-backed `web_search`; with other providers the agent falls back to plain queries.

## The checker

Run by the agent, or by hand from your project folder:

```bash
npx -y dsh-deep-research init my-topic            # creates research/my-topic/
npx -y dsh-deep-research check my-topic plan
npx -y dsh-deep-research check my-topic evidence
npx -y dsh-deep-research check my-topic challenge
npx -y dsh-deep-research check my-topic report    # add --live to test that each URL resolves
```

The report check fails when a `[n]` has no source, a source URL isn't in `evidence.md`, a source is never cited, or the Confidence, Gaps and Strongest counter-argument sections are missing. It proves the citations are traceable, not that the claims are true; that is what the Challenge and Verify phases are for.

## Develop

```bash
npm test
```

## License

MIT
