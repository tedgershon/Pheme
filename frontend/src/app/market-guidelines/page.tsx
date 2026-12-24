import type { Metadata } from "next";
import Link from "next/link";
import {
  APPROVAL_CRITERIA,
  MARKET_GUIDELINE_CATEGORIES,
  PROFANITY_RULE,
  REVIEWED_PROPOSAL_PARTS,
} from "@/features/market-proposals/market-guidelines";

export const metadata: Metadata = {
  title: "Market approval guidelines | Pheme",
};

const linkClass =
  "font-medium underline underline-offset-2 rounded-sm focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current";

export default function MarketGuidelinesPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-8 py-6 leading-relaxed">
      <header className="space-y-3">
        <h1 className="text-3xl font-bold">Market approval guidelines</h1>
        <p>
          An admin reviews every proposed market before it is published. These
          guidelines apply to {REVIEWED_PROPOSAL_PARTS}. The admin can approve a
          proposal, edit it before approving, or deny it with a note explaining
          why. Your proposals and any notes appear on your portfolio.
        </p>
      </header>

      <section aria-labelledby="approval-criteria" className="space-y-3">
        <h2 id="approval-criteria" className="text-xl font-semibold">
          What an approvable market includes
        </h2>
        <ul className="list-disc space-y-2 pl-5">
          {APPROVAL_CRITERIA.map((item) => (
            <li key={item.label}>
              <span className="font-semibold">{item.label}.</span>{" "}
              {item.description}
            </li>
          ))}
        </ul>
        <div className="space-y-2 rounded-lg border border-border bg-card p-4 text-sm">
          <p className="font-semibold">Example</p>
          <p>
            “Will the university announce extended library hours by Friday?” is
            a clear question, but it does not say which announcement counts.
            Name the official source and the date to make it verifiable:
          </p>
          <p className="border-l-2 border-border pl-3 text-muted-foreground">
            Resolves YES if University Libraries or the university’s official
            news page announces extended library hours by 11:59 p.m. Eastern on
            the Friday the market closes. Resolves NO otherwise.
          </p>
        </div>
      </section>

      <section aria-labelledby="not-approved" className="space-y-3">
        <h2 id="not-approved" className="text-xl font-semibold">
          What we don’t approve
        </h2>
        <p>An admin denies a proposal that breaks any of the rules below.</p>
        <dl className="space-y-4">
          <div id="profanity" className="scroll-mt-20">
            <dt className="font-semibold">{PROFANITY_RULE.label}</dt>
            <dd>{PROFANITY_RULE.description}</dd>
          </div>
          {MARKET_GUIDELINE_CATEGORIES.map((category) => (
            <div key={category.key} id={category.key} className="scroll-mt-20">
              <dt className="font-semibold">{category.label}</dt>
              <dd>{category.description}</dd>
            </div>
          ))}
        </dl>
        <div className="space-y-2 rounded-lg border border-border bg-card p-4 text-sm">
          <p className="font-semibold">Example</p>
          <p>
            A market does not need a name to identify someone. A prediction
            about the conduct of “the only student in a particular campus role”
            points to one person, so it identifies them even without a name.
          </p>
        </div>
      </section>

      <p>
        Ready to propose one?{" "}
        <Link href="/markets/create" className={linkClass}>
          Create a market
        </Link>
      </p>
    </article>
  );
}
