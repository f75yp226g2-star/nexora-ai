import { notFound } from "next/navigation";
import { ChatApp } from "@/components/chat/chat-app";
import { requirePageSession } from "@/lib/server/guards";
import { bootstrapFor } from "@/lib/server/bootstrap";

export default async function ConversationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const s = await requirePageSession({ signedOut: "/" });
  return <ChatApp boot={await bootstrapFor(s)} initialConversationId={id} />;
}
