import { instrumentOpenAI, withSpan, type AgentScope, type OpenAILike } from "../src/index.js";

export async function draftReply(openai: OpenAILike, scope: AgentScope): Promise<string> {
  const trace = scope.trace("Example: support triage", {
    agentName: "support-triage",
    conversationId: "conv_example_support",
  });
  try {
    return await withSpan(
      trace,
      "support-triage",
      { kind: "agent", operation: "invoke_agent" },
      async (agent) => {
        agent.setAttribute("gen_ai.agent.name", "support-triage");
        const client = instrumentOpenAI(openai, { parent: agent });
        const response = (await client.chat.completions.create({
          model: "gpt-4o-mini",
          temperature: 0.2,
          messages: [
            { role: "user", content: "Order 1042 arrived damaged. I want a replacement." },
          ],
        })) as { choices?: { message?: { content?: string } }[] };
        return response.choices?.[0]?.message?.content ?? "";
      },
    );
  } finally {
    await trace.end();
  }
}
