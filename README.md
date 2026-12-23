# dsh-deep-research

A phased **deep-research skill** for [DeepSeek Harness](https://github.com/deepseek-ai/deepseek-harness) (dsh) agents, plus a tiny checker that rejects reports whose citations aren't backed by real, logged sources.

Small and local models drift on long research tasks: they search for what confirms their first idea, lose their plan, and invent URLs. This skill gives the agent a protocol and keeps its state in files.

```bash
npx -y dsh-deep-research install
```

That copies the skill to `~/.dsh/skills/deep-research/` (an existing one is backed up). dsh hot-reloads skills, so no restart is needed. Set `DSH_SKILLS_DIR` to install somewhere else.

## Use it

Ask in chat: *"research the best X for Y"*, *"compare A and B"*, *"how can this project be improved regarding Z"*. Add *quick* or *thorough* to set the effort; the default is standard.

## The flow

| Phase | What happens |
| --- | --- |
| **0 Scope** | Pick the type (selection, improvement, general) and strength. Write down the **real goal** behind the request and 3 to 5 **angles**, at least 2 beyond what was literally asked. |
| **1 Plan** | Non-overlapping sub-questions, each with the search engines to use, in `plan.md`. |
| **2 Gather** | Search, fetch, and log one line per source: tier (primary, secondary, opinion), URL, verbatim quote, claim. Keeps rival answers alive; no early winner. |
| **3 Challenge** | Commit to a leading answer, then argue against it and search for dissent. Each claim ends as `holds`, `weakened` or `refuted`. |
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
