import type { ChatStreamEvent } from "../types/Chat";

export async function readChatStream(
  response: Response,
  onEvent: (event: ChatStreamEvent) => void,
): Promise<void> {
  if (!response.ok) {
    const error = await response.json();
    throw new Error(error.error || "Request failed");
  }

  if (!response.body) {
    throw new Error("Response body is missing");
  }

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  let buffer = "";
  let completed = false;

  const processEvent = (rawEvent: string) => {
    const lines = rawEvent.split(/\r?\n/);

    const dataLines = lines
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5).trimStart());

    if (dataLines.length === 0) return;

    const event = JSON.parse(dataLines.join("\n")) as ChatStreamEvent;

    onEvent(event);

    if (event.type === "failed") {
      throw new Error(event.message);
    }

    if (event.type === "completed") {
      completed = true;
    }
  };

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) {
        buffer += decoder.decode();

        if (buffer.trim()) {
          processEvent(buffer);
        }

        break;
      }

      buffer += decoder.decode(value, { stream: true });

      const events = buffer.split(/\r?\n\r?\n/);

      // Keep the incomplete event for the next network chunk.
      buffer = events.pop() ?? "";

      for (const event of events) {
        if (event.trim()) {
          processEvent(event);
        }
      }
    }

    if (!completed) {
      throw new Error("Stream ended without a completed event");
    }
  } finally {
    reader.releaseLock();
  }
}
