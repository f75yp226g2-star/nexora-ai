import { redirect } from "next/navigation";
import { AdminOverview } from "@/components/admin/overview";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  const s = await requirePageSession({ role: "staff" });
  if (s.user.role !== "admin") redirect("/admin/reports");
  return <AdminOverview />;
}
