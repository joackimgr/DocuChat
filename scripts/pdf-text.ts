import { readFile } from "node:fs/promises"
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs"
import { pageTextFromItems, type ExtractedPage } from "../lib/chunking"

export async function extractPdfPagesFromFile(path: string): Promise<ExtractedPage[]> {
  const data = new Uint8Array(await readFile(path))
  const pdf = await getDocument({ data, verbosity: 0 }).promise
  const pages: ExtractedPage[] = []
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber)
    const content = await page.getTextContent()
    pages.push({ pageNumber, text: pageTextFromItems(content.items) })
  }
  await pdf.destroy()
  return pages
}
