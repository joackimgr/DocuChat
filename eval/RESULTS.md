# Retrieval evaluation results

**Question:** for a question about a PDF, does search return the page that answers it?

- **Documents:** the European Convention on Human Rights, official English (34 pages) and Greek (39 pages) texts from the European Court of Human Rights (`eval/docs/`).
- **Questions:** 15 per language, the same questions in both, written in plain language rather than copied from the text, each with the page(s) that answer it (`eval/questions.jsonl`).
- **Pipeline under test:** the app's own `/api/embeddings` and `/api/search`. Embeddings are `bge-m3`, results are top 5 by cosine similarity, and chunks never cross page boundaries.
- **Metrics:**
  - **hit@1:** the right page ranked first.
  - **hit@5:** the right page anywhere in the 5 chunks passed to the chat model.
  - **MRR:** the mean of 1/rank, so it rewards the right page near the top.

Reproduce with `pnpm eval:retrieval`. Override the chunking with `CHUNK_SIZE=… CHUNK_OVERLAP=…`. Each run writes a JSON report to `eval/results/`, which is gitignored.

## Chunk size sweep (2026-12-03)

Duplicate tail chunks removed (see below). Overlap is 20–25% of chunk size.

| Chunk (words) | Overlap | Chunks EN / EL | hit@1 EN | hit@1 EL | hit@1 all | hit@5 all | MRR all |
|---:|---:|---:|---:|---:|---:|---:|---:|
| 500 | 100 | 37 / 39 | 0.47 | 0.60 | 0.53 | 0.93 | 0.69 |
| 300 | 60 | 64 / 64 | 0.80 | 0.73 | 0.77 | 0.93 | 0.83 |
| **200** | **40** | **91 / 87** | **0.80** | **0.87** | **0.83** | **0.93** | **0.86** |
| 120 | 30 | 147 / 141 | 0.73 | 0.80 | 0.77 | 0.93 | 0.83 |
| 80 | 20 | 217 / 208 | 0.87 | 0.93 | 0.90 | 0.97 | 0.91 |

**Default chosen: 200 words, 40 overlap.** It's up from 500/100, which ranked the right page first only about half the time.

### Why 200 rather than 80
- **The gap is small.** 80 words beat 200 by 2 questions out of 30, which isn't enough evidence on one document.
- **This eval only measures retrieval.** The chat model receives the top 5 chunks. At 80 words that's about 400 words of context, often cutting an article in half. At 200 words it's about 1,000 words.
- **Indexing cost.** Smaller chunks mean more chunks to embed: at 80 words, indexing takes nearly twice as long as at 200.

Settling this properly needs an answer-quality evaluation, not just retrieval.

## Findings
- **Smaller chunks rank much better.** At 500 words a chunk is roughly a whole page, mixing several articles, so the specific answer is diluted.
- **Greek retrieval is as good as English.** It's slightly better at every size from 200 down.
- **Duplicate tail chunks:** chunking used to emit a final chunk that was entirely contained in the previous one, e.g. a 17-word chunk after a 417-word page. That chunk now stops at the page's end, which removes 29% of chunks at 500 words. At 500 words this *lowered* hit@1 from 0.60 to 0.53: those tiny leftovers had been acting as small, focused chunks. From 300 words down, the fix changes nothing measurable.
- **Tiny chunks can win by accident.** The 5-word cover page (the document's title) outranked the real answer to "How many judges sit on the Court?" at 500 words.

## Limits
- 30 questions over one document. A one-question change moves hit@1 by 0.03, so differences under about 0.10 are noise.
- The questions and expected pages were written by the same person who built the pipeline.
- Similarity scores are not calibrated, so there is still no cutoff.

## Next
- **Answer-quality evaluation:** is the generated answer correct, and supported by the retrieved pages?
- **Small-to-big retrieval:** match on small chunks, then give the model the surrounding page.
- **More documents and question types,** including questions the document cannot answer.

# Agentic retrieval (2026-12-04)

The chat model now gets a `searchDocument` tool and decides what to search, up to 3 times per answer, instead of the app running one search on the user's exact words. Models without Ollama's `tools` capability keep the single search.

## Method

Seven chats over the ECHR PDFs (10 user turns): two plain questions, an English chat with two follow-ups, two comparisons, one question the document can't answer, and a Greek chat with one follow-up. Each chat ran once on the old route (`main`) and once on the new one, with `gemma4:e4b` on a CPU-only PC. Answers were checked by hand against the expected pages. Raw runs are not committed.

## Results

| Chat | Old | New |
|---|---|---|
| How many judges sit on the Court? | correct (p. 9) | correct (p. 9) |
| Is there a right to education? | correct (p. 19) | correct (p. 19) |
| Arrest: right to know why → compensation → how quickly before a judge | correct, 3/3 | correct, 3/3; the 3rd turn skipped the search once (see below) |
| Right to life vs Protocol No. 13 | right to life cited as p. 3 (wrong, it's p. 5) | correct (p. 5, p. 29) |
| Which protocol abolishes the death penalty in peacetime vs always? | correct (p. 22, p. 29) | correct |
| What is the capital of France? | declined | declined |
| Greek: how many years are judges elected for → can they be re-elected? | follow-up searched "can they be re-elected?" alone, mixed in p. 25 (re-electing the Court's President) | rewrote it with "judges", clean answer from p. 11 |
| Average time per turn | 10.7 s | 10.1 s |

## Findings

- **Follow-ups are where it helps.** The old route searches the follow-up's exact words. "Μπορούν να επανεκλεγούν;" ("can they be re-elected?") has no subject, found the wrong article, and the answer mixed two rules. The new route rewrote it into a complete query and answered from the right page. English follow-ups worked on both: the old route got lucky because the arrest follow-ups still match Article 5.
- **The model almost always searches once.** Comparisons were answered with one combined query ("right to life in the Convention vs Protocol No. 13 death penalty") rather than two searches. It worked here because one search returned both pages; a comparison of two distant topics may need two.
- **It sometimes skips the search.** Once in 22 agentic turns the model answered a follow-up from the conversation without searching (1 s, a vaguer answer that still cited page 6). The 22 are the 10 turns above, three repeats of the arrest chat (9 turns, all searched) and one 3-turn development run. Ollama has no way to force a tool call, so the prompt is the only guard today.
- **No speed cost in practice.** One search per turn adds about the same time the old route spent on its own search.
- **Context size mattered.** With Ollama's default 4,096-token context, old search results pushed the system prompt out by the third turn and the model stopped searching. The route now sends earlier turns as text only and asks for an 8,192-token context.

## Limits

- 10 turns, one run each, judged by the person who built it. This shows where the behaviour differs; it does not measure answer quality.
- Only `gemma4:e4b` was tested. The fallback for models without tools was checked by forcing that path in code, because no non-tool chat model was installed.
