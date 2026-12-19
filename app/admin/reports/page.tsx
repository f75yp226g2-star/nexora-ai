import { AdminReports } from "@/components/admin/reports";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "staff" });
  return <AdminReports />;
}
