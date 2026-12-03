export type ExtractedPage = {
  pageNumber: number
  text: string
}

export type PdfChunk = {
  id: string
  pageNumber: number
  text: string
}

export const CHUNK_SIZE = 200
export const CHUNK_OVERLAP = 40

type TextItem = { str: string; hasEOL: boolean }

export function pageTextFromItems(items: readonly object[]): string {
  return items
    .map((item) => {
      if (!("str" in item)) return ""
      const { str, hasEOL } = item as TextItem
      return str.replace(/\u0000/g, "") + (hasEOL ? "\n" : " ")
    })
    .join("")
    .trim()
}

export function chunkPdfPage(
  pages: ExtractedPage[],
  { size = CHUNK_SIZE, overlap = CHUNK_OVERLAP }: { size?: number; overlap?: number } = {}
): PdfChunk[] {
  if (!(size > 0) || !(overlap >= 0) || overlap >= size) {
    throw new Error(`Invalid chunking: size ${size}, overlap ${overlap}`)
  }
  const chunks: PdfChunk[] = []
  const stepSize = size - overlap
  for (const page of pages) {
    const words = page.text.split(/\s+/).filter(Boolean)
    for (let start = 0; start < words.length; start += stepSize) {
      chunks.push({
        id: `page-${page.pageNumber}-start-${start}`,
        pageNumber: page.pageNumber,
        text: words.slice(start, start + size).join(" "),
      })
      if (start + size >= words.length) break
    }
  }
  return chunks
}
