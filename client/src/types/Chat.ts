export type Chat = {
  id: number;
  title: string;
  messages: Message[];
  createdAt: Date;
};

export type Message = {
  id: number;
  role: string;
  content: string;
  reaction?: string | null;
};

export type ChatStreamEvent =
  | { type: "text_delta"; text: string }
  | { type: "attempt_reset"; provider: string }
  | { type: "completed" }
  | { type: "failed"; message: string | undefined };
