import { streamText } from "ai";
import type { ModelMessage } from "ai";
import prisma from "../../server/lib/prisma";
import { CHAT_PROVIDERS } from "../../server/ai/providers/AIProviders";
import { coreInstruction } from "./chat-stream.mjs";
import { authenticateAndValidateChat } from "./utils/authMiddleware";

export default async (request: Request) => {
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
    !Number.isInteger(msgId) ||
    msgId <= 0 ||
    typeof updatedMsg !== "string"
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

    for (const provider of CHAT_PROVIDERS) {
      try {
        const result = streamText({
          model: provider.model,
          system: coreInstruction,
          messages: history,
        });

        let fullText = "";
        const encoder = new TextEncoder();
        const stream = new ReadableStream({
          async start(controller) {
            try {
              for await (const chunk of result.textStream) {
                if (chunk) {
                  fullText += chunk;
                  controller.enqueue(encoder.encode(chunk));
                }
              }

              await prisma.message.create({
                data: {
                  chatId,
                  content: fullText,
                  role: "assistant",
                },
              });

              controller.close();
            } catch (error) {
              controller.error(error);
            }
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
        console.warn(
          `[Failover] ${provider.name} failed:`,
          error instanceof Error ? error.message : error,
        );
      }
    }

    return new Response(
      JSON.stringify({ error: "Failed to generate response" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json" },
      },
    );
  } catch (error) {
    console.error(error);
    return new Response(JSON.stringify({ error: "Failed to update response" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};