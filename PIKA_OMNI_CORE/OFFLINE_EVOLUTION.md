# PIKA Omni Core: Model-Free Evolution

## Runtime contract
- No cloud LLM, local LLM, Ollama, Groq, SambaNova, OpenAI SDK or Whisper model is used by the active Omni Core runtime.
- Answers use deterministic intent parsing, local memory retrieval, learned skill metadata and public factual search (DuckDuckGo/Wikipedia).
- Public repository learning uses GitHub's unauthenticated public API. It is rate-limited by GitHub and therefore runs on a six-hour cadence by default.
- Source repositories are treated as untrusted data. PIKA parses/indexes source structure and records links, hashes, function names and capability tags. It does not execute or blindly copy third-party code.

## Learning loop
1. Search public repositories for code evolution, continual learning, AST/static analysis, validation and performance patterns.
2. Inspect a bounded number of relevant source files with Acorn (JavaScript) and lightweight text metadata for other languages.
3. Compile findings into `data/skills_registry.json`; keep provenance URLs, hashes and function metadata.
4. The skill runtime exposes deterministic local actions (AST inspection, syntax validation, repository study and research-pattern lookup).
5. Semantic learning updates `semantic_config.json`; training data can build local Bayes/Logistic intent classifiers without synthetic model calls.

## Evolution safety
- Learning and skill catalog updates require no owner approval.
- Arbitrary generated source mutation is disabled because there is no code-generation model and public code is untrusted.
- Core source edits must be staged by a developer, validated, backed up and reversible. This prevents a bad downloaded pattern from corrupting the live Termux installation.

## Termux
```sh
pkg update && pkg upgrade
pkg install nodejs-lts git
cd ~/Artificial-Intelligence/PIKA_OMNI_CORE
npm install
npm run learn:repos
npm run check:offline
npm start
```

Run `npm run learn:repos` whenever you want an immediate study cycle. The server also starts the background loop at boot (six-hour interval). Data and skill registry are stored under `data/`.
