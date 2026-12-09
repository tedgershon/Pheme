"use client";

import { useEffect, useId, useRef, useState } from "react";
import { CharacterCounter } from "@/components/character-counter";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError, submitContactRequest } from "@/lib/api";
import {
  CONTACT_ADDRESS_MAX,
  CONTACT_MESSAGE_MAX,
  CONTACT_REQUEST_TYPES,
  type ContactFieldErrors,
  type ContactRequestType,
  mapContactFieldErrors,
  validateContact,
} from "@/lib/contact";

const inputClass =
  "w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20";

function FieldError({ id, message }: { id: string; message?: string }) {
  if (!message) return null;
  return (
    <p id={id} className="text-xs text-danger">
      {message}
    </p>
  );
}

export function ContactForm() {
  const id = useId();
  const [replyTo, setReplyTo] = useState("");
  const [requestType, setRequestType] = useState<ContactRequestType>("support");
  const [message, setMessage] = useState("");
  const [website, setWebsite] = useState("");
  const [fieldErrors, setFieldErrors] = useState<ContactFieldErrors>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [sentTo, setSentTo] = useState<string | null>(null);
  const confirmationRef = useRef<HTMLHeadingElement>(null);
  const replyToRef = useRef<HTMLInputElement>(null);
  const messageRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (sentTo) confirmationRef.current?.focus();
  }, [sentTo]);

  const ids = {
    replyTo: `${id}-reply-to`,
    replyToHint: `${id}-reply-to-hint`,
    replyToError: `${id}-reply-to-error`,
    message: `${id}-message`,
    messageError: `${id}-message-error`,
    deletionNote: `${id}-deletion-note`,
    confirmation: `${id}-confirmation`,
  };

  function focusFirstInvalid(errors: ContactFieldErrors) {
    if (errors.reply_to) replyToRef.current?.focus();
    else if (errors.message) messageRef.current?.focus();
  }

  async function handleSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;
    const values = {
      reply_to: replyTo.trim(),
      request_type: requestType,
      message: message.trim(),
      website,
    };
    const errors = validateContact(values);
    setFieldErrors(errors);
    setFormError(null);
    if (Object.keys(errors).length > 0) {
      focusFirstInvalid(errors);
      return;
    }
    setSubmitting(true);
    try {
      await submitContactRequest(values);
      setSentTo(values.reply_to);
    } catch (err) {
      const parsed = parseApiError(
        err,
        "We couldn't send your request. Try again in a few minutes.",
      );
      const { byField, unmapped } = mapContactFieldErrors(parsed.fieldErrors);
      setFieldErrors(byField);
      setFormError(
        Object.keys(byField).length > 0 && unmapped.length === 0
          ? "Check the highlighted fields and try again."
          : (unmapped[0] ?? parsed.message),
      );
      focusFirstInvalid(byField);
    } finally {
      setSubmitting(false);
    }
  }

  function startAnother() {
    setSentTo(null);
    setMessage("");
    setRequestType("support");
    setFieldErrors({});
    setFormError(null);
  }

  if (sentTo) {
    // Focus moves to the heading, so screen readers announce the confirmation.
    return (
      <section
        aria-labelledby={ids.confirmation}
        className="space-y-3 rounded-lg border border-border bg-card p-5"
      >
        <h2
          id={ids.confirmation}
          ref={confirmationRef}
          tabIndex={-1}
          className="text-xl font-semibold outline-none"
        >
          Request sent
        </h2>
        <p>
          Thanks for writing. We’ll reply to{" "}
          <span className="font-medium break-all">{sentTo}</span>.
        </p>
        <Button variant="outline" onClick={startAnother}>
          Send another request
        </Button>
      </section>
    );
  }

  const messageRequired = requestType !== "account_deletion";

  const describedBy = (...parts: (string | false | undefined)[]) =>
    parts.filter(Boolean).join(" ") || undefined;

  return (
    <form
      noValidate
      onSubmit={handleSubmit}
      aria-label="Contact form"
      className="space-y-5"
    >
      <div className="space-y-1.5">
        <label htmlFor={ids.replyTo} className="text-sm font-medium">
          Your email address
        </label>
        <input
          ref={replyToRef}
          id={ids.replyTo}
          name="reply_to"
          type="email"
          autoComplete="email"
          inputMode="email"
          maxLength={CONTACT_ADDRESS_MAX}
          value={replyTo}
          onChange={(e) => {
            setReplyTo(e.target.value);
            setFieldErrors(({ reply_to: _, ...rest }) => rest);
          }}
          aria-required="true"
          aria-invalid={fieldErrors.reply_to ? true : undefined}
          aria-describedby={describedBy(
            ids.replyToHint,
            fieldErrors.reply_to && ids.replyToError,
          )}
          className={`${inputClass}${fieldErrors.reply_to ? " border-danger" : ""}`}
        />
        <p id={ids.replyToHint} className="text-xs text-muted-foreground">
          We’ll reply to this address. It doesn’t have to be your Andrew email.
        </p>
        <FieldError id={ids.replyToError} message={fieldErrors.reply_to} />
      </div>

      <fieldset className="space-y-2">
        <legend className="text-sm font-medium">Request type</legend>
        <div className="grid gap-2 sm:grid-cols-3">
          {CONTACT_REQUEST_TYPES.map((type) => (
            <label
              key={type.value}
              className="flex cursor-pointer gap-2 rounded-lg border border-border p-3 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-primary/30"
            >
              <input
                type="radio"
                name="request_type"
                value={type.value}
                checked={requestType === type.value}
                onChange={() => {
                  setRequestType(type.value);
                  setFieldErrors(({ message: _, ...rest }) => rest);
                }}
                aria-describedby={
                  type.value === "account_deletion" &&
                  requestType === "account_deletion"
                    ? ids.deletionNote
                    : undefined
                }
                className="mt-1 accent-primary"
              />
              <span>
                <span className="block font-medium">{type.label}</span>
                <span className="block text-xs text-muted-foreground">
                  {type.description}
                </span>
              </span>
            </label>
          ))}
        </div>
        {requestType === "account_deletion" && (
          <p
            id={ids.deletionNote}
            className="rounded-lg bg-muted px-3 py-2 text-sm"
          >
            Before we delete anything, we’ll confirm you own the account by
            sending a confirmation request to your @andrew.cmu.edu address.
            Approve this request to proceed.
          </p>
        )}
      </fieldset>

      <div className="space-y-1.5">
        <label htmlFor={ids.message} className="text-sm font-medium">
          Message
          {!messageRequired && (
            <span className="font-normal text-muted-foreground">
              {" "}
              (optional)
            </span>
          )}
        </label>
        <textarea
          ref={messageRef}
          id={ids.message}
          name="message"
          rows={3}
          maxLength={CONTACT_MESSAGE_MAX}
          value={message}
          onChange={(e) => {
            setMessage(e.target.value);
            setFieldErrors(({ message: _, ...rest }) => rest);
          }}
          aria-required={messageRequired}
          aria-invalid={fieldErrors.message ? true : undefined}
          aria-describedby={describedBy(
            fieldErrors.message && ids.messageError,
          )}
          className={`${inputClass} resize-y${fieldErrors.message ? " border-danger" : ""}`}
        />
        <FieldError id={ids.messageError} message={fieldErrors.message} />
        <CharacterCounter value={message} max={CONTACT_MESSAGE_MAX} />
      </div>

      {/* Honeypot: hidden from people and assistive technology. */}
      <div
        aria-hidden="true"
        className="absolute -left-[10000px] h-px w-px overflow-hidden"
      >
        <label>
          Website
          <input
            type="text"
            name="website"
            tabIndex={-1}
            autoComplete="off"
            value={website}
            onChange={(e) => setWebsite(e.target.value)}
          />
        </label>
      </div>

      {formError && (
        <p
          role="alert"
          className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive"
        >
          {formError}
        </p>
      )}

      <Button type="submit" size="lg" disabled={submitting} className="w-full">
        {submitting ? (
          <>
            <Spinner /> Sending…
          </>
        ) : (
          "Send request"
        )}
      </Button>
    </form>
  );
}
