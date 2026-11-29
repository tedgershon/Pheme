import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy | Pheme" };

export default function PrivacyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-6 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Privacy policy</h1>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">When you sign in with Google</h2>
        <p>
          Google shares your account identifier, email address and basic profile
          information, such as your name and picture, with Pheme through
          Supabase Auth. Pheme uses this information to recognize your account,
          check signup eligibility and create your profile. Your email username
          becomes your initial campus ID and your name becomes your initial
          display name. Session cookies keep you signed in.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">
          Your activity and what others see
        </h2>
        <p>
          Pheme records your market proposals, predictions, coin transactions,
          votes and dispute submissions to run markets, calculate results and
          resolve disputes. Administrators can review proposals and disputes.
        </p>
        <p>
          Anyone can browse approved markets and leaderboards. Public
          leaderboard data includes your campus ID, display name, coin totals,
          badges and any profile photo you upload. Dispute explanations can also
          appear publicly. You can change your display name or remove your
          uploaded photo from your profile.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Where your data goes</h2>
        <p>
          Supabase stores account and market records and hosts uploaded photos.
          Vercel processes requests to the website and API. Pheme sends error
          diagnostics to Sentry to investigate failures. Reports can include a
          request identifier and, when signed in, your Pheme account identifier.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">
          Managing your Google connection
        </h2>
        <p>
          You can remove Pheme’s access in your{" "}
          <a
            className="underline"
            href="https://myaccount.google.com/connections"
          >
            Google Account connections
          </a>
          . Disconnecting Google leaves existing Pheme records in place.
        </p>
      </section>
    </article>
  );
}
