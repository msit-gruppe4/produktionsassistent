// Anbieter Claude (Anthropic API) über das offizielle SDK, mit Werkzeugaufrufen (Tool Use).
// Die Iterationsgrenze steht im Code (Orchestrator), nicht nur im Prompt.

export const CLAUDE_MODEL = process.env.CLAUDE_MODEL || 'claude-opus-5-5';

let clientPromise = null;
async function getClient() {
  if (!clientPromise) {
    clientPromise = import('@anthropic-ai/sdk').then((mod) => {
      const Anthropic = mod.default;
      // Schlüssel und Adresse bewusst explizit setzen; CLAUDE_BASE_URL nur für Tests mit einem Simulations-Server
      const baseURL = process.env.CLAUDE_BASE_URL || 'https://api.anthropic.com';
      return { Anthropic, client: new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY, baseURL, timeout: 90_000, maxRetries: 1 }) };
    });
  }
  return clientPromise;
}

export async function claudeAvailable() {
  if (!process.env.ANTHROPIC_API_KEY) return false;
  try {
    await getClient();
    return true;
  } catch {
    return false; // SDK nicht installiert
  }
}

// Gemeinsame Agentenschleife. finalTool: Name des Werkzeugs, das das Ergebnis abgibt (oder null für freie Textantwort).
export async function runAgentClaude({ system, messages: history, tools, finalTool = null, maxTurns = 8, executeTool }) {
  const { Anthropic, client } = await getClient();
  const messages = [...history];
  const trace = [];
  const usage = { input_tokens: 0, output_tokens: 0 };
  let reminded = false;
  const apiTools = tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.input_schema, strict: true }));

  for (let turn = 0; turn < maxTurns; turn++) {
    let response;
    try {
      response = await client.beta.messages.create({
        model: CLAUDE_MODEL,
        max_tokens: 16000,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        thinking: { type: 'adaptive' },
        output_config: { effort: 'medium' },
        system,
        tools: apiTools,
        tool_choice: { type: 'auto' },
        messages,
      });
    } catch (err) {
      if (err instanceof Anthropic.AuthenticationError) throw Object.assign(new Error('Claude: API-Schlüssel ungültig'), { permanent: true });
      if (err instanceof Anthropic.RateLimitError) throw new Error('Claude: Ratenlimit erreicht');
      if (err instanceof Anthropic.APIError) throw Object.assign(new Error(`Claude: API-Fehler ${err.status}: ${err.message}`), { permanent: err.status >= 400 && err.status < 500 });
      throw err;
    }
    usage.input_tokens += response.usage?.input_tokens || 0;
    usage.output_tokens += response.usage?.output_tokens || 0;

    if (response.stop_reason === 'refusal') throw new Error('Claude hat die Anfrage abgelehnt (refusal).');
    if (response.stop_reason === 'max_tokens') throw new Error('Claude: Antwort zu lang (max_tokens).');

    messages.push({ role: 'assistant', content: response.content });
    const toolUses = response.content.filter((b) => b.type === 'tool_use');

    if (finalTool) {
      const final = toolUses.find((b) => b.name === finalTool);
      if (final) {
        trace.push(finalTool);
        return { final: final.input, trace, usage, model: response.model || CLAUDE_MODEL };
      }
    }
    if (response.stop_reason === 'pause_turn') continue;

    if (toolUses.length) {
      const results = toolUses.map((b) => {
        trace.push(`${b.name}(${JSON.stringify(b.input)})`);
        const r = executeTool(b.name, b.input);
        return { type: 'tool_result', tool_use_id: b.id, content: JSON.stringify(r), is_error: !!r.error };
      });
      messages.push({ role: 'user', content: results });
      continue;
    }

    const text = response.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (!finalTool) return { text, trace, usage, model: response.model || CLAUDE_MODEL };
    if (reminded) break;
    reminded = true;
    messages.push({ role: 'user', content: `Bitte gib das Ergebnis jetzt über das Werkzeug ${finalTool} ab.` });
  }
  throw new Error('Claude: Iterationsgrenze erreicht, kein Ergebnis.');
}
