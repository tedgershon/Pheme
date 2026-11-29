import type { Metadata } from "next";

export const metadata: Metadata = { title: "Terms of service | Pheme" };

export default function TermsOfServicePage() {
  return (
    <article className="mx-auto max-w-2xl space-y-4 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Terms of service</h1>
      <p>
        Anyone can browse Pheme’s campus prediction markets. To participate,
        sign in with an eligible CMU Google account or an account approved by a
        Pheme administrator.
      </p>
      <p>
        Predictions use Tartan Coins. These virtual coins have no cash value.
        You cannot buy them or exchange them for money.
      </p>
      <p>
        Before making a prediction, read the market’s closing time and rules for
        deciding the outcome. You cannot bet on a market you created.
        Participants can challenge an outcome. If an administrator rules that
        the outcome is ambiguous, participants get their stakes back.
      </p>
    </article>
  );
}
