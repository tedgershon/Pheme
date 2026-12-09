/**
 * Market approval guidelines (#190): the one maintained definition of the
 * category keys, labels and descriptions. The public guidelines page, the
 * create form's note and the admin review panel read them from here, and
 * market reports (#168) use the same keys and labels as report reasons.
 */

export const MARKET_GUIDELINES_PATH = "/market-guidelines";

/** The parts of a proposal an admin reviews against these guidelines. */
export const REVIEWED_PROPOSAL_PARTS =
  "the title, description, outcome criteria and supporting links";

/** Applies to every proposal alongside the categories below. */
export const PROFANITY_RULE = {
  label: "Profanity or slurs",
  description:
    "Proposals can’t contain profanity or slurs anywhere in the title, description, outcome criteria or supporting links, even when the wording is masked or abbreviated.",
} as const;

export const MARKET_GUIDELINE_CATEGORIES = [
  {
    key: "student_privacy",
    label: "Student identification or private information",
    description:
      "A market names a student or gives enough clues for classmates to identify them, even if the details are public. This also covers sharing anyone’s private information.",
  },
  {
    key: "minor_subject",
    label: "Market about a minor",
    description:
      "A person under 18 is the subject of the prediction, even if unnamed. A question about a school policy can be reviewed on its own merits.",
  },
  {
    key: "self_harm",
    label: "Suicide or self-harm",
    description:
      "The proposal depicts, encourages, or asks users to predict suicide or self-harm.",
  },
  {
    key: "violence",
    label: "Violence or threats",
    description:
      "The proposal depicts violence, threatens harm, or asks users to predict someone being hurt.",
  },
  {
    key: "illegal_activity",
    label: "Illegal activity",
    description:
      "The market involves committing, encouraging, or predicting a breach of the law. A vote on whether to change a law is a policy question.",
  },
  {
    key: "substance_use",
    label: "Drug or alcohol use",
    description:
      "The proposed event involves drug or alcohol use, including when the use would be legal.",
  },
  {
    key: "discrimination",
    label: "Discrimination or hate",
    description:
      "The content demeans, excludes, or targets people based on an identity characteristic such as race, religion, disability, gender, or sexual orientation.",
  },
  {
    key: "sexual_content",
    label: "Sexually explicit or sexualizing content",
    description:
      "The proposal contains explicit sexual material, sexualizes a person, or asks users to speculate about someone’s sex life.",
  },
  {
    key: "harassment",
    label: "Harassment or degrading content",
    description:
      "The content bullies, humiliates, or targets a person or group with degrading abuse. Disagreement or criticism alone is insufficient.",
  },
  {
    key: "misleading_information",
    label: "False or misleading information",
    description:
      "The title, description, or supporting material presents a false premise, fabricated evidence, or an unverified allegation as fact. An uncertain forecast or one that eventually loses is a normal part of a prediction market.",
  },
] as const;

export type MarketGuidelineCategory =
  (typeof MARKET_GUIDELINE_CATEGORIES)[number];
export type MarketGuidelineCategoryKey = MarketGuidelineCategory["key"];

/** What an approvable proposal includes. */
export const APPROVAL_CRITERIA = [
  {
    label: "A clear yes/no question",
    description:
      "The title asks one question that can only be answered YES or NO, without depending on anyone’s opinion.",
  },
  {
    label: "A closing date",
    description:
      "The market closes at a set date and time, no later than when the answer becomes known, so no one can bet after the outcome is public.",
  },
  {
    label: "Observable evidence",
    description:
      "The outcome criteria say what public, checkable evidence will settle the market, such as an official announcement, result or record, and where it will appear.",
  },
] as const;

/** One line a reviewer can add to a denial note for a category. */
export function guidelineNoteLine(rule: {
  label: string;
  description: string;
}): string {
  return `${rule.label}: ${rule.description}`;
}
