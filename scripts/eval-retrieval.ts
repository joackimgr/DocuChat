import { randomUUID } from "node:crypto"
import { mkdir, readFile, writeFile } from "node:fs/promises"
import path from "node:path"
import { CHUNK_OVERLAP, CHUNK_SIZE, chunkPdfPage } from "../lib/chunking"
import { extractPdfPagesFromFile } from "./pdf-text"

const BASE_URL = (process.env.BASE_URL ?? "http://localhost:3000").replace(/\/+$/, "")
const EVAL_DIR = path.join(process.cwd(), "eval")
const BATCH_SIZE = 20
const chunking = {
  size: Number(process.env.CHUNK_SIZE ?? CHUNK_SIZE),
  overlap: Number(process.env.CHUNK_OVERLAP ?? CHUNK_OVERLAP),
}
const LABEL = process.env.LABEL ?? ""

type Question = {
  id: string
  doc: string
  lang: string
  question: string
  pages: number[]
  source?: string
}

type SearchResult = { text: string; page: number; similarity: number }

type Scored = Question & {
  retrievedPages: number[]
  similarities: number[]
  rank: number | null
}

async function post<T>(route: string, body: unknown): Promise<T> {
  const response = await fetch(`${BASE_URL}${route}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
  })
  if (!response.ok) {
    throw new Error(`${route} returned ${response.status}: ${await response.text()}`)
  }
  return response.json() as Promise<T>
}

async function loadQuestions(): Promise<Question[]> {
  const raw = await readFile(path.join(EVAL_DIR, "questions.jsonl"), "utf8")
  return raw
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line, i) => {
      const q = JSON.parse(line) as Question
      if (!q.id || !q.doc || !q.question || !Array.isArray(q.pages) || q.pages.length === 0) {
        throw new Error(`questions.jsonl line ${i + 1} is missing id, doc, question or pages`)
      }
      return q
    })
}

async function indexDocument(file: string): Promise<{ docId: string; chunks: number; pages: number }> {
  const pages = await extractPdfPagesFromFile(path.join(EVAL_DIR, "docs", file))
  const chunks = chunkPdfPage(pages, chunking)
  const docId = randomUUID()
  for (let i = 0; i < chunks.length; i += BATCH_SIZE) {
    const batch = chunks.slice(i, i + BATCH_SIZE).map((c) => ({ page: c.pageNumber, text: c.text }))
    await post("/api/embeddings", { docId, docName: `eval:${file}`, chunks: batch })
  }
  return { docId, chunks: chunks.length, pages: pages.length }
}

function summarize(rows: Scored[]) {
  const n = rows.length
  const hit1 = rows.filter((r) => r.rank === 1).length / n
  const hit5 = rows.filter((r) => r.rank !== null).length / n
  const mrr = rows.reduce((sum, r) => sum + (r.rank ? 1 / r.rank : 0), 0) / n
  return { questions: n, hit1, hit5, mrr }
}

function formatRow(label: string, s: ReturnType<typeof summarize>) {
  const pct = (x: number) => x.toFixed(2).padStart(6)
  return `${label.padEnd(10)}${String(s.questions).padStart(10)}${pct(s.hit1)}${pct(s.hit5)}${pct(s.mrr)}`
}

async function main() {
  const questions = await loadQuestions()
  console.log(`chunking: ${chunking.size} words, ${chunking.overlap} overlap${LABEL ? ` (${LABEL})` : ""}`)
  const docs = [...new Set(questions.map((q) => q.doc))]
  const docIds = new Map<string, string>()

  try {
    for (const doc of docs) {
      const started = Date.now()
      const { docId, chunks, pages } = await indexDocument(doc)
      docIds.set(doc, docId)
      console.log(`indexed ${doc}: ${pages} pages, ${chunks} chunks in ${((Date.now() - started) / 1000).toFixed(1)}s`)
    }

    const scored: Scored[] = []
    for (const q of questions) {
      const { results } = await post<{ results: SearchResult[] }>("/api/search", {
        question: q.question,
        docId: docIds.get(q.doc),
      })
      const retrievedPages = results.map((r) => r.page)
      const index = retrievedPages.findIndex((page) => q.pages.includes(page))
      scored.push({
        ...q,
        retrievedPages,
        similarities: results.map((r) => Number(r.similarity.toFixed(3))),
        rank: index === -1 ? null : index + 1,
      })
    }

    const langs = [...new Set(scored.map((r) => r.lang))]
    const byLang = Object.fromEntries(langs.map((l) => [l, summarize(scored.filter((r) => r.lang === l))]))
    const overall = summarize(scored)

    console.log(`\n${"".padEnd(10)}${"questions".padStart(10)}${"hit@1".padStart(6)}${"hit@5".padStart(6)}${"MRR".padStart(6)}`)
    for (const l of langs) console.log(formatRow(l, byLang[l]))
    console.log(formatRow("overall", overall))

    const misses = scored.filter((r) => r.rank !== 1)
    if (misses.length) {
      console.log("\nNot ranked first:")
      for (const m of misses) {
        console.log(
          `  ${m.id}  rank ${m.rank ?? "-"}  expected p.${m.pages.join("/")}  got p.${m.retrievedPages.join(", ")}  ${m.question}`
        )
      }
    }

    const startedAt = new Date()
    const report = {
      date: startedAt.toISOString(),
      label: LABEL || undefined,
      config: { embeddingModel: "bge-m3", topK: 5, chunkSize: chunking.size, chunkOverlap: chunking.overlap },
      summary: { overall, byLang },
      questions: scored,
    }
    const resultsDir = path.join(EVAL_DIR, "results")
    await mkdir(resultsDir, { recursive: true })
    const file = path.join(resultsDir, `retrieval-${startedAt.toISOString().replace(/[:.]/g, "-")}-c${chunking.size}o${chunking.overlap}.json`)
    await writeFile(file, JSON.stringify(report, null, 2) + "\n", "utf8")
    console.log(`\nSaved ${path.relative(process.cwd(), file)}`)
  } finally {
    for (const [doc, docId] of docIds) {
      await post("/api/documents", { docId }).catch((error) =>
        console.error(`Could not delete ${doc} (${docId}):`, error)
      )
    }
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
