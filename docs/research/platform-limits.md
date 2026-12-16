# What the AI tools allow: skill and instruction file sizes

The kit's size limits come from what the tools it supports document, not from a number picked by hand. Each limit below
has a margin under the strictest tool, so a new rule can go in **without rewording or cutting a rule that works**. A
skill that reaches its ceiling gets a page of its own for a step (as `m-feature/plan.md`, `build.md` and `finish.md`),
never a trim. `tests/evals/run.js` checks the skill limits and `doctor` checks AGENTS.md; `npm test` runs both.

Read from the tools' own documentation on 2026-12-16. Recheck when a tool ships a major release, or its docs change.

## What each tool does

**Hard** means the tool cuts, drops or demotes text past the limit; **advice** means its docs recommend it.

| | Claude Code | Codex | Antigravity | Agent Skills spec |
|---|---|---|---|---|
| **A skill's body**, loaded when the skill is used | Advice: under 500 lines. Hard: after compaction it keeps **the first 5,000 tokens** of each skill used, 25,000 in all | No limit | Hard: a preloaded body is **cut at 24,000 bytes**, keeping the top; each read returns at most 800 lines or 46,080 bytes | Advice: under 5,000 tokens and under 500 lines |
| **The skill listing**, loaded on every turn | Hard: description and `when_to_use` cut at 1,536 characters each; the whole listing gets 1% of the context window, and the least-used skills lose their descriptions first. Skills with `disable-model-invocation: true` aren't listed | Hard: 2% of the context window for every skill (8,000 characters when the window is unknown); descriptions shortened, then skills left out. From CLI 0.176 descriptions are left out by default. Skills with `allow_implicit_invocation: false` (in `agents/openai.yaml`) don't start by themselves | Hard: 20,000 tokens, shared with subagents, workflows and MCP tools; the largest shrink to their name | `name` at most 64 characters, `description` at most 1,024 |
| **AGENTS.md** (and CLAUDE.md), loaded on every turn | Advice: under 200 lines; a warning from 40,000 characters; a file over 4 MiB is skipped | Hard: stops adding instruction files at **32 KiB in total** (`project_doc_max_bytes`) | Hard: a rule file over **24,000 bytes is cut**; all always-on rules share 20,000 tokens, and the largest become pointers | – |

Sources:
- Claude Code: [skills](https://code.claude.com/docs/en/skills), [memory](https://code.claude.com/docs/en/memory)
- Codex: [skills](https://learn.chatgpt.com/docs/build-skills), [AGENTS.md](https://learn.chatgpt.com/docs/agent-configuration/agents-md)
- Antigravity: [skills](https://antigravity.google/docs/skills), [rules](https://antigravity.google/docs/rules)
- The open standard: [Agent Skills specification](https://agentskills.io/specification)

## The kit's limits, and why

| What | Limit | Why |
|---|---|---|
| Each skill's `SKILL.md`, and each page of steps beside it | **4,000 tokens, 20,000 bytes, 500 lines** | 80% of the 5,000 tokens Claude Code keeps after compaction (and the spec advises), and under Antigravity's 24,000-byte cut |
| A skill's pages | As many as it needs, each under the same ceiling, each pointed to from the skill's own `SKILL.md` | The ceiling is a file's, read when its step comes; the spec keeps references one level deep, so `SKILL.md` becomes the list of steps and no page leads to another. A full page splits by step. A skill that keeps growing is doing too much: it becomes two skills, or a script |
| A skill's description | 1,024 characters | The spec's limit |
| Every `m-` skill | `disable-model-invocation: true`, and `agents/openai.yaml` with `allow_implicit_invocation: false` | The kit's skills start only when the user asks. Kept out of every turn's listing, they cost nothing until used |
| AGENTS.md | **12 KB (12,288 bytes), 200 lines** | Half of Antigravity's 24,000-byte cut and well under Codex's 32 KiB, leaving room for the team's own lines and nested AGENTS.md files; Claude Code's 200-line advice. It loads on every turn in every tool, so it holds only what every task needs |

**Tokens are estimated from bytes**, at 2.89 bytes a token. That's what Claude's tokenizer gave the kit's own skills (75,090 bytes, 25,988 tokens; Haiku and Sonnet gave the same counts). It was measured on 2026-12-16 by sending each file through Claude Code and taking the difference in input tokens. The first measurement found `m-feature/SKILL.md` at 4,626 tokens: over the ceiling, and near the 5,000 Claude Code keeps. So its last steps (test, living spec, pull request) moved word for word to `m-feature/finish.md`, read when the feature gets there.

## A guard against a rule quietly going

Text squeezed in by rewording old rules can stop a rule that worked. So `tests/evals/skill-rules.json` holds a snapshot of what each skill and both AGENTS.md files point to:
- their commands (each script and its subcommand);
- their numbered steps' bold titles, and AGENTS.md's headings;
- the files they name.

`npm test` fails when a change drops or adds one, listing the dropped ones first. After a change made on purpose, `node tests/evals/run.js --rules --update` writes the snapshot again, in the same commit, so the review sees what went and what came. The eval cases (`tests/evals/cases.js`) check the behaviour itself, before each release.
