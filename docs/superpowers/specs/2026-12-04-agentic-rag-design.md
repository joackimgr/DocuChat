# Agentic retrieval for DocuChat — design

Date: 2026-12-04. Size: small change.

## Intent

Today `/api/chat` runs one fixed search on the latest user message, then answers. Follow-up questions ("and how long can they hold me?") search without their context, and questions that need two parts of the document get one search. Make the chat model the one who decides what to search and how often, using tool calling, the same pattern Joackim already builds at work. DocuChat should be able to honestly call itself agentic RAG.

## Goals

- The chat model gets a `searchDocument` tool and calls it as often as it needs, within a step limit, before answering.
- Answers still use only what the searches returned and still cite pages.
- The chat shows each search as it happens ("Searching: …"), instead of an empty answer bubble.
- Models that do not support tools keep working through today's single search.

## Non-goals

- `readPage(n)` or any second tool (approach C) — a later step once this works.
- LangGraph, multi-agent setups, planners. One tool in the AI SDK loop is enough for one document.
- An automated answer-quality eval.

## Anti-goals

- The model answering from its own knowledge because it skipped the tool. That is worse than today's pipeline, even if it looks agentic.
- Making a model without tool support unusable.

## Approaches considered

- **A. Search as a tool, model loops (picked).** `streamText` with `tools: { searchDocument }` and `stopWhen: isStepCount(n)`. Real agentic behaviour; costs one model call per search on a CPU-only machine; small models may skip the tool.
- **B. Fixed rewrite step.** One extra call rewrites the question into a standalone query, then the current single search. Cheaper and predictable, fixes follow-ups, but cannot search twice and is not agentic. Rejected for that reason.
- **C. A plus `readPage(n)`.** Deferred, see non-goals.

Picked by Joackim on 2026-12-04.

## Design

**Tool** (`app/api/chat/route.ts`, or `lib/` if it grows): `searchDocument({ query: string })`. `docId` comes from the request body via closure, never from the model. Runs `findRelevantChunks(query, docId)` and returns `[{ page, text }]`. Input schema with `zod` (to be added as a direct dependency; it is currently only a transitive one).

**Loop**: `streamText({ model, system, messages, tools, stopWhen: isStepCount(4) })`. In AI SDK v7 the helper is `isStepCount`; `stepCountIs` from older tutorials is still exported as an alias. *Claude's call: 4 steps = up to 3 searches plus the answer; enough for a comparison, bounded on CPU.*

**System prompt**: no pre-fetched excerpts. Rules: always search before answering about the document; rewrite follow-ups into a complete query; search again if the results do not answer it; use only search results; cite pages; same language as the question; say so plainly if the document does not contain it.

**Fallback**: the route checks whether the selected model has the `tools` capability (same Ollama `/api/show` data `/api/ollama/models` already reads). Without it, run today's single-search path unchanged. *Claude's call: checked on the server, not trusted from the client.*

**UI** (`app/ChatPanel.tsx`): assistant messages render tool parts as a small muted line, "Searching: *query*", then "Found pages 6, 7" once output arrives, followed by the answer text. The "Reading the document…" indicator stays for the `submitted` state. *Claude's call on wording and look.*

**Conversation history**: tool calls and results stay in the message history (`convertToModelMessages` handles them), so a follow-up can see what was searched before.

## Verification

- Manual: one plain question, one follow-up that only makes sense with context, one comparison that needs two searches, one off-document question, one question with a model without tool support. Run each on the old and new code and note which answers improved. *Claude's call: about 10 questions on the ECHR PDF, written by Joackim, results noted in `eval/RESULTS.md`.*
- `pnpm exec tsc --noEmit` and `pnpm lint` pass.

## Left to the builder

File layout for the tool, exact prompt wording, how the tool part is typed in the UI.
