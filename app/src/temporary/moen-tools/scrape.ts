import puppeteer, { type Page } from "puppeteer-core";
import {
  MAP_RECIPE_CATEGORY2,
  PAGE_PAR_ITEM,
  PUPPETEER_LAUNCH_OPTION,
  PUPPETEER_PAGE_VIEWPORT,
  PUPPETEER_USER_AGENT,
} from "../../constants.js";
import {
  getCrystals,
  getMaterials,
  getRecipe,
  getRecipLinks,
  getTotalCount,
} from "../../scraping/recipes/scraping.js";
import { wait, stderr } from "../../utils/index.js";
import { resolveChromePath } from "./browser-path.js";
import {
  CATEGORY3,
  CATEGORY4,
  JOBS,
  type Dataset,
  type Job,
  type JobRecipes,
  listUrl,
  positive,
  recipeLink,
  validateDataset,
} from "./dataset.js";

async function visit(page: Page, target: string): Promise<void> {
  const response = await page.goto(target);
  if (!response?.ok()) throw new Error(`Request failed: ${target}`);
  await wait(1500);

  const expected = new URL(target);
  const actual = new URL(page.url());
  if (
    actual.origin !== expected.origin ||
    actual.pathname !== expected.pathname ||
    [...expected.searchParams].some(
      ([key, value]) => actual.searchParams.get(key) !== value,
    ) ||
    actual.searchParams.has("patch")
  ) {
    throw new Error(`Unexpected page: ${target} -> ${actual.href}`);
  }
}

async function collectJob(page: Page, job: Job): Promise<JobRecipes> {
  await visit(page, listUrl(job).href);
  const total = await getTotalCount(page);
  if (!positive(total)) throw new Error(`Invalid or empty recipe count: ${job}`);

  const links = new Map<string, string>();
  const pageCount = Math.ceil(total / PAGE_PAR_ITEM);
  for (let number = 1; number <= pageCount; number++) {
    // 最初に開いた一覧ページも使用する。
    if (number > 1) await visit(page, listUrl(job, number).href);
    const hrefs = await getRecipLinks(page);
    const expectedCount = Math.min(PAGE_PAR_ITEM, total - (number - 1) * PAGE_PAR_ITEM);
    if (hrefs.length !== expectedCount) {
      throw new Error(`Unexpected recipe count: ${job} page=${number}`);
    }
    for (const href of hrefs) {
      const { id, url } = recipeLink(href);
      if (links.has(id)) throw new Error(`Duplicate recipe link: ${job} ${id}`);
      links.set(id, url);
    }
  }
  if (links.size !== total) throw new Error(`Recipe count mismatch: ${job}`);

  const recipes = [];
  for (const [id, url] of links) {
    await visit(page, url);
    const recipe = await getRecipe(page);
    recipe.id = id;
    recipe.materials = await getMaterials(page);
    recipe.crystals = await getCrystals(page);
    recipes.push(recipe);
  }

  console.error(`${job}: ${recipes.length} recipes collected`);
  return { job, category2: MAP_RECIPE_CATEGORY2[job].id, total, recipes };
}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const checkBrowser = args.length === 1 && args[0] === "--check-browser";
  if (args.length !== 0 && !checkBrowser) {
    throw new Error("Usage: node scrape.js [--check-browser]");
  }
  const executablePath = resolveChromePath();
  const browser = await puppeteer.launch({
    ...PUPPETEER_LAUNCH_OPTION,
    executablePath,
  });
  try {
    const page = await browser.newPage();
    if (checkBrowser) {
      // 外部サイトへアクセスせずに起動とページの描画を確認する。
      await page.setContent("<title>Chrome check</title>");
      if ((await page.title()) !== "Chrome check") {
        throw new Error("Chrome page check failed");
      }
      console.error(`Chrome check OK: ${await browser.version()} (${executablePath})`);
      return;
    }
    await page.setUserAgent(PUPPETEER_USER_AGENT);
    await page.setViewport(PUPPETEER_PAGE_VIEWPORT);
    const dataset: Dataset = { category3: CATEGORY3, category4: CATEGORY4, jobs: [] };
    for (const job of JOBS) {
      dataset.jobs.push(await collectJob(page, job));
    }
    validateDataset(dataset);
    // 全ジョブの収集と検証が完了してから出力する。
    process.stdout.write(`${JSON.stringify(dataset, null, 2)}\n`);
  } finally {
    await browser.close();
  }
}

main().catch((error: unknown) => {
  stderr(error);
  process.exitCode = 1;
});
