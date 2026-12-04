# DocuChat

Ask questions about a PDF and get answers that show the page they came from. Everything runs on your machine: the app, the database, and the models.

![Uploading the European Convention on Human Rights and asking how long judges are elected for; the answer cites page 10](docs/demo-en.gif)

**Measured, not guessed:** on 30 test questions in English and Greek, search ranks the page that answers the question first 83% of the time, and includes it in the top 5 in 93% of cases. Method and results: [`eval/RESULTS.md`](eval/RESULTS.md).

### Works in Greek too

The same question asked about the Greek text of the Convention ("For how many years are judges elected?"). The answer, "nine years, not re-eligible", cites page 11.

![The same question in Greek about the Greek text of the Convention; the answer cites page 11](docs/demo-el.gif)

## Overview

DocuChat extracts a document's text in the browser, splits it into overlapping chunks, embeds each chunk with `bge-m3` through [Ollama](https://ollama.com), and stores the vectors in Postgres with [pgvector](https://github.com/pgvector/pgvector). To answer, the chat model searches the document itself through a tool: it writes its own search queries (turning follow-ups like "and how long?" into complete questions), can search up to three times, and answers from what it found only — citing pages as it goes. Models without tool support fall back to a single search on the question.

No cloud provider, no API keys, no data leaving the machine.

## How it works

```
indexing        PDF → text per page → 200-word chunks → bge-m3 → chunks table
question        chat model → searchDocument(query) → bge-m3 → 5 nearest chunks → (search again?) → streamed answer
```

- Chunks never cross page boundaries, so every excerpt can be cited.
- The question and the chunks must be embedded by the same model; `bge-m3` outputs 1024 dimensions.
- Answers are instructed to stay inside the retrieved excerpts and to say so when the document does not contain the answer.
- The chat shows each search as it happens ("Searched: *query* · pages 6, 7"). Before/after results: [`eval/RESULTS.md`](eval/RESULTS.md#agentic-retrieval-2026-12-04).

## Stack

| Layer | Choice |
|---|---|
| Framework | Next.js 16 (App Router), React 19, TypeScript |
| UI | Tailwind CSS v4, shadcn components |
| PDF | `react-pdf` / `pdfjs-dist` for preview and text extraction |
| Models | AI SDK (`streamText`, `embedMany`), `@ai-sdk/react` (`useChat`), `ollama-ai-provider-v2` |
| Embeddings | `bge-m3` (1024 dims, English + Greek) |
| Database | Postgres 17 + pgvector, Drizzle ORM and migrations |

## Requirements

- Node.js 20+ and pnpm
- Docker (for Postgres)
- [Ollama](https://ollama.com/download) running on the host

Pull the embedding model and at least one chat model:

```bash
ollama pull bge-m3
ollama pull gemma3:4b        # or any model with the "completion" capability
```

Small models work, but expect weaker instruction-following. 8B and up give noticeably better Greek and more reliable page citations.

## Setup

```bash
git clone git@github.com:joackimgr/DocuChat.git
cd DocuChat

pnpm install

cp .env.example .env        # change the password if you like
docker compose up -d

# one time per database: the image ships pgvector but does not enable it
docker compose exec db psql -U docuchat -d docuchat -c 'create extension if not exists vector'

pnpm exec drizzle-kit migrate
pnpm dev
```

Open <http://localhost:3000>.

### Run the app itself in Docker

```bash
docker compose up -d db

docker compose exec db psql -U docuchat -d docuchat -c 'create extension if not exists vector'
pnpm exec drizzle-kit migrate   # runs on the host, writes to the published db port

docker compose --profile app up -d --build
```

The app is built from `Dockerfile` (Next.js standalone output, ~300 MB image) and served on port 3000. Compose points it at the database by service name and at Ollama through `host.docker.internal`, so **Ollama must still run on the host** — a container cannot reach yours otherwise.

Two variables, because the same name means different things in each context:

| Variable | Used by | Default |
|---|---|---|
| `OLLAMA_BASE_URL` | `pnpm dev` on your machine | `http://localhost:11434` |
| `OLLAMA_BASE_URL_CONTAINER` | the `app` container | `http://host.docker.internal:11434` |

Setting `OLLAMA_BASE_URL=http://localhost:11434` in `.env` for local development is normal — it must **not** be reused by the container, which is why the container reads its own variable.

Migrations are not bundled in the runtime image, which is why the migrate step stays on the host. If that bothers you, the fix is a one-shot `migrate` service in compose.

### Environment

`.env` is shared by Compose and the app:

```bash
POSTGRES_USER=docuchat
POSTGRES_PASSWORD=change-me
POSTGRES_DB=docuchat
DATABASE_URL=postgresql://docuchat:change-me@localhost:5432/docuchat
```

## Using it

1. Drop a PDF onto the page.
2. Press **Chat with PDF**, pick a model, press **Finish**. The modal shows progress while the chunks are embedded and stored.
3. You land on `/chat`. Ask a question. The answer streams in and names the page it came from.
4. Switch models from the dropdown under the transcript at any time — it applies to your next question, and the conversation is kept.

5. If you close the tab and come back, the home page offers **"Continue chatting with it"** for the document still in the database.

Opening `/chat?docId=…&name=…` directly works too, which is useful for testing with an already-indexed document. Without a `model` parameter the first installed model is selected and can be changed from the dropdown.

### One document at a time

The app stores exactly one indexed document:

- Indexing a PDF deletes any previously stored one.
- **New PDF** deletes the current document before returning home.
- Closing the tab keeps it, so you can continue later.

Nothing accumulates, and there is no cleanup job to run.

## Limits

- **Single user.** There is no authentication. Run it on your own machine; do not expose it.
- **One embedding model per database.** The column is `vector(1024)`. Changing the embedding model means dropping the index, altering the column, and re-indexing every document.
- **Indexing happens in the browser.** Keep the tab open until it finishes. Measured on a CPU-only PC: about 0.16 s per 200-word chunk, so a 40-page PDF (~90 chunks) takes about 15 seconds.
- **The transcript is not persisted.** The `conversations` table exists but is not written yet. Reloading or resuming a document gives you the PDF back, not the previous questions.
- **Similarity scores are not calibrated.** `1 - cosine distance` on `bge-m3` topped out near 0.49 on a real Greek document; a 0.5 cutoff would return nothing. There is no cutoff today.
- **Text extraction is best-effort.** Some PDFs produce odd spacing, especially Greek, which slightly hurts retrieval quality.

## Project status

Working end to end: upload, index, retrieve, stream a grounded answer, switch models mid-conversation, resume a stored document.

Next: persist conversations in the `conversations` table and reload them on `/chat`. Route-level details and the working conventions live in [`AGENTS.md`](./AGENTS.md).

## License

MIT — see [LICENSE](./LICENSE).
