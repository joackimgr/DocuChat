# Agentic Retrieval Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** The chat model searches the PDF itself through a `searchDocument` tool, as often as it needs (up to 3 searches), and the chat shows each search.

**Architecture:** `/api/chat` gives `streamText` one tool that wraps `findRelevantChunks` for the current `docId`, with a 4-step limit and the last step forced to answer. Models without the Ollama `tools` capability keep today's single-search path. `ChatPanel` renders tool parts as "Searching: …" lines.

**Tech Stack:** Next.js 16 route handlers, AI SDK 7 (`streamText`, `tool`, `isStepCount`, `prepareStep`, `isToolUIPart`), `zod` 4, Ollama.

**Spec:** `docs/superpowers/specs/2026-12-04-agentic-rag-design.md`

## Global Constraints

- Embedding model stays `bge-m3`; `findRelevantChunks` is reused unchanged.
- `docId` reaches the tool from the request body by closure; it is never a tool input.
- Step limit: `isStepCount(4)` — up to 3 searches plus the answer.
- Answers use only search results, cite pages as `(page N)`, and answer in the question's language.
- No LangGraph, no second tool, no new test framework. The repo has no test runner; checks are `tsx` one-liners, `tsc`, `lint`, and the browser.
- Work on branch `feat/agentic-retrieval`. Joackim writes the code; Claude reviews each task before the next.

## Review Focus

1. **The model answers without searching.** Expected: the prompt says to always search first; Task 4 checks for it on a plain question.
2. **The 4th step is another tool call.** Expected: still a text answer, not an empty bubble. Task 2 forces `toolChoice: 'none'` on the last step.
3. **Switching from a tool model to a non-tool model mid-chat.** The history then has tool parts the non-tool model can't take. Expected: the fallback strips them and the chat continues. Task 2 handles it, Task 4 checks it.
4. **Ollama's `/api/show` fails or the model name is unknown.** Expected: treated as "no tools" and goes to the fallback, never a 500. Task 1's check covers it.
5. **Greek follow-up question.** Expected: Greek search query and a Greek answer with pages. Task 4 includes one.

---

### Task 1: Tool and capability check

**Files:**
- Create: `lib/search-tool.ts`
- Modify: `lib/ollama.ts` (add one function)
- Modify: `package.json` (add `zod` as a dependency)

**Interfaces:**
- Produces: `createSearchTool(docId: string)` → an AI SDK `tool` with input `{ query: string }` (zod, `.min(1)`, with a `.describe()` telling the model to write a complete, standalone query in the document's language) and output `Array<{ page: number; text: string }>`, i.e. `findRelevantChunks(query, docId)` without `similarity`.
- Produces: `modelSupportsTools(model: string): Promise<boolean>` in `lib/ollama.ts`. POST `${OLLAMA_API}/show` `{ model }`; `true` only if the response is OK and `capabilities` includes `"tools"`. Any error or non-OK response gives `false`.

- [ ] **Step 1:** `git switch -c feat/agentic-retrieval`, then `pnpm add zod`.
- [ ] **Step 2:** Write `modelSupportsTools` and `createSearchTool`.
- [ ] **Step 3: Check the capability helper** (Ollama running)

Run: `pnpm exec tsx -e "import('./lib/ollama').then(async m => console.log(await m.modelSupportsTools('gemma4:e4b'), await m.modelSupportsTools('bge-m3'), await m.modelSupportsTools('no-such-model')))"`
Expected: `true false false`

- [ ] **Step 4: Check the tool** (db running, a document indexed; get its id from `GET /api/documents`)

Run: `pnpm exec tsx -e "import('./lib/search-tool').then(async m => { const r = await m.createSearchTool('<docId>').execute({ query: 'length of detention' }, { toolCallId: 't', messages: [] }); console.log(r.length, r.map(c => c.page)) })"`
Expected: `5` and five page numbers. (If `execute`'s second argument type differs in v7, adjust to what `tsc` asks for; it's a check, not product code.)

- [ ] **Step 5:** `pnpm exec tsc --noEmit` passes. Commit: `Add searchDocument tool and Ollama tools-capability check`.

### Task 2: Agentic chat route with fallback

**Files:**
- Modify: `app/api/chat/route.ts`

**Interfaces:**
- Consumes: `createSearchTool(docId)`, `modelSupportsTools(model)` from Task 1.
- Produces: the same request and response contract as today (`{ messages, docId, model }` → UI message stream). Assistant messages may now contain parts of type `tool-searchDocument`.

- [ ] **Step 1:** Keep the existing validation. Then branch on `await modelSupportsTools(model)`.
- [ ] **Step 2: Agentic path.** `streamText({ model: ollama.chat(model), system: AGENT_PROMPT, messages: await convertToModelMessages(messages), tools: { searchDocument: createSearchTool(docId) }, stopWhen: isStepCount(4), prepareStep: ({ stepNumber }) => stepNumber === 3 ? { toolChoice: 'none' } : undefined })`. `AGENT_PROMPT` keeps today's rules minus the excerpts, plus:
  - always call `searchDocument` before answering anything about the document;
  - turn follow-ups into complete, standalone queries;
  - search again with different words if the results don't answer it;
  - cite only pages that appeared in the results.
  Ollama itself has no `tool_choice` setting, so check how `ollama-ai-provider-v2` handles `'none'`. If it just ignores it, return `{ activeTools: [] }` on step 3 instead. Either way the goal is that the 4th step can't call a tool.
- [ ] **Step 3: Fallback path.** Today's code, unchanged, except the messages passed to `convertToModelMessages` keep only `text` parts (drop `tool-*` and `step-start` parts) so a mid-chat switch to a non-tool model works. Keep the 404 when the single search finds nothing.
- [ ] **Step 4: Check** (dev server, db, a document indexed)

Run in PowerShell, with a UTF-8 JSON body file holding one user message `"How long can someone be detained before seeing a judge?"`, `docId`, `model: "gemma4:e4b"`:
`curl.exe -s -N -X POST http://localhost:3000/api/chat -H "Content-Type: application/json" --data-binary "@body.json"`
Expected: the stream contains a `tool-input-available` event with a `query`, then a `tool-output-available` event with pages, then `text-delta` events that cite a page.

- [ ] **Step 5:** `tsc` and `pnpm lint` pass. Commit: `Let the chat model search the document through a tool`.

### Task 3: Show searches in the chat

**Files:**
- Modify: `app/ChatPanel.tsx`

**Interfaces:**
- Consumes: `tool-searchDocument` parts from Task 2: `state` is `input-streaming | input-available | output-available | output-error`, `input.query`, and `output: Array<{ page; text }>`.

- [ ] **Step 1:** In the assistant bubble, before the Markdown, render each tool part (`isToolUIPart`) as one muted line:
  - while running: "Searching: *{query}*"
  - when done: "Searched: *{query}* · pages {unique pages, ascending, comma-separated}"
  - on error: "Search failed"
  Keep the Markdown for the text parts as now.
- [ ] **Step 2:** Show the answer bubble's Markdown box only when the message has text, so a message that so far only has a search doesn't show an empty box.
- [ ] **Step 3: Check in the browser.** Ask the Task 2 question. Expected: "Searching: …" appears, turns into "Searched: … · pages …", then the answer streams below it. With a non-tool model selected, it behaves as today.
- [ ] **Step 4:** `tsc` and `pnpm lint` pass. Commit: `Show the model's searches in the chat`.

### Task 4: Before/after check, docs, PR

**Files:**
- Modify: `eval/RESULTS.md` (new section "Agentic retrieval")
- Modify: `AGENTS.md` (API behaviour for `/api/chat`, architecture notes for ChatPanel, Planned work)
- Modify: `README.md` (pipeline line and "How it works")

- [ ] **Step 1:** Joackim writes about 10 questions on `echr-en.pdf` and `echr-el.pdf`:
  - 2 plain questions;
  - 3 follow-ups that need the previous question, at least one in Greek;
  - 2 comparisons that need two articles;
  - 1 question about something not in the document;
  - 1 run with a model without tool support;
  - 1 chat that switches from `gemma4:e4b` to a non-tool model mid-way.
- [ ] **Step 2:** Run each on `main` (old) and on the branch (new). For each, note whether the answer is correct, which pages were cited, how many searches there were, and roughly how many seconds it took. Never run the retrieval eval during this — it deletes the document you are chatting with.
- [ ] **Step 3:** Write the table and 3–5 honest findings into `eval/RESULTS.md`. Include where the old version was better and the speed cost.
- [ ] **Step 4:** Update `AGENTS.md` and `README.md` to describe the tool loop and the fallback.
- [ ] **Step 5:** Commit `Document agentic retrieval and before/after results`, push, open the PR.
