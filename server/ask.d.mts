import type { IncomingMessage, ServerResponse } from 'node:http'
export function ask(req: IncomingMessage, res: ServerResponse): Promise<void>
export const TOOLS: { name: string; description: string; input_schema: { properties: Record<string, unknown> } }[]
