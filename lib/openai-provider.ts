import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import OpenAI from "openai";

// The editor sends plain text. The trial additionally requests one named function.
interface MessageInput {
  model: string;
  system: string;
  messages: { role: "user" | "assistant"; content: string }[];
  max_tokens: number;
  temperature?: number;
  tools?: Anthropic.Tool[];
  tool_choice?: { type: "tool"; name: string };
}

export function openAIProvider(apiKey: string) {
  const client = new OpenAI({ apiKey, baseURL: "https://api.openai.com/v1", timeout: 240_000, maxRetries: 0 });

  async function create(input: MessageInput, options?: { timeout?: number; maxRetries?: number }): Promise<Anthropic.Message> {
    const completion = await client.chat.completions.create({
      model: input.model,
      messages: [{ role: "system", content: input.system }, ...input.messages],
      max_completion_tokens: input.max_tokens,
      temperature: input.temperature,
      service_tier: "default",
      store: false,
      tools: input.tools?.map(tool => ({
        type: "function",
        function: { name: tool.name, description: tool.description, parameters: tool.input_schema },
      })),
      ...(input.tool_choice && {
        tool_choice: { type: "function", function: { name: input.tool_choice.name } },
        parallel_tool_calls: false,
      }),
    }, options).catch((error: unknown) => {
      if (error instanceof OpenAI.APIConnectionTimeoutError) throw new Anthropic.APIConnectionTimeoutError();
      if (error instanceof OpenAI.APIError) {
        throw new Anthropic.APIError(error.status, { code: error.code, type: error.type }, "OpenAI request failed", undefined);
      }
      throw error;
    });

    const choice = completion.choices[0];
    if (!choice) throw new Error("Missing completion");
    const content: Anthropic.ContentBlock[] = [];
    if (choice.message.content) content.push({ type: "text", text: choice.message.content });
    for (const call of choice.message.tool_calls ?? []) {
      if (call.type === "function") {
        content.push({ type: "tool_use", id: call.id, name: call.function.name, input: JSON.parse(call.function.arguments) });
      }
    }
    const stop = choice.finish_reason;
    return {
      type: "message", role: "assistant", id: completion.id, model: completion.model,
      content, stop_sequence: null,
      stop_reason: stop === "tool_calls" ? "tool_use" : stop === "length" ? "max_tokens" : stop === "stop" ? "end_turn" : null,
      usage: { input_tokens: completion.usage?.prompt_tokens ?? 0, output_tokens: completion.usage?.completion_tokens ?? 0 },
    };
  }
  return { messages: { create } };
}
