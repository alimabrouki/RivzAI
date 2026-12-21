import { streamText, type ModelMessage } from "ai";
import prisma from "../../server/lib/prisma";
import { CHAT_PROVIDERS } from "../../server/ai/providers/AIProviders";
import { coreInstruction } from "./chat-stream.mjs";
import { authenticateAndValidateChat } from "./utils/authMiddleware";
import { StreamEvent } from "./types/stream";
import sendEvent from "./utils/sendEvent";

const FIRST_CHUNK_TIMEOUT_MS = 4500;
const CHUNK_STALL_TIMEOUT_MS = 5000;
const TOTAL_TIMEOUT_MS = 50_000;

export default async (request: Request) => {
  const requestStartedAt = Date.now();

  if (request.method !== "POST") {
    return new Response("Method not allowed", { status: 405 });
  }

  const authResult = await authenticateAndValidateChat(request);

  if (!authResult.success) {
    return new Response(JSON.stringify({ error: authResult.error }), {
      status: authResult.status,
      headers: { "Content-Type": "application/json" },
    });
  }

  const { userId, body } = authResult;

  const chatId = Number(body.chatId);
  const msgId = Number(body.msgId);
  const { updatedMsg } = body;

  if (
    !Number.isInteger(chatId) ||
    chatId <= 0 ||
    !Number.isInteger(msgId) ||
    msgId <= 0 ||
    typeof updatedMsg !== "string" ||
    !updatedMsg.trim()
  ) {
    return new Response(JSON.stringify({ error: "Invalid update request" }), {
      status: 400,
      headers: { "Content-Type": "application/json" },
    });
  }

  try {
    const history = await prisma.$transaction(async (transaction) => {
      const message = await transaction.message.findFirst({
        where: {
          id: msgId,
          chatId,
          role: "user",
          chat: { userId },
        },
        select: { id: true },
      });

      if (!message) {
        return null;
      }

      await transaction.message.update({
        where: { id: msgId },
        data: { content: updatedMsg },
      });

      await transaction.message.deleteMany({
        where: {
          chatId,
          id: { gt: msgId },
        },
      });

      const messages = await transaction.message.findMany({
        where: {
          chatId,
          id: { lte: msgId },
        },
        orderBy: { id: "asc" },
      });

      return messages.map(
        (message): ModelMessage => ({
          role: message.role === "assistant" ? "assistant" : "user",
          content: message.content,
        }),
      );
    });

    if (!history) {
      return new Response(JSON.stringify({ error: "Message not found" }), {
        status: 404,
        headers: { "Content-Type": "application/json" },
      });
    }

    const encoder = new TextEncoder();

    let clientDisconnected = false;
    let activeAbortController: AbortController | undefined;

    const stream = new ReadableStream({
      async start(controller) {
        const safeSend = (event: StreamEvent) => {
          if (clientDisconnected) return;

          try {
            sendEvent(controller, encoder, event);
          } catch {
            clientDisconnected = true;
            activeAbortController?.abort();
          }
        };

        let finalText = "";
        let succeeded = false;

        for (let i = 0; i < CHAT_PROVIDERS.length; i++) {
          const provider = CHAT_PROVIDERS[i];

          const remainingTime =
            TOTAL_TIMEOUT_MS - (Date.now() - requestStartedAt);

          if (remainingTime <= 0) break;

          const abortController = new AbortController();
          activeAbortController = abortController;

          let providerText = "";
          let watchdogTimer: ReturnType<typeof setTimeout> | undefined;

          let finishReason: string | undefined;
          let streamError: unknown;
          let timeoutReason: string | undefined;

          const clearWatchdog = () => {
            if (watchdogTimer) {
              clearTimeout(watchdogTimer);
              watchdogTimer = undefined;
            }
          };

          const resetWatchdog = (ms: number) => {
            clearWatchdog();

            const remaining =
              TOTAL_TIMEOUT_MS - (Date.now() - requestStartedAt);

            if (remaining <= 0) {
              timeoutReason = "Overall execution deadline reached";
              abortController.abort(new Error(timeoutReason));
              return;
            }

            const wait = Math.min(ms, remaining);

            watchdogTimer = setTimeout(() => {
              timeoutReason =
                remaining <= ms
                  ? "Overall execution deadline reached"
                  : `${provider.name} stream stalled`;

              abortController.abort(new Error(timeoutReason));
            }, wait);
          };

          try {
            console.log(`[Failover] Trying ${provider.name}`);

            resetWatchdog(FIRST_CHUNK_TIMEOUT_MS);

            const result = streamText({
              model: provider.model,
              instructions: coreInstruction,
              messages: history,
              abortSignal: abortController.signal,
              maxRetries: 0,
            });

            for await (const part of result.stream) {
              if (clientDisconnected) {
                abortController.abort();
                return;
              }

              if (timeoutReason) {
                throw new Error(timeoutReason);
              }

              if (part.type === "text-delta") {
                if (!part.text) continue;

                providerText += part.text;

                safeSend({
                  type: "text_delta",
                  text: part.text,
                });

                resetWatchdog(CHUNK_STALL_TIMEOUT_MS);
              }

              if (part.type === "error") {
                streamError = part.error;
              }

              if (part.type === "finish") {
                finishReason = part.finishReason;
              }
            }

            clearWatchdog();

            if (timeoutReason) {
              throw new Error(timeoutReason);
            }

            if (streamError) {
              throw streamError;
            }

            if (finishReason === "error") {
              throw new Error("RivzAI reported a generation error");
            }

            if (finishReason === "length") {
              throw new Error("RivzAI reached its output token limit");
            }

            if (finishReason === "content-filter") {
              throw new Error("RivzAI content filter blocked the response");
            }

            if (!providerText.trim()) {
              throw new Error("RivzAI returned an empty response");
            }

            if (!finishReason) {
              throw new Error("RivzAI stream ended without a finish event");
            }

            finalText = providerText;
            succeeded = true;

            console.log(`[Failover] ${provider.name} completed successfully`);

            break;
          } catch (error: unknown) {
            clearWatchdog();
            abortController.abort();

            const message =
              error instanceof Error ? error.message : String(error);

            console.warn(`[Failover] ${provider.name} failed:`, message);

            if (clientDisconnected) return;

            if (finishReason === "content-filter") {
              break;
            }

            if (providerText.length > 0 && i + 1 < CHAT_PROVIDERS.length) {
              safeSend({
                type: "attempt_reset",
                provider: CHAT_PROVIDERS[i + 1].name,
              });
            }
          } finally {
            clearWatchdog();
          }
        }

        activeAbortController = undefined;

        if (clientDisconnected) return;

        if (succeeded) {
          try {
            await prisma.message.create({
              data: {
                chatId,
                content: finalText,
                role: "assistant",
              },
            });

            safeSend({ type: "completed" });
          } catch (error) {
            console.error("[Failover] Database save failed", error);

            safeSend({
              type: "failed",
              message: "The response is generated but it could not be saved",
            });
          }
        } else {
          safeSend({
            type: "failed",
            message: "RivzAI failed. Please try again",
          });
        }

        if (!clientDisconnected) {
          controller.close();
        }
      },

      cancel() {
        clientDisconnected = true;

        activeAbortController?.abort(new Error("Client disconnected"));
      },
    });

    return new Response(stream, {
      headers: {
        "Content-Type": "text/plain; charset=utf-8",
        "Cache-Control": "no-cache, no-transform",
        "X-Accel-Buffering": "no",
        Connection: "keep-alive",
      },
    });
  } catch (error) {
    console.error(error);

    return new Response(
      JSON.stringify({ error: "Failed to update response" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  }
};
