import { getAuthHeaders } from "../utils/getAuthheaders";
import type { ChatStreamEvent } from "../types/Chat";
import { readChatStream } from "../utils/readChatStream";

async function addMessage(
  chatId: number,
  userPrompt: string,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<void> {
  const response = await fetch("/.netlify/functions/chat-stream", {
    method: "POST",
    headers: {
      ...getAuthHeaders(),
      "Content-Type": "application/json",
    },
    body: JSON.stringify({ userPrompt, chatId }),
  });

  await readChatStream(response, onEvent);
}

export default addMessage;
