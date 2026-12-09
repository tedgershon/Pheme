import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_PATH } from "@/lib/contact";

export const metadata: Metadata = { title: "Terms of service | Pheme" };

const linkClass = "underline underline-offset-2";

export default function TermsOfServicePage() {
  return (
    <article className="mx-auto max-w-2xl space-y-6 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Terms of service</h1>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Who can use Pheme</h2>
        <p>
          Anyone can browse Pheme’s public markets and leaderboards without an
          account. To create markets, make predictions, vote or claim coins,
          sign in with a Google account that uses an @andrew.cmu.edu email
          address.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Tartan Coins</h2>
        <p>
          Predictions use Tartan Coins, a virtual currency with no cash value.
          Tartan Coins cannot be bought, sold or cashed out, or exchanged for
          money or anything else of value. New accounts start with 1,000 coins,
          and you can claim more once a day while your balance is under 5,000.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Creating markets</h2>
        <p>
          Markets must follow our{" "}
          <Link className={linkClass} href="/market-guidelines">
            market creation guidelines
          </Link>
          . An admin reviews every proposed market before it opens and can
          approve it, edit it or deny it.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Predictions</h2>
        <p>
          Before making a prediction, read the market’s closing time and its
          rules for deciding the outcome. You cannot bet on a market you
          created, and a prediction cannot be withdrawn once placed. Winning
          predictions share the market’s pool in proportion to their stakes.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Outcomes and challenges</h2>
        <p>
          After a market closes, its creator proposes the outcome or opens a
          24-hour community vote, in which the creator cannot vote. If the
          creator does neither within 72 hours, an admin can propose the outcome
          with evidence. Anyone except the person who proposed an outcome can
          challenge it within 24 hours. A challenge starts a 48-hour vote in
          which the creator and anyone who bet on the market cannot vote. If a
          vote gets fewer than three votes or ends in a tie, an admin who did
          not create the market or propose its outcome decides it.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Refunds</h2>
        <p>
          If an admin rules that the outcome is ambiguous, every stake is
          refunded. If nobody predicted the winning outcome, every stake is
          refunded. If a market should have stopped taking predictions earlier,
          for example because the outcome became known before it closed, an
          admin can refund the predictions placed after that point.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Questions</h2>
        <p>
          For questions about these terms, use our{" "}
          <Link className={linkClass} href={CONTACT_PATH}>
            contact form
          </Link>
          .
        </p>
      </section>
    </article>
  );
}
