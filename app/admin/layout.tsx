import { AdminShell } from "@/components/admin/shell";
import { requirePageSession } from "@/lib/server/guards";

export const metadata = { robots: { index: false } };

export default async function AdminLayout({ children }: { children: React.ReactNode }) {
  const s = await requirePageSession({ role: "staff" });
  return <AdminShell role={s.user.role}>{children}</AdminShell>;
}
