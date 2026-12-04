import { tool } from 'ai'
import { z } from 'zod'
import { findRelevantChunks } from '@/lib/retrieval'

export function createSearchTool(docId: string) {
    return tool({
        description:
            'Search the uploaded document and return the most relevant excerpts with their page numbers.',
        inputSchema: z.object({
            query: z
                .string()
                .min(1)
                .describe(
                    'A complete, standalone search query, in the language of the question. Rewrite follow-up questions so they make sense on their own.'
                ),
        }),
        execute: async ({ query }) => {
            const chunks = await findRelevantChunks(query, docId)
            return chunks.map(({ page, text }) => ({ page, text }))
        },
    })
}
