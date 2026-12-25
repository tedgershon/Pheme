"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { UserDirectory } from "@/features/admin/user-directory/user-directory";
import { useMe } from "@/lib/query/queries/auth";

export default function AdminUsersPage() {
  const router = useRouter();
  const { user } = useMe();
  const isSuperAdmin = user.role === "super_admin";

  useEffect(() => {
    if (!isSuperAdmin) {
      router.replace("/admin");
    }
  }, [isSuperAdmin, router]);

  if (!isSuperAdmin) return null;

  return <UserDirectory />;
}
