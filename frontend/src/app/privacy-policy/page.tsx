import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_PATH } from "@/lib/contact";

export const metadata: Metadata = { title: "Privacy policy | Pheme" };

const linkClass = "underline underline-offset-2";

export default function PrivacyPolicyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-6 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Privacy policy</h1>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">What we collect and why</h2>
        <p>
          When you sign in with Google, Google shares your Google account ID,
          email address, name and profile picture. Our sign-in provider keeps
          them with your sign-in record. Pheme uses your email address to check
          that you can join and takes your Andrew ID from it. Pheme does not
          show your Google name or picture: a new profile starts with a
          suggested username, no display name and no photo. Cookies keep you
          signed in, and your browser stores a few settings, such as an unsent
          market draft and whether you have seen today’s coin claim.
        </p>
        <p>
          We store your username, display name, any photo you upload, your
          Andrew ID and your role. To run markets and calculate balances, we
          also store your market proposals and their review notes, predictions,
          votes, challenges, Tartan Coin transactions, badges and notifications.
          We store your last active date and your current and longest login
          streaks to show you how many days in a row you have visited.
        </p>
        <p>
          If you use the contact form, we receive your reply address, request
          type and message by email so we can answer you. They are not added to
          your Pheme account.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">What others can see</h2>
        <p>
          Anyone, including visitors who are not signed in, can see your
          username, display name, uploaded photo, Tartan Coin balance, role and
          badges. Leaderboards show these details with your rankings, coin
          totals and win streaks. Approved markets you create, and your
          predictions and votes on public markets, are public and linked to your
          account, so others can match them to your username. The text of a
          challenge is public, but only admins can see who filed it.
        </p>
        <p>
          Your Andrew ID and email address are hidden from other users. You can
          see your Andrew ID, and admins see it only where they need it to
          review markets, handle challenges and manage accounts. Your login
          streaks, notifications, and pending or denied proposals are visible
          only to you and, for proposals, to admins.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Service providers</h2>
        <p>
          Supabase stores our database, sign-in records and uploaded photos.
          Vercel hosts the website and receives the usual details of each
          request, such as your IP address. Sentry receives error reports, which
          may include your Pheme account ID but not your email address or Andrew
          ID. Our email provider delivers contact form requests to us. Google
          handles sign-in.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Your choices</h2>
        <p>
          You can change your username or display name, or remove your photo, in
          your profile. Disconnecting Pheme in your{" "}
          <a
            className={linkClass}
            href="https://myaccount.google.com/connections"
          >
            Google Account settings
          </a>{" "}
          stops Pheme from using your Google sign-in until you sign in again. It
          does not delete your Pheme account or records.
        </p>
        <p>
          An account deletion request starts a review. We first confirm that you
          own the account, usually by asking you to write from its
          @andrew.cmu.edu address. We then tell you what we will delete and
          anything we must keep, such as records that other users’ markets and
          balances depend on.
        </p>
        <p>
          For support, questions about your data or an account deletion request,{" "}
          <Link className={linkClass} href={CONTACT_PATH}>
            fill out the form here
          </Link>
          .
        </p>
      </section>
    </article>
  );
}
