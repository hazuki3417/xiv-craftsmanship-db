import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { resolveChromePath } from "../../dist/temporary/moen-tools/browser-path.js";
import {
  JOBS,
  listUrl,
  recipeLink,
  validateDataset,
} from "../../dist/temporary/moen-tools/dataset.js";
import { importDataset } from "../../dist/temporary/moen-tools/import-data.js";

function dataset() {
  return {
    category3: "c7",
    category4: "55",
    jobs: JOBS.map((job, category2) => ({
      job,
      category2,
      total: 1,
      recipes: [
        {
          id: `a${category2}`,
          name: `fixture-${category2}`,
          level: 90,
          pieces: 1,
          materials: [{ id: "ba", name: "material", quantity: 2 }],
          crystals: [{ id: "ca", name: "crystal", quantity: 3 }],
        },
      ],
    })),
  };
}

function fakeClient({ existing = false, missing = false, failTree = false, failFinalize = false } = {}) {
  const calls = [];
  const client = {
    async query(sql, params = []) {
      const normalized = sql.replace(/\s+/g, " ").trim();
      calls.push({ sql: normalized, params });
      if (normalized.startsWith("SELECT i.name, r.job")) {
        return { rows: existing && params[0] === "a0"
          ? [{ name: "fixture-0", job: "木工師" }]
          : [] };
      }
      if (normalized.startsWith("SELECT id FROM public.items")) {
        return { rows: missing && params[0] === "fixture-1" ? [] : [{ id: "bb" }] };
      }
      if (failTree && normalized.startsWith("INSERT INTO public.item_tree")) {
        throw new Error("missing material");
      }
      if (failFinalize && normalized === "SELECT public.finalize_catalog()") {
        throw new Error("finalizer failed");
      }
      return { rows: [] };
    },
  };
  return { client, calls };
}

test("URL uses exactly the eight job categories and fixed Moen tools categories", () => {
  assert.equal(JOBS.length, 8);
  for (const [index, job] of JOBS.entries()) {
    assert.equal(
      listUrl(job).href,
      `https://jp.finalfantasyxiv.com/lodestone/playguide/db/recipe/?category2=${index}&category3=c7&category4=55`,
    );
    assert.equal(listUrl(job, 2).searchParams.get("page"), "2");
    assert.equal(listUrl(job).searchParams.has("patch"), false);
  }
});

test("only recipe detail links on the expected origin are accepted", () => {
  assert.deepEqual(recipeLink("/lodestone/playguide/db/recipe/a0/"), {
    id: "a0",
    url: "https://jp.finalfantasyxiv.com/lodestone/playguide/db/recipe/a0/",
  });
  assert.throws(() => recipeLink("https://example.org/lodestone/playguide/db/recipe/a0/"));
  assert.throws(() => recipeLink("/lodestone/playguide/db/item/a0/"));
  assert.throws(() => recipeLink("/lodestone/playguide/db/recipe/?category2=0"));
});

test("validates all eight job groups and rejects incomplete or duplicated records", () => {
  assert.doesNotThrow(() => validateDataset(dataset()));
  for (const mutate of [
    (d) => { d.category4 = "54"; },
    (d) => { d.jobs.pop(); },
    (d) => { d.jobs[0].total = 0; },
    (d) => { d.jobs[0].total = 2; },
    (d) => { d.jobs[0].category2 = 6; },
    (d) => { d.jobs[0].recipes[0].pieces = null; },
    (d) => { d.jobs[0].recipes[0].materials = []; },
    (d) => { d.jobs[0].recipes[0].crystals[0].quantity = -1; },
    (d) => { d.jobs[0].recipes[0].id = "a1"; },
    (d) => { d.jobs[1] = structuredClone(d.jobs[0]); },
  ]) {
    const data = dataset();
    mutate(data);
    assert.throws(() => validateDataset(data));
  }
});

test("inserts only missing recipes and their ingredient rows; dry run rolls back", async () => {
  const { client, calls } = fakeClient({ existing: true });
  assert.deepEqual(await importDataset(client, dataset(), false), { inserted: 7, skipped: 1 });
  assert.equal(calls[0].sql, "BEGIN");
  assert.equal(calls.at(-2).sql, "SELECT public.finalize_catalog()");
  assert.equal(calls.at(-1).sql, "ROLLBACK");
  const inserts = calls.filter(({ sql }) => sql.startsWith("INSERT INTO public.recipes"));
  assert.equal(inserts.length, 7);
  assert.equal(inserts.some(({ params }) => params[0] === "a0"), false);
  const trees = calls.filter(({ sql }) => sql.startsWith("INSERT INTO public.item_tree"));
  assert.equal(trees.length, 14);
  assert.deepEqual(trees[0].params, ["a1", "bb", "ca", 3, "crystal"]);
  assert.deepEqual(trees[1].params, ["a1", "bb", "ba", 2, "material"]);
  assert.equal(calls.some(({ sql }) => /^(UPDATE|DELETE)/.test(sql)), false);
});

test("apply commits only after finalization", async () => {
  const { client, calls } = fakeClient();
  assert.deepEqual(await importDataset(client, dataset(), true), { inserted: 8, skipped: 0 });
  assert.equal(calls.at(-2).sql, "SELECT public.finalize_catalog()");
  assert.equal(calls.at(-1).sql, "COMMIT");
});

test("existing recipe ID with a different identity is rejected", async () => {
  const { client, calls } = fakeClient({ existing: true });
  const data = dataset();
  data.jobs[0].recipes[0].name = "different";
  await assert.rejects(importDataset(client, data, true), (error) =>
    error.cause.message.includes("different output item or job"));
  assert.equal(calls.at(-1).sql, "ROLLBACK");
});

test("missing output, missing ingredient or finalizer failure rolls everything back", async () => {
  for (const option of ["missing", "failTree", "failFinalize"]) {
    const { client, calls } = fakeClient({ [option]: true });
    await assert.rejects(importDataset(client, dataset(), true));
    assert.equal(calls.at(-1).sql, "ROLLBACK");
    assert.equal(calls.some(({ sql }) => sql === "COMMIT"), false);
  }
});

test("invalid dataset is rejected before the transaction", async () => {
  const { client, calls } = fakeClient();
  const data = dataset();
  data.jobs.pop();
  await assert.rejects(importDataset(client, data, true));
  assert.equal(calls.length, 0);
});

test("resolves Chrome without assuming a fixed browser version", (t) => {
  const cache = mkdtempSync(join(tmpdir(), "moen-chrome-"));
  t.after(() => rmSync(cache, { recursive: true, force: true }));
  const executable = join(cache, "chrome", "linux-999.0.0.0", "chrome-linux64", "chrome");
  mkdirSync(dirname(executable), { recursive: true });
  writeFileSync(executable, "", { mode: 0o755 });
  assert.equal(resolveChromePath({ PUPPETEER_CACHE_DIR: cache }), executable);
  assert.equal(resolveChromePath({ PUPPETEER_EXECUTABLE_PATH: executable }), executable);

  const other = join(cache, "chrome", "linux-998.0.0.0", "chrome-linux64", "chrome");
  mkdirSync(dirname(other), { recursive: true });
  writeFileSync(other, "", { mode: 0o755 });
  assert.throws(() => resolveChromePath({ PUPPETEER_CACHE_DIR: cache }), /found 2/);
  assert.equal(
    resolveChromePath({ PUPPETEER_CACHE_DIR: cache, PUPPETEER_EXECUTABLE_PATH: other }),
    other,
  );
  assert.throws(
    () => resolveChromePath({ PUPPETEER_EXECUTABLE_PATH: join(cache, "missing") }),
    /Invalid PUPPETEER_EXECUTABLE_PATH/,
  );
  rmSync(executable);
  rmSync(other);
  assert.throws(() => resolveChromePath({ PUPPETEER_CACHE_DIR: cache }), /found 0/);
});
