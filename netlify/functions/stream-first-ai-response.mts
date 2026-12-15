import prisma from "../../server/lib/prisma";
import { gemini } from "../../server/lib/gemini";
import { authenticateAndValidateChat } from "./utils/authMiddleware";
import { coreInstruction } from "./chat-stream.mjs";
import { streamText, LanguageModel } from "ai";
import { groq } from "../../server/lib/groq";
import { openRouter } from "../../server/lib/openRouter";

const CHAT_PROVIDERS: { name: string; model: LanguageModel }[] = [
  { name: "Gemini", model: gemini("gemini-3.5-flash-lite") },
  { name: "Groq", model: groq("openai/gpt-oss-20b") },
  { name: "OpenRouter", model: openRouter("openai/gpt-4o-mini") },
];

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
  const { chatId } = body;

  try {
    const chat = await prisma.chat.findFirst({
      where: {
        id: chatId,
        userId,
        messages: {
          some: {
            role: "user",
          },
          none: {
            role: "model",
          },
        },
      },
      include: {
        messages: {
          where: {
            role: "user",
          },
          orderBy: {
            createdAt: "asc",
          },
          take: 1,
        },
      },
    });

    if (!chat) {
      return new Response(JSON.stringify({ error: "Chat is not found" }), {
        status: 404,
        headers: { "Content-type": "application/json" },
      });
    }

    const userPrompt = chat.messages[0];

    if (!userPrompt) {
      return new Response(
        JSON.stringify({ error: "Chat has no user message" }),
        {
          status: 404,
          headers: { "Content-type": "application/json" },
        },
      );
    }

    let fullText = "";

    for (const provider of CHAT_PROVIDERS) {
      try {
        const result = streamText({
          model: provider.model,
          system: coreInstruction,
          prompt: userPrompt.content,
          maxRetries: 0,
        });

        // const geminiStream = await gemini.models.generateContentStream({
        //   model: "gemini-3.5-flash-lite",
        //   contents: userPrompt.content,
        //   config: {
        //     systemInstruction: coreInstruction,
        //   },
        // });

        const encoder = new TextEncoder();

        const stream = new ReadableStream({
          async start(controller) {
            try {
              for await (const chunk of result.textStream) {
                const text = chunk;
                if (text) {
                  fullText += text;
                  controller.enqueue(encoder.encode(text));
                }
              }
              await prisma.message.create({
                data: {
                  chatId,
                  content: fullText,
                  role: "model",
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
