"use client";

import { ArrowLeft, Check, Info } from "lucide-react";
import Link from "next/link";
import { useEffect, useMemo, useRef, useState } from "react";
import { CategoryPicker } from "@/components/category-picker";
import { CharacterCounter } from "@/components/character-counter";
import { Button, buttonVariants } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";
import { parseApiError } from "@/lib/api";
import {
  MAX_MARKET_CRITERIA_LENGTH,
  MAX_MARKET_DESCRIPTION_LENGTH,
  MAX_MARKET_LINK_LENGTH,
  MAX_MARKET_OFFICIAL_SOURCE_LENGTH,
  MAX_MARKET_RESOLUTION_LENGTH,
  MAX_MARKET_TITLE_LENGTH,
  storedCategories,
  TIME_ZONE_OPTIONS,
} from "@/lib/constants";
import {
  closeAtPickerBounds,
  describeCloseAt,
  type FieldErrors,
  mapFieldErrors,
  normalizeMarketLink,
  resolveCloseAt,
  validateMarketForm,
} from "@/lib/market-form";
import { MARKET_GUIDELINES_PATH } from "@/lib/market-guidelines";
import { useCreateMarket } from "@/lib/query/mutations/markets";
import { cn } from "@/lib/utils";

function FieldError({
  id,
  message,
  live,
}: {
  id: string;
  message?: string;
  live?: boolean;
}) {
  if (!message) return null;
  return (
    <p
      id={`${id}-error`}
      role={live ? "alert" : undefined}
      className="text-xs text-danger"
    >
      {message}
    </p>
  );
}

function RequiredMark() {
  return (
    <span aria-hidden="true" className="ml-0.5 text-danger">
      *
    </span>
  );
}

const STEPS = [
  {
    label: "Market details",
    title: "Market Details",
    note: "(Public)",
    fields: ["title", "description", "link", "resolution_criteria"],
  },
  {
    label: "Review info",
    title: "Review Information",
    note: "(Admin Only)",
    fields: [
      "official_source",
      "yes_criteria",
      "no_criteria",
      "ambiguity_criteria",
    ],
  },
  {
    label: "Settings",
    title: "Settings",
    note: undefined,
    fields: ["close_at", "close_timezone", "categories"],
  },
] as const;

// Error key -> the control to focus when that field is invalid.
const FIELD_INPUT_IDS: Record<string, string> = {
  title: "title",
  description: "description",
  link: "link",
  resolution_criteria: "resolutionCriteria",
  official_source: "officialSource",
  yes_criteria: "yesCriteria",
  no_criteria: "noCriteria",
  ambiguity_criteria: "ambiguityCriteria",
  close_at: "closeAt",
  close_timezone: "closeTimezone",
  categories: "categories",
};

const DRAFT_KEY = "pheme:create-market-draft";

function stepOf(field: string): number {
  const index = STEPS.findIndex((step) =>
    (step.fields as readonly string[]).includes(field),
  );
  return index === -1 ? STEPS.length - 1 : index;
}

/**
 * Progress bar and step labels. Completed steps are buttons that jump back;
 * the current and upcoming steps are not clickable.
 */
function Stepper({
  step,
  onJump,
}: {
  step: number;
  onJump: (step: number) => void;
}) {
  return (
    <nav aria-label="Progress" className="space-y-3">
      <div className="grid grid-cols-3 gap-0.5" aria-hidden="true">
        {STEPS.map((s, i) => (
          <div
            key={s.label}
            className="h-1.5 overflow-hidden rounded-full bg-border"
          >
            <div
              className="h-full origin-left rounded-full bg-brand-accent transition-transform duration-300 ease-in-out"
              style={{ transform: `scaleX(${i <= step ? 1 : 0})` }}
            />
          </div>
        ))}
      </div>
      <ol className="grid grid-cols-3">
        {STEPS.map((s, i) => {
          const done = i < step;
          const current = i === step;
          const marker = (
            <span
              className={cn(
                "flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-bold",
                done
                  ? "bg-brand-accent text-white"
                  : current
                    ? "border-[1.5px] border-brand-accent text-brand-accent"
                    : "bg-card text-muted-foreground",
              )}
            >
              {done ? (
                <Check aria-hidden="true" className="size-3" strokeWidth={3} />
              ) : (
                i + 1
              )}
            </span>
          );
          return (
            <li key={s.label}>
              {done ? (
                <button
                  type="button"
                  onClick={() => onJump(i)}
                  className="group flex items-center gap-2 text-sm font-semibold"
                >
                  {marker}
                  <span className="group-hover:underline">{s.label}</span>
                  <span className="sr-only">(done, edit)</span>
                </button>
              ) : (
                <span
                  aria-current={current ? "step" : undefined}
                  className={cn(
                    "flex items-center gap-2 text-sm",
                    current
                      ? "font-semibold"
                      : "font-medium text-muted-foreground",
                  )}
                >
                  {marker}
                  {s.label}
                </span>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}

function getBrowserTimeZone(): string {
  return Intl.DateTimeFormat().resolvedOptions().timeZone || "America/New_York";
}

export default function CreateMarketPage() {
  const createMarket = useCreateMarket();

  const [title, setTitle] = useState("");
  const [description, setDescription] = useState("");
  const [closeAt, setCloseAt] = useState("");
  const [closeTimezone, setCloseTimezone] = useState(getBrowserTimeZone);
  const [resolutionCriteria, setResolutionCriteria] = useState("");
  const [officialSource, setOfficialSource] = useState("");
  const [yesCriteria, setYesCriteria] = useState("");
  const [noCriteria, setNoCriteria] = useState("");
  const [ambiguityCriteria, setAmbiguityCriteria] = useState("");
  const [topics, setTopics] = useState<string[]>([]);
  const [link, setLink] = useState("");
  const [errorsByField, setErrorsByField] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  // Picker bounds depend on "now", which differs between server and client
  // render, so they are only set after mount (and not recomputed per render).
  const [mountedAt, setMountedAt] = useState<Date | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [step, setStep] = useState(0);
  const [direction, setDirection] = useState<"next" | "back" | null>(null);
  const stepTitleRef = useRef<HTMLHeadingElement>(null);
  // A field to focus once its step has rendered (validation), else the title.
  const pendingFocus = useRef<string | null>(null);
  const [draftLoaded, setDraftLoaded] = useState(false);

  // The draft survives step changes and reloads until the market is submitted.
  useEffect(() => {
    try {
      const raw = window.localStorage.getItem(DRAFT_KEY);
      if (raw) {
        const d = JSON.parse(raw);
        setTitle(d.title ?? "");
        setDescription(d.description ?? "");
        setLink(d.link ?? "");
        setResolutionCriteria(d.resolutionCriteria ?? "");
        setOfficialSource(d.officialSource ?? "");
        setYesCriteria(d.yesCriteria ?? "");
        setNoCriteria(d.noCriteria ?? "");
        setAmbiguityCriteria(d.ambiguityCriteria ?? "");
        setCloseAt(d.closeAt ?? "");
        if (d.closeTimezone) setCloseTimezone(d.closeTimezone);
        if (Array.isArray(d.topics)) setTopics(d.topics);
        if (Number.isInteger(d.step) && d.step >= 0 && d.step < STEPS.length) {
          setStep(d.step);
        }
      }
    } catch {
      // unreadable draft: start fresh
    }
    setDraftLoaded(true);
  }, []);

  useEffect(() => {
    setMountedAt(new Date());
  }, []);

  const closeAtBounds = useMemo(
    () => (mountedAt ? closeAtPickerBounds(mountedAt, closeTimezone) : null),
    [mountedAt, closeTimezone],
  );

  // What the typed wall time means in the selected zone. The preview below the
  // picker and the submitted close_at both come from this resolution.
  const closeResolution = useMemo(
    () =>
      mountedAt && closeAt
        ? resolveCloseAt(closeAt, closeTimezone, mountedAt)
        : null,
    [mountedAt, closeAt, closeTimezone],
  );
  const closePreview = closeResolution?.ok
    ? describeCloseAt(closeResolution, closeAt, closeTimezone)
    : null;

  useEffect(() => {
    if (!draftLoaded || submitted) return;
    try {
      window.localStorage.setItem(
        DRAFT_KEY,
        JSON.stringify({
          title,
          description,
          link,
          resolutionCriteria,
          officialSource,
          yesCriteria,
          noCriteria,
          ambiguityCriteria,
          closeAt,
          closeTimezone,
          topics,
          step,
        }),
      );
    } catch {
      // storage full or blocked: the form still works without a draft
    }
  }, [
    draftLoaded,
    submitted,
    title,
    description,
    link,
    resolutionCriteria,
    officialSource,
    yesCriteria,
    noCriteria,
    ambiguityCriteria,
    closeAt,
    closeTimezone,
    topics,
    step,
  ]);

  // After a step change: focus the invalid field that caused it, else the
  // step title, and scroll to the top.
  // biome-ignore lint/correctness/useExhaustiveDependencies: runs on step change only
  useEffect(() => {
    if (direction === null && !pendingFocus.current) return;
    const field = pendingFocus.current;
    pendingFocus.current = null;
    if (field) {
      document.getElementById(FIELD_INPUT_IDS[field] ?? field)?.focus();
    } else {
      window.scrollTo({ top: 0 });
      stepTitleRef.current?.focus({ preventScroll: true });
    }
  }, [step]);

  function formValues() {
    return {
      title,
      description,
      closeAt,
      closeTimezone,
      resolutionCriteria,
      officialSource,
      yesCriteria,
      noCriteria,
      ambiguityCriteria,
      link,
    };
  }

  function goToStep(target: number) {
    if (target === step) return;
    setDirection(target > step ? "next" : "back");
    setStep(target);
  }

  /** Show `errors` and move to the first invalid field, on its own step. */
  function showErrors(errors: FieldErrors) {
    setErrorsByField(errors);
    const first = STEPS.flatMap((s) => s.fields as readonly string[]).find(
      (field) => field in errors,
    );
    if (!first) return;
    const target = stepOf(first);
    if (target === step) {
      document.getElementById(FIELD_INPUT_IDS[first] ?? first)?.focus();
    } else {
      pendingFocus.current = first;
      setDirection(target > step ? "next" : "back");
      setStep(target);
    }
  }

  function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (step < STEPS.length - 1) {
      // Next is never disabled: it validates this step and stays on errors.
      const all = validateMarketForm(formValues(), new Date());
      const fields = STEPS[step].fields as readonly string[];
      const stepErrors: FieldErrors = {};
      for (const key of Object.keys(all)) {
        if (fields.includes(key)) stepErrors[key] = all[key];
      }
      if (Object.keys(stepErrors).length > 0) {
        showErrors(stepErrors);
        return;
      }
      setErrorsByField({});
      goToStep(step + 1);
      return;
    }
    void handleSubmit();
  }

  // Clear only the errors of the field being edited so other messages stay visible.
  function clearError(...keys: string[]) {
    setSubmitError(null);
    setErrorsByField((prev) => {
      if (!keys.some((key) => key in prev)) return prev;
      const next = { ...prev };
      for (const key of keys) delete next[key];
      return next;
    });
  }

  function invalid(key: string) {
    const hasError = Boolean(errorsByField[key]);
    return {
      "aria-invalid": hasError || undefined,
      "aria-describedby": hasError ? `${key}-error` : undefined,
    };
  }

  async function handleSubmit() {
    setSubmitError(null);

    const clientErrors = validateMarketForm(formValues(), new Date());
    if (Object.keys(clientErrors).length > 0) {
      showErrors(clientErrors);
      return;
    }
    setErrorsByField({});

    // The preview was resolved against mountedAt. Send exactly that instant;
    // if the clock moved far enough to change it, refresh the preview first.
    const submitResolution = resolveCloseAt(closeAt, closeTimezone, new Date());
    if (
      !closeResolution?.ok ||
      !submitResolution.ok ||
      submitResolution.instant.getTime() !== closeResolution.instant.getTime()
    ) {
      setMountedAt(new Date());
      showErrors({
        close_at:
          "The close time shown has changed. Check it and submit again.",
      });
      return;
    }
    const convertedCloseAt = closeResolution.instant;

    setSubmitting(true);
    try {
      await createMarket.mutateAsync({
        title: title.trim(),
        description: description.trim(),
        close_at: convertedCloseAt.toISOString(),
        close_timezone: closeTimezone,
        resolution_criteria: resolutionCriteria.trim(),
        categories: storedCategories(topics),
        official_source: officialSource.trim(),
        link: normalizeMarketLink(link) || undefined,
        market_type: "binary",
        yes_criteria: yesCriteria.trim(),
        no_criteria: noCriteria.trim(),
        ambiguity_criteria: ambiguityCriteria.trim(),
      });
      setSubmitted(true);
      try {
        window.localStorage.removeItem(DRAFT_KEY);
      } catch {
        // nothing to clean up
      }
    } catch (err) {
      const { code, message, fieldErrors } = parseApiError(
        err,
        "Failed to create market.",
      );
      if (code === "VALIDATION_FAILED" && fieldErrors.length > 0) {
        const { byField, unmapped } = mapFieldErrors(fieldErrors);
        showErrors(byField);
        setSubmitError(unmapped.length > 0 ? unmapped.join(" ") : null);
      } else {
        setErrorsByField({});
        setSubmitError(message);
      }
      setSubmitting(false);
    }
  }

  const baseInputClass =
    "w-full rounded-lg border border-border bg-background px-4 py-2.5 text-sm outline-none transition-colors focus:border-primary focus:ring-2 focus:ring-primary/20";
  const inputClassFor = (key: string, extra = "") =>
    `${baseInputClass}${extra}${errorsByField[key] ? " border-danger" : ""}`;

  if (submitted) {
    return (
      <div className="flex flex-col items-center gap-6 py-10 text-center sm:py-14">
        <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
          Thank you for creating a market!
        </h1>
        <p className="max-w-md text-sm leading-7 text-muted-foreground">
          An admin will now manually review your proposed market. You can view
          its status on your portfolio page.
        </p>
        <Link
          href="/markets"
          className={cn(buttonVariants({ size: "lg" }), "px-7")}
        >
          Go to Markets →
        </Link>
      </div>
    );
  }

  const isLast = step === STEPS.length - 1;
  const current = STEPS[step];

  return (
    <div className="mx-auto max-w-[720px] space-y-6 pt-4 pb-10">
      <div className="space-y-4">
        <Link
          href="/markets"
          className="inline-flex items-center gap-1.5 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="size-4" />
          Back to markets
        </Link>
        <h1 className="text-3xl leading-9 font-bold tracking-[-0.025em]">
          Create a Market
        </h1>
      </div>

      <Stepper step={step} onJump={(target) => goToStep(target)} />

      <form onSubmit={handleFormSubmit} noValidate className="space-y-5">
        <section
          key={step}
          aria-labelledby="step-title"
          className={cn(
            "space-y-4 rounded-xl border border-border bg-card p-4 sm:p-6",
            direction === "back"
              ? "animate-in fade-in-0 slide-in-from-left-3 duration-200 ease-out"
              : direction === "next"
                ? "animate-in fade-in-0 slide-in-from-right-3 duration-200 ease-out"
                : undefined,
          )}
        >
          <h2
            id="step-title"
            ref={stepTitleRef}
            tabIndex={-1}
            className="text-base font-bold outline-none"
          >
            {current.title}
            {current.note && (
              <span className="ml-1.5 text-sm font-normal text-muted-foreground">
                {current.note}
              </span>
            )}
          </h2>
          {step === 0 && (
            <>
              <div className="flex items-start gap-2 rounded-md bg-brand-tint px-3 py-2 text-xs text-brand-tint-foreground">
                <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                <p>
                  Markets must adhere to{" "}
                  <Link
                    href={MARKET_GUIDELINES_PATH}
                    className="rounded-sm underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-current"
                  >
                    our guidelines
                  </Link>
                  : no profanity, calls to violence, or information that
                  identifies a student.
                </p>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="title"
                  className="text-sm font-medium text-foreground"
                >
                  Title
                  <RequiredMark />
                </label>
                <input
                  id="title"
                  type="text"
                  placeholder="Will CMU...?"
                  value={title}
                  onChange={(e) => {
                    setTitle(e.target.value);
                    clearError("title");
                  }}
                  maxLength={MAX_MARKET_TITLE_LENGTH}
                  className={inputClassFor("title")}
                  aria-required="true"
                  {...invalid("title")}
                />
                <FieldError id="title" message={errorsByField.title} />
                <CharacterCounter value={title} max={MAX_MARKET_TITLE_LENGTH} />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="description"
                  className="text-sm font-medium text-foreground"
                >
                  Description
                  <RequiredMark />
                </label>
                <textarea
                  id="description"
                  placeholder="Describe what this market is about..."
                  rows={3}
                  value={description}
                  onChange={(e) => {
                    setDescription(e.target.value);
                    clearError("description");
                  }}
                  maxLength={MAX_MARKET_DESCRIPTION_LENGTH}
                  className={inputClassFor("description", " resize-none")}
                  aria-required="true"
                  {...invalid("description")}
                />
                <FieldError
                  id="description"
                  message={errorsByField.description}
                />
                <CharacterCounter
                  value={description}
                  max={MAX_MARKET_DESCRIPTION_LENGTH}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="link"
                  className="text-sm font-medium text-foreground"
                >
                  Link (optional)
                </label>
                <input
                  id="link"
                  type="text"
                  inputMode="url"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder="example.com/relevant-article"
                  value={link}
                  onChange={(e) => {
                    setLink(e.target.value);
                    clearError("link");
                  }}
                  onBlur={() =>
                    setLink((current) => normalizeMarketLink(current))
                  }
                  maxLength={MAX_MARKET_LINK_LENGTH}
                  className={inputClassFor("link")}
                  {...invalid("link")}
                />
                <FieldError id="link" message={errorsByField.link} />
                <CharacterCounter value={link} max={MAX_MARKET_LINK_LENGTH} />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="resolutionCriteria"
                  className="text-sm font-medium text-foreground"
                >
                  Resolution Criteria
                  <RequiredMark />
                </label>
                <textarea
                  id="resolutionCriteria"
                  placeholder="How will this market be resolved?"
                  rows={2}
                  value={resolutionCriteria}
                  onChange={(e) => {
                    setResolutionCriteria(e.target.value);
                    clearError("resolution_criteria");
                  }}
                  maxLength={MAX_MARKET_RESOLUTION_LENGTH}
                  className={inputClassFor(
                    "resolution_criteria",
                    " resize-none",
                  )}
                  aria-required="true"
                  {...invalid("resolution_criteria")}
                />
                <FieldError
                  id="resolution_criteria"
                  message={errorsByField.resolution_criteria}
                />
                <CharacterCounter
                  value={resolutionCriteria}
                  max={MAX_MARKET_RESOLUTION_LENGTH}
                />
              </div>
            </>
          )}
          {step === 1 && (
            <>
              <div className="flex items-start gap-2 rounded-md bg-brand-tint px-3 py-2 text-xs text-brand-tint-foreground">
                <Info aria-hidden="true" className="mt-0.5 size-3.5 shrink-0" />
                These fields will be reviewed by admins and are not publicly
                displayed.
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="officialSource"
                  className="text-sm font-medium text-foreground"
                >
                  Official Source
                  <RequiredMark />
                </label>
                <input
                  id="officialSource"
                  type="text"
                  placeholder="e.g. CMU news, official website, verified report"
                  value={officialSource}
                  onChange={(e) => {
                    setOfficialSource(e.target.value);
                    clearError("official_source");
                  }}
                  maxLength={MAX_MARKET_OFFICIAL_SOURCE_LENGTH}
                  className={inputClassFor("official_source")}
                  aria-required="true"
                  {...invalid("official_source")}
                />
                <FieldError
                  id="official_source"
                  message={errorsByField.official_source}
                />
                <CharacterCounter
                  value={officialSource}
                  max={MAX_MARKET_OFFICIAL_SOURCE_LENGTH}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="yesCriteria"
                  className="text-sm font-medium text-foreground"
                >
                  Yes Criteria
                  <RequiredMark />
                </label>
                <textarea
                  id="yesCriteria"
                  placeholder="What counts as YES?"
                  rows={2}
                  value={yesCriteria}
                  onChange={(e) => {
                    setYesCriteria(e.target.value);
                    clearError("yes_criteria");
                  }}
                  maxLength={MAX_MARKET_CRITERIA_LENGTH}
                  className={inputClassFor("yes_criteria", " resize-none")}
                  aria-required="true"
                  {...invalid("yes_criteria")}
                />
                <FieldError
                  id="yes_criteria"
                  message={errorsByField.yes_criteria}
                />
                <CharacterCounter
                  value={yesCriteria}
                  max={MAX_MARKET_CRITERIA_LENGTH}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="noCriteria"
                  className="text-sm font-medium text-foreground"
                >
                  No Criteria
                  <RequiredMark />
                </label>
                <textarea
                  id="noCriteria"
                  placeholder="What counts as NO?"
                  rows={2}
                  value={noCriteria}
                  onChange={(e) => {
                    setNoCriteria(e.target.value);
                    clearError("no_criteria");
                  }}
                  maxLength={MAX_MARKET_CRITERIA_LENGTH}
                  className={inputClassFor("no_criteria", " resize-none")}
                  aria-required="true"
                  {...invalid("no_criteria")}
                />
                <FieldError
                  id="no_criteria"
                  message={errorsByField.no_criteria}
                />
                <CharacterCounter
                  value={noCriteria}
                  max={MAX_MARKET_CRITERIA_LENGTH}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="ambiguityCriteria"
                  className="text-sm font-medium text-foreground"
                >
                  Ambiguity Criteria
                  <RequiredMark />
                </label>
                <textarea
                  id="ambiguityCriteria"
                  placeholder="How should ambiguous or partial outcomes be handled?"
                  rows={2}
                  value={ambiguityCriteria}
                  onChange={(e) => {
                    setAmbiguityCriteria(e.target.value);
                    clearError("ambiguity_criteria");
                  }}
                  maxLength={MAX_MARKET_CRITERIA_LENGTH}
                  className={inputClassFor(
                    "ambiguity_criteria",
                    " resize-none",
                  )}
                  aria-required="true"
                  {...invalid("ambiguity_criteria")}
                />
                <FieldError
                  id="ambiguity_criteria"
                  message={errorsByField.ambiguity_criteria}
                />
                <CharacterCounter
                  value={ambiguityCriteria}
                  max={MAX_MARKET_CRITERIA_LENGTH}
                />
              </div>
            </>
          )}
          {step === 2 && (
            <>
              <div className="space-y-1.5">
                <label
                  htmlFor="closeAt"
                  className="text-sm font-medium text-foreground"
                >
                  Close date &amp; time
                  <RequiredMark />
                </label>
                <input
                  id="closeAt"
                  type="datetime-local"
                  value={closeAt}
                  min={closeAtBounds?.min}
                  max={closeAtBounds?.max}
                  onChange={(e) => {
                    setCloseAt(e.target.value);
                    clearError("close_at");
                  }}
                  className={inputClassFor("close_at")}
                  {...invalid("close_at")}
                />
                <FieldError
                  id="close_at"
                  message={
                    errorsByField.close_at ??
                    (closeResolution && !closeResolution.ok
                      ? closeResolution.message
                      : undefined)
                  }
                  live
                />
                <p className="text-xs text-muted-foreground">
                  Selected timezone: {closeTimezone}
                </p>
                {closePreview && (
                  <div
                    id="close-at-preview"
                    className="space-y-0.5 text-xs text-muted-foreground"
                  >
                    <p>{closePreview.summary}</p>
                    {closePreview.note && <p>{closePreview.note}</p>}
                  </div>
                )}
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="closeTimezone"
                  className="text-sm font-medium text-foreground"
                >
                  Close Date Timezone
                </label>
                <select
                  id="closeTimezone"
                  value={closeTimezone}
                  onChange={(e) => {
                    setCloseTimezone(e.target.value);
                    clearError("close_at", "close_timezone");
                  }}
                  className={inputClassFor("close_timezone")}
                  {...invalid("close_timezone")}
                >
                  {!TIME_ZONE_OPTIONS.some(
                    (tz) => tz.value === closeTimezone,
                  ) && (
                    <option value={closeTimezone}>
                      {closeTimezone} (Browser Default)
                    </option>
                  )}
                  {TIME_ZONE_OPTIONS.map((tz) => (
                    <option key={tz.value} value={tz.value}>
                      {tz.label}
                    </option>
                  ))}
                </select>
                <FieldError
                  id="close_timezone"
                  message={errorsByField.close_timezone}
                />
              </div>

              <div className="space-y-1.5">
                <CategoryPicker
                  id="categories"
                  selected={topics}
                  disabled={!mountedAt}
                  invalid={Boolean(errorsByField.categories)}
                  onChange={(next) => {
                    setTopics(next);
                    clearError("categories");
                  }}
                />
                <FieldError
                  id="categories"
                  message={errorsByField.categories}
                />
              </div>
            </>
          )}
        </section>

        {submitError && (
          <p role="alert" className="text-sm font-medium text-danger">
            {submitError}
          </p>
        )}

        <div className="flex items-center justify-between gap-3 border-t border-border pt-5">
          {step === 0 ? (
            <Link
              href="/markets"
              className="px-1 text-sm font-medium text-muted-foreground hover:text-foreground"
            >
              Cancel
            </Link>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="lg"
              className="px-5"
              onClick={() => goToStep(step - 1)}
            >
              ← Back
            </Button>
          )}
          <Button
            type="submit"
            size="lg"
            className={isLast ? "px-8" : "w-36"}
            disabled={submitting}
          >
            {submitting ? <Spinner /> : isLast ? "Submit for Review" : "Next →"}
          </Button>
        </div>
      </form>
    </div>
  );
}
