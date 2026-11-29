import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms of use | Pheme" };

export default function TermsPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-4 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Terms of use</h1>
      <p>
        Pheme is a campus prediction market for the CMU community. Anyone can
        browse markets. To participate, sign in with an eligible CMU Google
        account or an account approved by a Pheme administrator.
      </p>
      <p>
        Predictions use Tartan Coins. These virtual coins have no monetary value
        and cannot be purchased or redeemed for money.
      </p>
      <p>
        Each market lists its closing time and resolution criteria. Read them
        before predicting. Creators cannot bet on their own markets. Outcomes
        are subject to Pheme’s resolution and dispute process. When an
        administrator resolves a market as ambiguous, participants receive their
        stakes back.
      </p>
    </article>
  );
}
