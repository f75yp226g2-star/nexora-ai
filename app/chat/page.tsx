import { ChatApp } from "@/components/chat/chat-app";
import { requirePageSession } from "@/lib/server/guards";
import { bootstrapFor } from "@/lib/server/bootstrap";

export default async function ChatPage() {
  const s = await requirePageSession({ signedOut: "/" });
  return <ChatApp boot={await bootstrapFor(s)} initialConversationId={null} />;
}
