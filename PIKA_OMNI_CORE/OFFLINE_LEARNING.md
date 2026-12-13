# PIKA Omni Core: Offline Learning Edition

This branch changes the active PIKA runtime to an LLM-free architecture. The application does not call Ollama, Groq, SambaNova, OpenAI, or another model endpoint.

## Runtime flow

1. `server.js` keeps the existing Express and Socket.IO application.
2. `core/router.js` is now a compatibility entrypoint for `core/offline_router.js`.
3. The router checks deterministic intent parsing, PIKA's local self-knowledge store, local memory, and learned skills.
4. Unresolved questions use public web retrieval (DuckDuckGo result snippets and Wikipedia summaries). PIKA returns source links rather than inventing a model-generated answer.
5. `services/code_learning_loop.js` studies PIKA's evolution modules and a rotating set of public GitHub repositories.
6. `services/skill_runtime.js` ranks learned skill manifests and runs only built-in, reviewed local handlers.
7. `core/train_nlp.js` trains Bayes and Logistic intent classifiers locally from labelled examples and interaction data.

## Continuous learning

The existing server boot sequence starts the evolution scheduler. It runs an initial cycle, then repeats every 15 minutes by default. Each cycle:

- Updates the local semantic vocabulary from `data/pending_learning.json`.
- Reads a bounded number of evolution/learning source files from the configured public repositories.
- Deduplicates source files using Git blob SHA values.
- Extracts function names, classes, imports and structural patterns.
- Creates or updates versioned JSON skill manifests under `skills/learned/`.
- Records source provenance in `data/public_code_index.jsonl`.

No owner approval is required for collecting public source metadata, updating the local index, or creating declarative skills. The scheduler is bounded and has a single-writer lock.

## How skills are used

A learned skill is a structured workflow, not copied executable code. Skills map to the built-in handlers in `services/skill_runtime.js`: source structure analysis, mutation-risk review, UI performance audit, learning-pipeline inspection, repository-index search, and regression-plan generation.

The fetched public source is treated as untrusted data. PIKA does not `require`, `eval`, import, or execute downloaded repository files.

## Automatic source mutation

Unrestricted AI-generated source mutation has been disabled because there is no LLM in this build. The offline evolution loop learns code patterns and automatically registers skills, but it does not overwrite live core modules with arbitrary public code. This preserves continuous learning without turning an internet crawler into a privileged code-execution mechanism.

## Public repository sources

Edit `data/public_repo_sources.json` to add or remove repositories and discovery queries. The initial rotation covers:

- `microsoft/autogen`
- `langchain-ai/langgraph`
- `Significant-Gravitas/AutoGPT`
- `All-Hands-AI/OpenHands`
- `crewAIInc/crewAI`
- `microsoft/semantic-kernel`

The optional `GITHUB_TOKEN` environment variable can raise GitHub API rate limits. No model API keys are required.

## Commands

Run these from `PIKA_OMNI_CORE/`:

```bash
npm install
npm run offline-test
npm run learn-code
npm run evolve
npm start
```

The live server starts the combined semantic and code-learning scheduler automatically. Default schedule: every 15 minutes.

## Data locations

- `data/code_learning_state.json`: cycle cursor and last-run metrics.
- `data/public_code_index.jsonl`: indexed source provenance and extracted symbols.
- `data/public_repo_sources.json`: repository configuration.
- `skills/learned/*.json`: declarative skill manifests.
- `data/semantic_config.json`: locally updated vocabulary weights.

## Capability boundary

This runtime has retrieval, deterministic tools, locally trained intent classification, and reusable static code-analysis skills. It does not have open-ended generative reasoning. For questions where local memory and public sources do not provide evidence, it reports that evidence is missing rather than fabricating an answer.
