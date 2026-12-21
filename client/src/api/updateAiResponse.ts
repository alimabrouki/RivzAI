import { getAuthHeaders } from "../utils/getAuthheaders";
import { readChatStream } from "../utils/readChatStream";
import type { Message, ChatStreamEvent } from "../types/Chat";

async function updateAiResponse(
  chatId: number,
  msgId: number,
  updatedMsg: string,
  chatHistory: Message[],
  onEvent: (event: ChatStreamEvent) => void,
): Promise<void> {
  const response = await fetch("/.netlify/functions/update-message", {
    method: "POST",
    headers: getAuthHeaders(),
    body: JSON.stringify({
      updatedMsg,
      chatId,
      chatHistory,
      msgId,
    }),
  });

  await readChatStream(response, onEvent);
}

export default updateAiResponse;
