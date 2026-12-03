import { extractPdfPagesFromFile } from "./pdf-text"

const path = process.argv[2]
if (!path) {
  console.error("Usage: tsx scripts/dump-pages.ts <file.pdf>")
  process.exit(1)
}

async function main() {
  for (const { pageNumber, text } of await extractPdfPagesFromFile(path)) {
    console.log(`\n===== page ${pageNumber} (${text.split(/\s+/).filter(Boolean).length} words)\n${text}`)
  }
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
