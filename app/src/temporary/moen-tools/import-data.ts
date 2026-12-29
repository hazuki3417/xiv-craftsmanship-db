import type { PoolClient } from "pg";
import { MAP_RECIPE_CATEGORY2 } from "../../constants.js";
import type { Recipe } from "../../types/index.js";
import { type Dataset, validateDataset } from "./dataset.js";

async function insertRecipe(
  client: PoolClient,
  recipe: Recipe,
  job: string,
): Promise<boolean> {
  const existing = await client.query<{ name: string; job: string }>(
    `SELECT i.name, r.job FROM public.recipes r
     JOIN public.items i ON i.id = r.item_id WHERE r.id = $1`,
    [recipe.id],
  );
  if (existing.rows.length > 0) {
    const row = existing.rows[0];
    if (row.name !== recipe.name || row.job !== job) {
      throw new Error("Existing recipe ID has a different output item or job");
    }
    return false;
  }

  const item = await client.query<{ id: string }>(
    "SELECT id FROM public.items WHERE name = $1",
    [recipe.name],
  );
  if (item.rows.length !== 1) throw new Error(`Item not found: ${recipe.name}`);
  const itemId = item.rows[0].id;

  await client.query(
    `INSERT INTO public.recipes (id, item_id, "level", pieces, job)
     VALUES ($1, $2, $3, $4, $5)`,
    [recipe.id, itemId, recipe.level, recipe.pieces, job],
  );

  for (const [type, ingredients] of [
    ["crystal", recipe.crystals],
    ["material", recipe.materials],
  ] as const) {
    for (const ingredient of ingredients) {
      // 子アイテムが未登録の場合は、外部キー制約によって処理が中断される。
      await client.query(
        `INSERT INTO public.item_tree
         (recipe_id, parent_item_id, child_item_id, quantity, "type")
         VALUES ($1, $2, $3, $4, $5)`,
        [recipe.id, itemId, ingredient.id, ingredient.quantity, type],
      );
    }
  }
  return true;
}

export async function importDataset(
  client: PoolClient,
  dataset: Dataset,
  apply: boolean,
): Promise<{ inserted: number; skipped: number }> {
  validateDataset(dataset);
  let inserted = 0;
  let skipped = 0;
  await client.query("BEGIN");
  try {
    // 登録済みか確認してから追加する間、ほかの処理によるrecipesの変更を防ぐ。
    await client.query("LOCK TABLE public.recipes IN SHARE ROW EXCLUSIVE MODE");
    for (const group of dataset.jobs) {
      const job = MAP_RECIPE_CATEGORY2[group.job].label;
      for (const recipe of group.recipes) {
        try {
          if (await insertRecipe(client, recipe, job)) inserted++;
          else skipped++;
        } catch (error) {
          throw new Error(
            `Import failed: ${group.job} ${recipe.id} ${recipe.name}`,
            { cause: error },
          );
        }
      }
    }

    if (inserted > 0) await client.query("SELECT public.finalize_catalog()");
    await client.query(apply ? "COMMIT" : "ROLLBACK");
    return { inserted, skipped };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  }
}
