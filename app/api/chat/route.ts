import { convertToModelMessages, isStepCount, streamText, type UIMessage } from 'ai'
import { modelSupportsTools, ollama } from '@/lib/ollama'
import { findRelevantChunks } from '@/lib/retrieval'
import { createSearchTool } from '@/lib/search-tool'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const MAX_STEPS = 4

const OLLAMA_OPTIONS = { ollama: { options: { num_ctx: 8192 } } }

const ANSWER_RULES = `- Use only the excerpts you were given. Do not use outside knowledge.
- If the excerpts do not contain the answer, say so plainly.
- Cite the page for every claim, like (page 3).
- Answer in the same language as the question.
- Be brief: 2-4 sentences unless the question asks for detail.`

const AGENT_PROMPT = `You answer questions about one document. You can search it with the searchDocument tool.
Rules:
- Always call searchDocument before answering anything about the document. Never answer from memory.
- Write each query as a complete, standalone question or phrase. Turn follow-ups into full queries using the conversation, e.g. "and how long?" after a question about detention becomes "maximum length of detention before trial".
- If the results do not answer the question, search again with different words. A question that compares two topics needs one search per topic.
- Only cite pages that appeared in your search results.
${ANSWER_RULES}`

type ChatBody = {
    messages: UIMessage[]
    docId: string
    model: string
}

function textOnly(messages: UIMessage[]): UIMessage[] {
    return messages
        .map((message) => ({
            ...message,
            parts: message.parts.filter((part) => part.type === 'text'),
        }))
        .filter((message) => message.parts.length > 0)
}

export async function POST(request: Request) {
    try {
        const { messages, docId, model } = (await request.json()) as ChatBody

        if (!Array.isArray(messages) || messages.length === 0) {
            return Response.json(
                { error: 'messages must be a non-empty array' },
                { status: 400 }
            )
        }

        const userMessages = messages.filter((message) => message.role === 'user')
        const lastUserMessage = userMessages[userMessages.length - 1]

        const question = lastUserMessage?.parts
            .filter((part) => part.type === 'text')
            .map((part) => part.text)
            .join(' ')
            .trim()

        if (!question) {
            return Response.json(
                { error: 'No question found in messages' },
                { status: 400 }
            )
        }

        if (typeof docId !== "string" || !UUID.test(docId)) {
            return Response.json(
                { error: "docId must be a UUID" },
                { status: 400 }
            )
        }

        if (typeof model !== "string" || model.trim() === "") {
            return Response.json(
                { error: "model must be a non-empty string" },
                { status: 400 }
            )
        }

        if (await modelSupportsTools(model)) {
            const result = streamText({
                model: ollama.chat(model),
                system: AGENT_PROMPT,
                messages: await convertToModelMessages(textOnly(messages)),
                providerOptions: OLLAMA_OPTIONS,
                tools: { searchDocument: createSearchTool(docId) },
                stopWhen: [
                    isStepCount(MAX_STEPS),
                    ({ steps }) =>
                        steps[steps.length - 1]?.content.some((part) => part.type === 'tool-error') ?? false,
                ],
                prepareStep: ({ stepNumber }) =>
                    stepNumber === MAX_STEPS - 1 ? { activeTools: [] } : undefined,
            })

            return result.toUIMessageStreamResponse()
        }

        const chunks = await findRelevantChunks(question, docId)

        if (chunks.length === 0) {
            return Response.json(
                { error: "No content found for this document" },
                { status: 404 }
            )
        }

        const excerpts = chunks
            .map((chunk, i) => `[${i + 1}] page ${chunk.page}\n${chunk.text}`)
            .join("\n\n")

        const result = streamText({
            model: ollama.chat(model),
            system: `You answer questions about one document.
Rules:
${ANSWER_RULES}

Excerpts:

${excerpts}`,
            messages: await convertToModelMessages(textOnly(messages)),
            providerOptions: OLLAMA_OPTIONS,
        })

        return result.toUIMessageStreamResponse()
    }
    catch (error) {
        console.error("Chat failed:", error)
        return Response.json(
            { error: "Chat failed" },
            { status: 500 }
        )
    }
}
