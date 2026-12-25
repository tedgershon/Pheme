"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";
import { CreatorFollowUp } from "@/features/admin/resolution/creator-follow-up";
import { useMe } from "@/lib/query/queries/auth";

export default function CreatorFollowUpPage() {
  const router = useRouter();
  const { user } = useMe();
  const isAdmin = user.role === "admin" || user.role === "super_admin";

  useEffect(() => {
    if (!isAdmin) router.replace("/");
  }, [isAdmin, router]);

  if (!isAdmin) return null;

  return <CreatorFollowUp />;
}
