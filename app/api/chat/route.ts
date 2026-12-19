import { body, route } from "@/lib/server/api";
import { getSettings } from "@/lib/server/settings";
import { beginChatTurn, chatInputSchema, type ChatEvent } from "@/lib/server/chat-turn";

export const runtime = "nodejs";
export const maxDuration = 300;

/** Typed chat message → NDJSON stream of ChatEvent (start, notice, sources, reasoning, text, done, error). */
export const POST = route({ auth: "user" }, async ({ req, session }) => {
  const settings = await getSettings();
  const input = await body(req, chatInputSchema);
  const turn = await beginChatTurn(session.user, settings, input, req.signal);
  const encoder = new TextEncoder();
  const stream = new ReadableStream<Uint8Array>({
    async start(controller) {
      const send = (e: ChatEvent) => {
        try {
          controller.enqueue(encoder.encode(JSON.stringify(e) + "\n"));
        } catch {
          // client went away
        }
      };
      await turn.run(send);
      try {
        controller.close();
      } catch {
        // already closed
      }
    },
    cancel() {
      turn.abort();
    },
  });
  return new Response(stream, {
    headers: {
      "Content-Type": "application/x-ndjson; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Accel-Buffering": "no",
    },
  });
});
