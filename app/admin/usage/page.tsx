import { AdminUsage } from "@/components/admin/usage";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "admin" });
  return <AdminUsage />;
}
