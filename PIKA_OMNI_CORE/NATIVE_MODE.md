# PIKA Omni Core: Native Mode

This branch replaces cloud/local LLM inference in the active Omni Core runtime with deterministic native processing.

## Runtime path
- `core/router.js`: task classification, local memory retrieval, device sensors, public web/Wikipedia retrieval, dataset and conversation logging.
- `core/native_reasoner.js`: token-based routing and evidence ranking.
- `services/public_code_learner.js`: periodic GitHub public repository discovery, source-file inspection and source-derived skill recipes.
- `services/native_skill_registry.js`: persistent reusable skill recipes and safe code-pattern references.
- `services/autonomous_mutator.js`: starts the unattended public-code learning loop.
- `core/evolution_engine.js`: deterministic semantic learning from the pending queue.

## Learning cycle
Discover public repository -> inspect bounded source files -> reject obvious secret-bearing files -> extract headings, implementation excerpts and trigger terms -> persist a skill recipe -> retrieve relevant skills during later tasks.

Downloaded source is treated as untrusted reference material. PIKA does not evaluate or execute remote code. A skill becomes available without owner approval, while changes to the running core remain protected from arbitrary remote source execution.

## No-LLM boundary
The active router and evolution scheduler do not import Groq/OpenAI SDKs. Ambient cloud transcription has been disabled. Web and Wikipedia retrieval return source-backed snippets; native reasoning ranks and formats evidence without a generative model.

## UI performance
The main chat view reduces expensive mobile blur/animation effects, respects reduced-motion preferences and caps rendered chat messages at 80 per session.

## Run
```sh
npm install
npm test
npm start
```

GitHub public API limits apply to unauthenticated repository discovery. The learner backs off naturally on request failures and retries on its next scheduled cycle.
