import { StreamEvent } from "../types/stream";

function sendEvent(
  controller: ReadableStreamDefaultController,
  encoder: TextEncoder,
  event: StreamEvent,
) {
  controller.enqueue(
    encoder.encode(`event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`),
  );
}

export default sendEvent;
