import type { Metadata } from "next";
import Link from "next/link";
import { CONTACT_PATH } from "@/features/contact/contact";

export const metadata: Metadata = { title: "Privacy policy | Pheme" };

const linkClass = "underline underline-offset-2";

export default function PrivacyPolicyPage() {
  return (
    <article className="mx-auto max-w-2xl space-y-6 py-6 leading-relaxed">
      <h1 className="text-3xl font-bold">Privacy policy</h1>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">What we collect and why</h2>
        <p>
          When you sign in, Google shares your name, email address and profile
          picture. Pheme uses these details to check eligibility, create your
          profile and recognize you when you return. We also store your last
          active date, your current and longest login streaks, and track what
          you do on Pheme, such as your market proposals, predictions, and coin
          balance.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">What others can see</h2>
        <p>
          Other users can see your username, display name, profile photo, Tartan
          Coins, badges and rankings, along with the markets you create and your
          predictions. Your Andrew ID and email address are hidden from other
          users.
        </p>
      </section>
      <section className="space-y-2">
        <h2 className="text-xl font-semibold">Your choices</h2>
        <p>
          You can change your username, display name or photo in your profile.
          Disconnecting Pheme in your{" "}
          <a
            className={linkClass}
            href="https://myaccount.google.com/connections"
          >
            Google Account settings
          </a>{" "}
          stops Pheme from using your Google sign-in but does not delete your
          account.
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
