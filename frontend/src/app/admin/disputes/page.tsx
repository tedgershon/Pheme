"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Spinner } from "@/components/ui/spinner";
import {
  DisputeCases,
  type StatusFilter,
} from "@/features/admin/resolution/dispute-cases";
import { useMe } from "@/lib/query/queries/auth";

function showStatus(filter: StatusFilter) {
  const url = new URL(window.location.href);
  if (filter === "all") url.searchParams.delete("status");
  else url.searchParams.set("status", filter);
  window.history.replaceState(null, "", url);
}

function AdminDisputeCasesContent() {
  const router = useRouter();
  const { user } = useMe();
  const status = useSearchParams().get("status");
  const filter: StatusFilter =
    status === "disputed" || status === "admin_review" ? status : "all";
  const isAdmin = user.role === "admin" || user.role === "super_admin";

  // The proxy gates this route server-side; this only covers role preview.
  useEffect(() => {
    if (user.role === "user") router.replace("/");
  }, [user.role, router]);

  if (!isAdmin) return null;

  return <DisputeCases filter={filter} onFilterChange={showStatus} />;
}

export default function AdminDisputeCasesPage() {
  return (
    <Suspense fallback={<Spinner className="size-6" />}>
      <AdminDisputeCasesContent />
    </Suspense>
  );
}
