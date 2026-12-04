import { createOllama } from 'ollama-ai-provider-v2'

/**
 * Host root of the Ollama server, without the /api suffix.
 * Defaults to a local install; in Docker set it to http://host.docker.internal:11434
 */
export const OLLAMA_HOST = (process.env.OLLAMA_BASE_URL ?? 'http://localhost:11434').replace(/\/+$/, '')

export const OLLAMA_API = `${OLLAMA_HOST}/api`

export const ollama = createOllama({ baseURL: OLLAMA_API })

export async function modelSupportsTools(model: string): Promise<boolean> {
    try {
        const response = await fetch(`${OLLAMA_API}/show`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ model }),
            signal: AbortSignal.timeout(5000),
        })
        if (!response.ok) return false
        const details = (await response.json()) as { capabilities?: string[] }
        return details.capabilities?.includes('tools') ?? false
    } catch {
        return false
    }
}
