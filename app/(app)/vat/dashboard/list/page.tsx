import { Suspense } from "react";
import DashboardListView from "@/components/DashboardListView";

export default function DashboardListPage() {
  return (
    <Suspense fallback={<div className="note">Loading…</div>}>
      <DashboardListView />
    </Suspense>
  );
}
