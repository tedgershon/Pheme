import type { Metadata } from "next";

export const metadata: Metadata = { title: "Privacy policy | Pheme" };

export default function PrivacyPolicyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-6 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Privacy policy</h1>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">What we collect and why</h2>
        <p>
          When you sign in, Google shares your account ID, email and basic
          profile, including your name and any Google profile picture. Pheme
          uses these details to check eligibility, create your profile and
          recognize you when you return. Cookies keep you signed in. We store
          your last active date and your current and longest login streaks to
          show you how many consecutive days you have visited.
        </p>
        <p>
          We store your market proposals, predictions, votes, disputes and coin
          history to run markets, resolve disputes and calculate balances. Our
          service providers store your account details, activity and uploaded
          photos for us. Our error-reporting provider may receive your Pheme
          account ID when something goes wrong.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">What others can see</h2>
        <p>
          Other users see your username, and your display name if you set one.
          Public leaderboard entries include your username, display name, coin
          totals, win streaks, badges and uploaded photo. Your Andrew ID (taken
          from your email address) is hidden from other users: only you and the
          admins who review markets and manage accounts can see it. Approved
          markets and dispute explanations are also public.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Your choices</h2>
        <p>
          You can change your username or display name, or remove your photo, in
          your profile. Disconnecting Pheme in your{" "}
          <a
            className="underline"
            href="https://myaccount.google.com/connections"
          >
            Google Account settings
          </a>{" "}
          stops future access to Google. Your existing Pheme records are kept.
        </p>
        <p>
          For support, questions about your data or an account deletion request,
          email tedgershon [at] gmail [dot] com.
        </p>
      </section>
    </article>
  );
}
