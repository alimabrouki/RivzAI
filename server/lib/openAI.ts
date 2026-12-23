import { createOpenAICompatible } from "@ai-sdk/openai-compatible";

export const vaaya = createOpenAICompatible({
  name: "vaaya",
  baseURL: "https://vaaya.ai/api/llm/v1",
  apiKey: process.env.VAAYA_API_KEY,
  includeUsage: true,
});
