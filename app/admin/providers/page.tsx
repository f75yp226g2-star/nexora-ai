import { AdminProviders } from "@/components/admin/providers";
import { requirePageSession } from "@/lib/server/guards";

export default async function Page() {
  await requirePageSession({ role: "admin" });
  return <AdminProviders />;
}
