export type StreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "attempt_reset"; provider: string }
  | { type: "completed" }
  | { type: "failed"; message: string };
