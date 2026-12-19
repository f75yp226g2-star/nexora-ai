import { AdminAudit } from "@/components/admin/audit";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "admin" });
  return <AdminAudit />;
}
