import type { Metadata } from "next";
import { ContactForm } from "@/features/contact/contact-form";

export const metadata: Metadata = { title: "Contact Pheme | Pheme" };

export default function ContactPage() {
  return (
    <article className="mx-auto max-w-xl space-y-6 py-6 leading-relaxed">
      <header className="space-y-2">
        <h1 className="text-3xl font-bold">Contact Pheme</h1>
        <p>
          Ask for help, ask about your data, or request that we delete your
          account. You don’t need to sign in, so you can use this form even if
          you can’t reach your account.
        </p>
      </header>
      <ContactForm />
    </article>
  );
}
