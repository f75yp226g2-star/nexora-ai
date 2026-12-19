import { AdminSettings } from "@/components/admin/settings";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "admin" });
  return <AdminSettings />;
}
