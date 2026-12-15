import prisma from "../../server/lib/prisma";
import { gemini } from "../../server/lib/gemini";
import { authenticateAndValidateChat } from "./utils/authMiddleware";
import { toGeminiHistory } from "../../server/utils/toGeminiHistory";
import { readFileSync } from "fs";
import { join } from "path";
import { Message } from "../../prisma/generated/client";
import { CHAT_PROVIDERS } from "../../server/ai/providers/AIProviders";
import { ModelMessage, streamText } from "ai";

const instructionsPath = join(
  import.meta.dirname,
  "..",
  "..",
  "server",
  "prompts",
  "core.md",
);
export const coreInstruction = readFileSync(instructionsPath, "utf-8");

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
  const { chatId, userPrompt } = body;

  try {
    await prisma.chat.update({
      where: {
        id: chatId,
      },
      data: {
        messages: {
          create: {
            content: userPrompt,
            role: "user",
          },
        },
      },
      include: {
        messages: true,
      },
    });

    const messages = await prisma.message.findMany({
      where: {
        chatId,
      },
      orderBy: {
        createdAt: "asc",
      },
      take: 20,
    });

    const history: ModelMessage[] = messages.map(
      (m: Message): ModelMessage => ({
        role: m.role === "assistant" ? "assistant" : "user",
        content: m.content,
      }),
    );

    let fullText = "";

    for (const provider of CHAT_PROVIDERS) {
      try {
        const result = streamText({
          model: provider.model,
          system: coreInstruction,
          messages: history,
        });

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
      } catch (err: any) {
        console.warn(
          `[Failover] ${provider.name} failed:`,
          err?.status || err?.message,
        );
      }
    }
  } catch (error) {
    console.error(error);
    return new Response(JSON.stringify({ error: "Internal Server Error" }), {
      status: 500,
      headers: { "Content-type": "application/json" },
    });
  }
};
