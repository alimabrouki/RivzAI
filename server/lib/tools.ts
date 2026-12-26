import { tool, type InferUITools, type UIMessage } from "ai";
import { z } from "zod/v4";

export const tutorTools = {
  renderStepByStep: tool({
    description: "Break down the subject problem into step-by-step blocks",
    inputSchema: z.object({
      theoremUsed: z.string(),
      steps: z.array(
        z.object({
          title: z.string(),
          latex: z.string(),
          explanation: z.string(),
        }),
      ),
    }),
  }),
};

export type TutorTools = InferUITools<typeof tutorTools>;
export type TutorUIMessage = UIMessage<never, never, TutorTools>;
