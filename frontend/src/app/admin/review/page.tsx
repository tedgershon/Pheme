"use client";

import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect } from "react";
import { Spinner } from "@/components/ui/spinner";
import { ProposalReview } from "@/features/admin/proposal-review/proposal-review";
import { useMe } from "@/lib/query/queries/auth";

function AdminReviewPageContent() {
  const router = useRouter();
  const { user } = useMe();
  const marketId = useSearchParams().get("marketId");

  useEffect(() => {
    if (user.role === "user") {
      router.replace("/");
    }
  }, [user.role, router]);

  if (user.role === "user") return null;

  return <ProposalReview key={marketId} linkedMarketId={marketId} />;
}

export default function AdminReviewPage() {
  return (
    <Suspense
      fallback={
        <div className="space-y-5">
          <section>
            <h1 className="text-3xl font-bold tracking-tight">
              Approve New Markets
            </h1>
          </section>
          <div className="flex justify-center py-12">
            <Spinner className="size-6" />
          </div>
        </div>
      }
    >
      <AdminReviewPageContent />
    </Suspense>
  );
}
