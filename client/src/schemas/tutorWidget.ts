import { z } from "zod";

export const QuizWidgetSchema = z.object({
  type: z.literal("quiz"),
  question: z.string().min(1),
  options: z.array(z.string().min(1)).length(4),
  correctIndex: z.number().int().min(0).max(3),
  explanation: z.string().min(1),
});

export type QuizWidget = z.infer<typeof QuizWidgetSchema>;
