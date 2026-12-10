// Seed categories (shared contract) + color helpers.
// Firestore stores each category's LIGHT color; known seed categories switch
// to their dark variant through CSS custom properties defined in globals.css.

import seed from "../../../../shared/categories.json";

export interface SeedCategory {
  id: string;
  key: string;
  icon: { material: string; sfSymbol: string };
  color: { light: string; dark: string };
  sortOrder: number;
}

export const seedCategories: SeedCategory[] = seed.categories;

/** Household `categories` map entry (see shared/schema.md). */
export interface CategoryDef {
  key?: string;
  name?: string;
  icon: string;
  color: string;
  sortOrder: number;
  /** Whether spending here counts against the period budget. Absent ⇒ true,
   * so categories created before this existed keep counting. */
  countsToBudget?: boolean;
  /** Archived: kept, so its expenses still show its name, but offered for
   * nothing new — and the security rules refuse a new expense in it. Written
   * only when true; absent ⇒ active. */
  archived?: boolean;
}

export function isArchived(def: CategoryDef | undefined): boolean {
  return def?.archived === true;
}

/**
 * The categories a form may offer, by sortOrder: every active one, plus
 * `keep` — the one the thing being edited is already in — even when it is
 * archived, so editing an old expense never moves it somewhere else.
 */
export function offeredForEntry(
  categories: Record<string, CategoryDef>,
  keep?: string,
): [string, CategoryDef][] {
  return Object.entries(categories)
    .filter(([id, def]) => !isArchived(def) || id === keep)
    .sort(([, a], [, b]) => a.sortOrder - b.sortOrder);
}

/** Absent means "counts" — only an explicit false opts a category out. */
export function countsToBudget(def: CategoryDef | undefined): boolean {
  return def?.countsToBudget !== false;
}

/** Ids of the categories that count against the budget. Used both to filter
 * loaded expenses and to bound the server-side total for past periods. */
export function budgetCategoryIds(
  categories: Record<string, CategoryDef>,
): string[] {
  return Object.entries(categories)
    .filter(([, def]) => countsToBudget(def))
    .map(([id]) => id);
}

/**
 * Ids of the categories that do NOT count against the budget, or null when
 * every one counts — the shape the server-side totals take. A total is
 * everything minus these, so an expense whose category no longer exists
 * counts, as it does in every sum on screen (2026-12-10 review, IOS-27).
 */
export function unbudgetedCategoryIds(
  categories: Record<string, CategoryDef>,
): string[] | null {
  const ids = Object.entries(categories)
    .filter(([, def]) => !countsToBudget(def))
    .map(([id]) => id);
  return ids.length === 0 ? null : ids;
}

/** True when every category counts — the common case, where totals need no
 * category filtering at all. */
export function allCategoriesCount(
  categories: Record<string, CategoryDef>,
): boolean {
  return Object.values(categories).every((def) => countsToBudget(def));
}

/**
 * Whether an expense's category counts against the budget — the filter every
 * budget figure on screen applies: Inicio's spent and remaining, the
 * carry-over, and Estadísticas' pace line.
 *
 * The pace line skipped it, so a household with a category that does not
 * count (rent, say) saw the line over budget on Estadísticas while Inicio said
 * comfortable. One function now, so the two screens cannot disagree again.
 */
export function inBudgetFilter(
  categories: Record<string, CategoryDef>,
): (categoryId: string) => boolean {
  if (allCategoriesCount(categories)) return () => true;
  // Excluded, not included: a category that has since been deleted is not
  // known NOT to count, so its expenses count — as iOS always counted them,
  // and as the server totals now do (IOS-27).
  const out = new Set(unbudgetedCategoryIds(categories));
  return (categoryId) => !out.has(categoryId);
}

/** The categories map to store on a new household document. */
export function seedCategoriesMap(): Record<string, CategoryDef> {
  const map: Record<string, CategoryDef> = {};
  for (const cat of seedCategories) {
    map[cat.id] = {
      key: cat.key,
      icon: cat.icon.material,
      color: cat.color.light,
      sortOrder: cat.sortOrder,
    };
  }
  return map;
}

const seedById = new Map(seedCategories.map((c) => [c.id, c]));

/**
 * Most values a Firestore `in` filter accepts. The budget total is one
 * server-side SUM aggregation filtered by `categoryId in [...]`, so this is a
 * hard ceiling on how many categories can count towards a budget — go past it
 * and the aggregation throws at runtime, for whoever has that many, on a query
 * nothing else exercises.
 */
export const FIRESTORE_IN_LIMIT = 30;

/**
 * Rules cap: households/{id}.categories map may hold at most 30 entries.
 *
 * The number is deliberately the `in` limit and not a product decision, which
 * is what categories.test.ts pins: raising the cap in the rules without
 * rewriting the aggregation is the mistake this exists to catch.
 */
export const MAX_CATEGORIES = 30;

/** The 8 seed palette colors (light variants) offered for custom categories. */
export const CATEGORY_PALETTE: string[] = seedCategories.map(
  (c) => c.color.light,
);

/** Curated Material Symbols for custom categories. */
export const CATEGORY_ICONS: string[] = [
  "shopping_basket",
  "local_cafe",
  "restaurant",
  "directions_bus",
  "home",
  "favorite",
  "movie",
  "shopping_bag",
  "pets",
  "flight",
  "fitness_center",
  "school",
  "redeem",
  "local_gas_station",
  "checkroom",
  "savings",
];

/**
 * The category a form preselects: the first one its dropdown lists, which
 * is by sortOrder. "" when there are none.
 */
export function firstCategoryId(categories: Record<string, CategoryDef>): string {
  return offeredForEntry(categories)[0]?.[0] ?? "";
}

/**
 * Random id for a custom category. Plain lowercase alphanumerics so the id
 * is safe inside a Firestore field path ("categories.<id>").
 */
export function newCategoryId(existing: Record<string, unknown>): string {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  for (;;) {
    const bytes = crypto.getRandomValues(new Uint8Array(10));
    let id = "c";
    for (const byte of bytes) id += alphabet[byte % alphabet.length];
    if (!(id in existing)) return id;
  }
}

/**
 * Theme-aware CSS color for a category: seed categories resolve through a
 * CSS variable (light/dark pair from categories.json); custom categories
 * use their stored literal color.
 */
export function categoryColor(id: string, def: CategoryDef): string {
  if (def.key !== undefined && seedById.has(id)) return `var(--cat-${id})`;
  return def.color;
}

/** Icon-circle background: category color at 14% (light) / 16% (dark). */
export function categoryCircleBg(id: string, def: CategoryDef): string {
  return `color-mix(in srgb, ${categoryColor(id, def)} var(--cat-circle-alpha), transparent)`;
}

/** Member avatar color, swapped to its dark variant via CSS vars when the
 * stored color is one of the two known member colors. */
export function memberColor(stored: string): string {
  const upper = stored.toUpperCase();
  if (upper === "#2A6FDB") return "var(--member-blue)";
  if (upper === "#E0447C") return "var(--member-pink)";
  return stored;
}

/** Creator gets blue, joiner gets pink (design tokens). */
export const CREATOR_COLOR = "#2A6FDB";
export const JOINER_COLOR = "#E0447C";
