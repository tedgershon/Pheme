"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { DashboardStats } from "@/features/admin/dashboard/dashboard-stats";
import { MarketQueueLinks } from "@/features/admin/dashboard/market-queues";
import { useMe } from "@/lib/query/queries/auth";

export default function AdminPage() {
  const router = useRouter();
  const { user } = useMe();

  const isAdmin = user.role === "admin" || user.role === "super_admin";
  const isSuperAdmin = user.role === "super_admin";

  useEffect(() => {
    if (user.role === "user") {
      router.replace("/");
    }
  }, [user.role, router]);

  if (!isAdmin) return null;

  return (
    <div className="space-y-6">
      <h1 className="text-3xl font-bold tracking-tight">Admin Dashboard</h1>
      <MarketQueueLinks />
      <DashboardStats isSuperAdmin={isSuperAdmin} />
    </div>
  );
}
