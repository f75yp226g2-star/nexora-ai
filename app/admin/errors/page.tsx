import { AdminErrors } from "@/components/admin/errors";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "admin" });
  return <AdminErrors />;
}
