import { AdminFeedback } from "@/components/admin/feedback";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "staff" });
  return <AdminFeedback />;
}
