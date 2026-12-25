"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { ResolutionQueue } from "@/features/admin/resolution/resolution-queue";
import { useMe } from "@/lib/query/queries/auth";

export default function AdminResolutionQueuePage() {
  const router = useRouter();
  const { user } = useMe();
  const isAdmin = user.role === "admin" || user.role === "super_admin";

  const [linkedMarketId, setLinkedMarketId] = useState<string | null>(null);

  useEffect(() => {
    function readHash() {
      const hash = window.location.hash;
      setLinkedMarketId(
        hash.startsWith("#resolve-") ? hash.slice("#resolve-".length) : null,
      );
    }
    readHash();
    window.addEventListener("hashchange", readHash);
    return () => window.removeEventListener("hashchange", readHash);
  }, []);

  // The proxy gates this route server-side; this only covers role preview.
  useEffect(() => {
    if (user.role === "user") router.replace("/");
  }, [user.role, router]);

  if (!isAdmin) return null;

  return (
    <ResolutionQueue currentUserId={user.id} linkedMarketId={linkedMarketId} />
  );
}
