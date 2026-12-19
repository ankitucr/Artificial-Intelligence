# PIKA Omni Core: Model-Free Evolution

## Runtime contract
- No cloud LLM, local LLM, Ollama, Groq, SambaNova, OpenAI SDK or Whisper model is used by the active Omni Core runtime.
- Answers use deterministic intent parsing, local memory retrieval, generated deterministic skills and public factual search.
- Public repositories are inspected as untrusted data. PIKA parses and indexes source structure; it never executes or blindly copies downloaded code.
- A separate persistent work queue prevents repository candidates from disappearing when a cycle stops or the process is restarted.

## Repository learning loop
1. Rotate public repository discovery across GitHub, GitLab, Hugging Face Hub and Codeberg/Forgejo. Hugging Face discovery rotates model, Space and dataset repositories. Configure providers with `PIKA_PUBLIC_CODE_SOURCES`.
2. Rotate across eight engineering topics and keep all discovered repositories in `data/repo_learning_queue.json`, including provider, repository type, revision, source URL and license metadata where available.
3. Process a small batch (default two repositories) per cycle; checkpoint after every successful repository. Queue identity is provider-qualified so two hosts can contain the same namespace/repository name without colliding.
4. Inspect a bounded number of source files (default six per repository) using Acorn for JavaScript, a non-executing indentation-aware structure scanner for Python, a Markdown structure scanner for README/model cards, a JSON key-only parser for manifests, and key-name extraction for TOML/YAML configuration. No manifest values or secret values are emitted. Python scanning reports functions, classes and imports; it does not claim full Python syntax validation. Empty files and files larger than 180 KB are skipped with explicit log events.
5. Save source references, provider, license where available, hashes, tags and function metadata to `data/skills_registry.json`. Public source code is treated as untrusted evidence and is never executed.
6. Each provider has an independent persisted cooldown with exponential backoff. A GitHub 403/429 does not block GitLab, Hugging Face or Codeberg; a limited provider's queued repositories remain saved while available providers continue. Public APIs can still impose their own quotas, so the system backs off rather than bypassing them.
7. With no GitHub token, pending queue work is polled every 30 seconds. Public-provider discovery runs every five minutes by default, subject to queue depth and per-provider cooldown. When the repository queue is empty, the scheduler wakes at the discovery cadence (the earlier 15-minute idle sleep has been removed). `PIKA_LEARNING_INTERVAL_MINUTES` remains an upper bound for the idle scheduler wait. This is continuous resumable work, not an unbounded tight loop.

## Skill generation and execution
- `services/skill_compiler.js` writes reviewed deterministic skill templates into `data/generated_skills/`.
- Seven reviewed templates cover JavaScript AST analysis, syntax validation, code-evolution review, continual-learning analysis, repository research, static performance review and Python structural analysis.
- The code in public repositories is never embedded into executable skill files.
- Use code fences in PIKA chat with requests such as `analyze this code`, `validate this code`, `review performance`, or `analyze this Python code`; the router dispatches them to the compiled skill modules.
- Use `run skill research_continual_learning` to analyse recent local learning records.
- Generated modules stay in the device's data directory and are recreated from the reviewed compiler templates when needed.


## Autonomous skill synthesis (new)
- `services/skill_synthesizer.js` detects capability gaps from the current repository batch and proposes task-specific skills from a small reviewed recipe catalogue.
- Each candidate is written to a temporary module, loaded and run against a fixed self-test fixture. A candidate that fails is rejected and is not registered.
- Passing skills are registered with `created_by=pika-autonomous-skill-synthesizer`, source evidence (repository, file and hash), version and self-test status; PIKA then runs the new skill against the matching source in the same cycle.
- Synthesis recipes currently cover Python API surface mapping, JavaScript async-flow mapping, test-surface mapping, API route mapping, static security-surface signals, import/dependency mapping and environment-configuration access mapping. Each has a capability-specific self-test before registration.
- This is genuine autonomous candidate selection, module generation, self-testing, registration and immediate use, but it is not unrestricted invention of arbitrary algorithms. Repository code remains untrusted input and is never copied into or executed as a skill.
- New terminal events: `[SKILL-SYNTH] CREATED/REJECTED`. Cycle reports include `skills_created`.


## Terminal observability and skill quality metrics
- Terminal output uses category colours: cyan for scheduler/cycles, blue for GitHub discovery, magenta for repository/queue work, grey for file scans, green for successful skill use and skill creation, red for execution failures, orange for invalid-source/validation issues, purple for checkpoints and memory, and white for per-skill metrics.
- The colour legend is printed when the scheduler starts. `NO_COLOR=1` disables ANSI colours.
- `data/repo_learning.log` remains plain text without ANSI escape codes so it can be searched, parsed and tailed safely.
- Skill failures, invalid source files, empty source files and oversized files are separate outcomes so skipped or rejected input does not inflate skill failure rates.
- Each completed cycle includes `skill_metrics` grouped by skill: run count, successful executions, failed executions, invalid source count, average duration in milliseconds and execution success rate. Every cycle also runs a separate sequential capability health check for every compiled registered skill and records it in `data/skill_health.jsonl`.
- The terminal prints a separate `[SKILL-METRICS]` line for each skill and `[SKILL-HEALTH]` for the sequential self-test of every compiled registered skill. `[CYCLE-DONE]` reports overall files, skills, creations, failures, validation issues, health results, queue size and duration.
- Invalid source detected by the validator is counted separately from a skill execution failure: a validator can run successfully and correctly report invalid source.

## Public source providers and quotas
- GitHub: repository search/tree and raw source files. `GITHUB_TOKEN` is optional and is sent only to `api.github.com`; it is never forwarded to other hosts.
- GitLab.com: public project search, repository tree and raw file endpoints. Public projects do not require a personal token.
- Hugging Face Hub: public models, Spaces and datasets are searched in rotation. Repository trees are read through the Hub API and text sources through `resolve` URLs. Public repositories do not require an HF token.
- Codeberg/Forgejo: public repository search, Git trees and raw file endpoints. The adapter uses the Forgejo-compatible public API.
- The provider list is configurable with `PIKA_PUBLIC_CODE_SOURCES=github,gitlab,huggingface,codeberg`. `PIKA_PROVIDER_DISCOVERY_MINUTES=5` controls the discovery cadence; minimum is three minutes.
- Public APIs are not unlimited. When one responds with 403/429 rate limiting, PIKA stores that provider's cooldown and exponential backoff (up to one hour), retains queued repositories and continues with other providers. If every configured provider is limited, it waits and resumes later. PIKA does not use rotating proxies or try to evade provider limits.
- This offline learning pipeline does not consume LLM prompt tokens. Optional provider credentials affect only the provider that owns them; the current public adapters work without Hugging Face or GitLab credentials. Provider searches use provider-specific short terms and rotate their own search cursors.

## Evolution safety
- Learning, queue updates, skill compilation and skill execution require no owner approval.
- Arbitrary downloaded code execution and automatic core source overwrites remain disabled.
- Core changes must be validated, backed up and reversible. This stops a malformed or hostile public repository from corrupting the live Termux installation.

## Termux

On an older checkout with local edits, bootstrap the safe sync script without overwriting the existing working tree:

```sh
cd ~/Artificial-Intelligence/PIKA_OMNI_CORE
curl -fsSL https://raw.githubusercontent.com/ankitucr/Artificial-Intelligence/pika-omni-offline-evolution/PIKA_OMNI_CORE/termux-safe-sync.sh -o "$TMPDIR/pika-safe-sync.sh"
PIKA_CORE_DIR="$PWD" bash "$TMPDIR/pika-safe-sync.sh"
npm start
```

The safe sync script backs up local modified/untracked files to a Git stash, fast-forwards the selected branch, restores the device-local `pika/data/learning_engine.json` state when present in that stash, and then runs the offline module and test checks. The previous `package-lock.json` edit remains in the stash; the branch's tested lockfile is used. Do not blindly run `git stash pop`.

Check live learning state:
```sh
curl http://127.0.0.1:3000/api/learning-status
tail -f data/repo_learning.log
```

Set a longer learning interval or batch sizes in `.env`, for example:
```sh
PIKA_LEARNING_INTERVAL_MINUTES=15
PIKA_LEARNING_REPOS_PER_CYCLE=2
PIKA_LEARNING_FILES_PER_REPO=6
PIKA_LEARNING_VERBOSE=1
```


## Continuous Study → Skill → Use Loop

The background scheduler runs a complete loop rather than only indexing repositories:
1. Search configured public code providers on a separate provider-discovery cadence: GitHub, GitLab, Hugging Face (models/Spaces/datasets) and Codeberg/Forgejo.
2. Process the persistent cross-provider repository queue in small batches and inspect relevant JavaScript/Python source as data. Per-provider rate-limit cooldowns never discard queued work.
3. Update skill examples and learned source-pattern records with repository, file, source hash and tags.
4. Compile the reviewed local skill templates and create new evidence-matched modules from reviewed recipes.
5. Execute every matching skill sequentially against the inspected source (JavaScript: AST, syntax validation and static performance; Python: function/class/import structure). Also run continual-learning concept extraction and repository-research against the growing local index for each studied batch. When a previously indexed source file changes, run code-evolution comparison against its bounded local snapshot.
6. Append each execution result, duration, source repository and file to `data/skill_usage.jsonl`; append compact learned pattern records to `data/learned_patterns.json`; retain up to 100 bounded source snapshots in `data/source_snapshots.json` for revision comparisons.
7. Continue processing pending queue work. With no GitHub token, the queue poll is deliberately slower (120 seconds) to respect unauthenticated API limits; with a token it polls every 10 seconds. When idle, it waits for the configured interval.

### Observability endpoints
- `GET /api/learning-dashboard`: one view of loop state, queue, skill counters, recent uses and learned patterns.
- `GET /api/learning-observer`: detailed observer showing repository/provider totals, saved snapshots, per-skill source examples, real executions, separate health-check results, top concepts and latest cycle report. Use this endpoint to distinguish real source usage from fixture-based health checks.
- `GET /api/learning-logs?limit=60`: chronological console-style learning log lines, newest first.
- `GET /api/skills`: each skill's capability, compiled state, learned examples and execution count.
- `GET /api/skill-usage?limit=60`: per-run execution records and source references.

Terminal logs include `[SOURCE-SEARCH]`, `[SOURCE-COOLDOWN]`, `[REPO]`, `[FILE]`, `[FILE-SKIP]`, `[SKILL-USE]`, `[SKILL-SYNTH]`, `[SKILL-MAINTENANCE]`, `[SKILL-HEALTH]`, `[SKILL-METRICS]`, `[CHECKPOINT]` and `[LOOP-NEXT]` events. Discovery uses short provider-specific search terms so broad multi-word phrases do not leave GitLab/Hugging Face queries empty. Provider and license attribution are retained with source evidence.

Safety boundary: source fetched from public repositories is never executed. It is parsed as data; only PIKA's reviewed local templates execute. The Python structural scanner is not a full Python parser or syntax validator. Skill runs are deterministic inspections, not proof that third-party code is correct or safe.

## Skill dispatch, ESM parsing and failure observability
- Python API-surface synthesis is restricted to `.py` findings that expose at least two discovered functions/classes. It cannot be dispatched to JavaScript test files.
- JavaScript AST, syntax-validation, static-performance and async-flow skills receive the source filename. `.mjs` inputs are parsed as ECMAScript modules, including import/export and top-level await; other JS extensions retain unambiguous parsing.
- Synthesized skill self-tests validate capability-specific output, not merely a truthy result: Python symbol discovery, ESM async/await discovery, or test/assertion discovery.
- Existing synthesized modules carry a recipe version. At the start of each learning cycle, PIKA self-tests and upgrades stale modules atomically, preserving usage counts and source examples; this also runs when the repository queue is empty.
- Every synthesized execution records elapsed time, file, repository, result and error in the JSONL usage log.
- Failed skill runs are accumulated under `last_report.skill_failures`, logged as `[SKILL-FAILURE]`, and cause cycle status `completed_with_warnings`. They remain separate from repository/network errors.
- Invalid JavaScript is sent to the syntax validator without also counting AST and performance parse failures. Empty source files and oversized source files are marked as skipped, not failed skill executions.


## Skill reuse loop (guided discovery and skill composition)
- **Skill-guided discovery** (`services/skill_guidance.js`): every second provider-discovery run searches for what PIKA's own skills need instead of the fixed rotation. Priority: capabilities PIKA can build but has no evidence for, skills with at least five runs and under 80% success, the least-used skills, then concepts that recur in `data/learned_patterns.json`. Recently used guided terms are not repeated. The built-in term rotation is not advanced by a guided run. Logged as `[SKILL-GUIDED]`; state keys: `discovery_count`, `guided_recent`, `last_guided`.
- **Skill composition** (`services/skill_composer.js`): new skills are built out of earlier skills. A composite is created only when every constituent exists, has run at least twice, and its latest run succeeded; it then needs matching source evidence and a capability-specific self-test. Composites contain no repository code: they call the reviewed sibling modules and merge structured output. Current composites: `composite_code_risk_profile` (security + dependency + configuration) and `composite_service_blueprint` (API contract + dependency + configuration). Registered with `created_by=pika-skill-composer` and `composed_from`; logged as `[SKILL-COMPOSE]`; included in the sequential health check. An existing composite is reused, never recreated.
- This is still a reviewed catalogue, not unrestricted invention: PIKA decides when to build a composite and uses it, but the set of possible composites is fixed in code.

## Fixes in this change
- Hugging Face tree and file URLs used the repository's last-modified timestamp as a git revision when the search response carried no commit id, which returned HTTP 404 for every queued Hugging Face repository and stalled the queue. A revision is now used only if it is a 40-character commit id; otherwise the default branch is used.
- `npm run test:offline` previously wrote to the live `data/` folder, including `skills_registry.json` and `generated_skills/`. Tests now run against a temporary folder selected with `PIKA_DATA_DIR` (also honoured by the services). Live data is not touched by tests.

## Learning governor (stall control, honest replay, fast drop)
Found in a real Termux run (cycles 564 to 2518). The loop did learn in bursts (indexed records grew from 486 to 920), but while Hugging Face entries failing with HTTP 404 sat at the front of the queue it studied nothing for long stretches yet kept cycling every 30 seconds (cycles 2507 to 2518); it recovered only after those entries were dropped and the GitHub entries behind them were reached. Separately, maintenance replay re-ran the same ~100 stored snapshots through the same skills about 150 times. `services/learning_governor.js` fixes this:
- **Stall backoff:** after 5 cycles in a row with no new studied files, no new repository and no created skill, the wait doubles per further stalled cycle, capped at 15 minutes (`[STALL]` log line, `no_progress_cycles` in the cycle report and state). Any progress resets it.
- **Replay is a regression check, not learning:** one full replay pass per skill-code fingerprint (skill id, version, recipe version). A new skill or a version change triggers one new pass; otherwise replay stops. Replay no longer raises a skill's `uses` or `last_used_at` (counted in `replay_runs` instead); `last_result` is still updated so a regression stays visible. Replayed usage rows carry `replay:true` and are ignored by skill guidance.
- **Permanent errors are not retried:** HTTP 404, 410 and 451 drop the repository at once instead of after three attempts. Dropped repositories are not marked as seen, so they can be rediscovered.
- Note: `uses` values recorded before this change include replay runs and are not corrected retroactively.
