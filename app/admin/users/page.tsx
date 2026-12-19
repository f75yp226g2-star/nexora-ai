import { AdminUsers } from "@/components/admin/users";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "admin" });
  return <AdminUsers />;
}
