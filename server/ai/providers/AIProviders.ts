import { groq } from "../../lib/groq";
import { openRouter } from "../../lib/openRouter";
import { gemini } from "../../lib/gemini";
import type { LanguageModel } from "ai";

export const CHAT_PROVIDERS: { name: string; model: LanguageModel }[] = [
  { name: "Gemini", model: gemini("gemini-3.5-flash-lite") },
  { name: "Groq", model: groq("openai/gpt-oss-20b") },
  { name: "OpenRouter", model: openRouter("openai/gpt-4o-mini") },
];
