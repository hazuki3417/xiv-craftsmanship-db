import { MAP_RECIPE_CATEGORY2 } from "../../constants.js";
import type { Recipe, RecipeCategory2 } from "../../types/index.js";

export const JOBS = [
  "carpenter",
  "blacksmith",
  "armorer",
  "goldsmith",
  "leatherworker",
  "tailor",
  "alchemist",
  "cook",
] as const satisfies readonly RecipeCategory2[];

export type Job = (typeof JOBS)[number];

const ORIGIN = "https://jp.finalfantasyxiv.com";
const RECIPE_PATH = "/lodestone/playguide/db/recipe/";
export const CATEGORY3 = "c7";
export const CATEGORY4 = "55";

export interface JobRecipes {
  job: Job;
  category2: number;
  total: number;
  recipes: Recipe[];
}

export interface Dataset {
  category3: typeof CATEGORY3;
  category4: typeof CATEGORY4;
  jobs: JobRecipes[];
}

export function listUrl(job: Job, page?: number): URL {
  const url = new URL(RECIPE_PATH, ORIGIN);
  url.searchParams.set("category2", String(MAP_RECIPE_CATEGORY2[job].id));
  url.searchParams.set("category3", CATEGORY3);
  url.searchParams.set("category4", CATEGORY4);
  if (page !== undefined) url.searchParams.set("page", String(page));
  return url;
}

export function recipeLink(href: string): { id: string; url: string } {
  const url = new URL(href, ORIGIN);
  const match = /^\/lodestone\/playguide\/db\/recipe\/([0-9a-f]+)\/?$/.exec(
    url.pathname,
  );
  if (url.origin !== ORIGIN || !match || url.search || url.hash) {
    throw new Error(`Unexpected recipe link: ${href}`);
  }
  return { id: match[1], url: url.href };
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function text(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}

function id(value: unknown): value is string {
  return text(value) && /^[0-9a-f]+$/.test(value);
}

export function positive(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

function ingredient(value: unknown): boolean {
  return (
    record(value) &&
    id(value.id) &&
    text(value.name) &&
    positive(value.quantity)
  );
}

function validRecipe(value: unknown): value is Recipe {
  return (
    record(value) &&
    id(value.id) &&
    text(value.name) &&
    positive(value.level) &&
    positive(value.pieces) &&
    Array.isArray(value.materials) &&
    value.materials.length > 0 &&
    value.materials.every(ingredient) &&
    Array.isArray(value.crystals) &&
    value.crystals.every(ingredient)
  );
}

// 8ジョブの取得件数と内容を確認してから投入する。
export function validateDataset(value: unknown): asserts value is Dataset {
  if (
    !record(value) ||
    value.category3 !== CATEGORY3 ||
    value.category4 !== CATEGORY4 ||
    !Array.isArray(value.jobs) ||
    value.jobs.length !== JOBS.length
  ) {
    throw new Error("Invalid Moen tools dataset");
  }

  const seenJobs = new Set<Job>();
  const seenRecipes = new Set<string>();
  for (const group of value.jobs) {
    if (!record(group)) throw new Error("Invalid job group");
    const job = JOBS.find((candidate) => candidate === group.job);
    if (
      !job ||
      seenJobs.has(job) ||
      group.category2 !== MAP_RECIPE_CATEGORY2[job].id ||
      !positive(group.total) ||
      !Array.isArray(group.recipes) ||
      group.recipes.length !== group.total
    ) {
      throw new Error(`Invalid job or recipe count: ${String(group.job)}`);
    }
    seenJobs.add(job);
    for (const recipe of group.recipes) {
      if (!validRecipe(recipe) || seenRecipes.has(recipe.id)) {
        throw new Error(`Invalid or duplicate recipe: ${job} ${JSON.stringify(recipe)}`);
      }
      seenRecipes.add(recipe.id);
    }
  }
}
