export const CATEGORIES = [
  "Buggy",
  "Academics",
  "Greek Life",
  "Sports",
  "Carnival",
  "Clubs",
  "Events",
  "Dining",
];

export function marketTopics(categories: string[]) {
  return categories.filter((category) => category !== "All");
}

export function storedCategories(topics: string[]) {
  return topics.length ? topics : ["All"];
}
