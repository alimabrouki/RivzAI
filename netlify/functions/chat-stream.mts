import prisma from "../../server/lib/prisma";
import { authenticateAndValidateChat } from "./utils/authMiddleware";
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

const FIRST_CHUNK_TIMEOUT_MS = 4500;
const CHUNK_STALL_TIMEOUT_MS = 5000;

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

  const { body } = authResult;
  const { chatId, userPrompt } = body;

  try {
    await prisma.chat.update({
      where: { id: chatId },
      data: {
        messages: {
          create: {
            content: userPrompt,
            role: "user",
          },
        },
      },
    });

    const messages = await prisma.message.findMany({
      where: { chatId },
      orderBy: { createdAt: "asc" },
      take: 20,
    });

    const history: ModelMessage[] = messages.map(
      (m: Message): ModelMessage => ({
        role:
          m.role === "assistant" || m.role === "model" ? "assistant" : "user",
        content: m.content,
      }),
    );

    const encoder = new TextEncoder();

    const stream = new ReadableStream({
      async start(controller) {
        let succeeded = false;

        for (const provider of CHAT_PROVIDERS) {
          const abortController = new AbortController();
          let providerText = "";
          let watchdogTimer: NodeJS.Timeout | undefined;

          const resetWatchdog = (ms: number) => {
            if (watchdogTimer) clearTimeout(watchdogTimer);
            watchdogTimer = setTimeout(() => {
              abortController.abort(
                new Error(`${provider.name}stream timeout `),
              );
            }, ms);
          };
          try {
            resetWatchdog(FIRST_CHUNK_TIMEOUT_MS);

            const result = streamText({
              model: provider.model,
              system: coreInstruction,
              messages: history,
              abortSignal: abortController.signal,
            });

            for await (const chunk of result.textStream) {
              if (!chunk) continue;

              resetWatchdog(CHUNK_STALL_TIMEOUT_MS);

              providerText += chunk;
              controller.enqueue(encoder.encode(chunk));
            }

            if (watchdogTimer) clearTimeout(watchdogTimer);

            if (!providerText.trim()) {
              throw new Error(`RivzAI returned an empty response`);
            }

            await prisma.message.create({
              data: {
                chatId,
                content: providerText,
                role: "assistant",
              },
            });

            succeeded = true;
            controller.close();
            break;
          } catch (error: any) {
            if (watchdogTimer) clearTimeout(watchdogTimer);

            console.warn(
              `[Failover] ${provider.name} failed:`,
              error?.status || error?.message,
            );

            if (providerText.length > 0) {
              controller.enqueue(
                encoder.encode(
                  "\n\n*[Connection interrupted, retrying...]*\n\n",
                ),
              );
            }
          }
        }
        if (!succeeded) {
          controller.enqueue(
            encoder.encode(
              "\n\n*[RivzAI is having an issue. Please try again.]*",
            ),
          );
          controller.close();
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
    console.error(error);
    return new Response(JSON.stringify({ error: "Internal Server Error" }), {
      status: 500,
      headers: { "Content-Type": "application/json" },
    });
  }
};
