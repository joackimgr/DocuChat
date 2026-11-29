import { NextResponse } from "next/server"
import { OLLAMA_API } from "@/lib/ollama"

export async function GET() {
    try {
        const response = await fetch(`${OLLAMA_API}/tags`)

        if (!response.ok) {
            throw new Error(`Response status: ${response.status}`)
        }

        const data = await response.json()
        const modelsWithCapabilities = await Promise.all(
            data.models.map(async (model: { name: string }) => {
                const detailsResponse = await fetch(`${OLLAMA_API}/show`, {
                method: 'POST',
                headers: {
                    "content-Type": "application/json"
                },
                body: JSON.stringify({
                    model: model.name
                })
            })
            const details = await detailsResponse.json()
            return {
                name: model.name,
                capabilities: details.capabilities
            }
            })
        )
        return NextResponse.json({ models: modelsWithCapabilities })
    } catch (error) {
        console.error(error)
        return NextResponse.json({ error: "Could not reach Ollama"}, { status: 502 })
    }
}