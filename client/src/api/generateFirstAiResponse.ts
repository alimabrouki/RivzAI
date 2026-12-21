import { getAuthHeaders } from "../utils/getAuthheaders";
import { readChatStream } from "../utils/readChatStream";
import type { ChatStreamEvent } from "../types/Chat";

async function generateFirstAiResponse(
  chatId: number,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<void> {
  const response = await fetch("/.netlify/functions/stream-first-ai-response", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({ chatId }),
  });

  await readChatStream(response, onEvent);
}

export default generateFirstAiResponse;
