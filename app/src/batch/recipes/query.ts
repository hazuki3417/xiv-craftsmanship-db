import { type Recipe } from "./../../types/index.js";
import { PoolClient } from "pg";

export interface CreateRecipeDataArgs {
  client: PoolClient;
  recipe: Recipe;
  option: {
    job: string;
  };
}

export const createRecipeData = async (args: CreateRecipeDataArgs) => {
  const { client, recipe, option } = args;
  try {
    const target = await client.query<{
      id: string;
      name: string;
      level: number;
    }>("SELECT * FROM items WHERE name = $1", [recipe.name]);

    if (target.rowCount === 0) {
      throw new Error(`Item not found: ${recipe.name}`);
    }

    const item = target.rows[0];

    await client.query(
      `
      INSERT INTO public.recipes (
        id,
        item_id,
        "level",
        pieces,
        job
      )
      VALUES ($1, $2, $3, $4, $5)
      ON CONFLICT (id)
      DO UPDATE SET
        "level" = EXCLUDED."level",
        pieces = EXCLUDED.pieces
      `,
      [recipe.id, item.id, recipe.level, recipe.pieces, option.job],
    );

    // During incremental imports, update classification for affected items.
    // The batch finalizer recalculates all flags after all recipes are written.
      await client.query(
        "UPDATE public.items SET is_craftable = true WHERE id = $1",
        [item.id],
      );
      await client.query(
        `UPDATE public.items SET is_crystal = true WHERE id = ANY($1::text[])`,
        [recipe.crystals.map((crystal) => crystal.id)],
      );

    // NOTE: recipe_idに紐づくitem_treeを一旦削除してから再登録する（item_treeの主キーが自動生成のため）
    await client.query(`DELETE FROM public.item_tree WHERE recipe_id = $1`, [
      recipe.id,
    ]);

    for (const crystal of recipe.crystals) {
      await client.query(
        `INSERT INTO public.item_tree(id, recipe_id, parent_item_id, child_item_id, quantity, "type")VALUES(uuid_generate_v4(),$1, $2, $3, $4, $5);`,
        [recipe.id, item.id, crystal.id, crystal.quantity, "crystal"],
      );
    }

    for (const material of recipe.materials) {
      await client.query(
        `INSERT INTO public.item_tree(id, recipe_id, parent_item_id, child_item_id, quantity, "type")VALUES(uuid_generate_v4(),$1, $2, $3, $4, $5);`,
        [recipe.id, item.id, material.id, material.quantity, "material"],
      );
    }
  } catch (error) {
    throw error;
  }
};

/**
 * Full reconciliation at the end of every recipe import, in the same transaction.
 * Incomplete imports cannot make updated craftability visible to the API.
 */
export const finalizeRecipeImport = async (client: PoolClient): Promise<void> => {
  await client.query(`
    UPDATE public.items AS item
    SET is_craftable = EXISTS (
      SELECT 1 FROM public.recipes AS recipe WHERE recipe.item_id = item.id
    ),
    is_crystal = EXISTS (
      SELECT 1 FROM public.item_tree AS usage
      WHERE usage.child_item_id = item.id AND usage.type = 'crystal'
    );
  `);
  await client.query(`
    DO $$
    BEGIN
      IF EXISTS (
        SELECT 1 FROM public.items WHERE is_craftable AND is_crystal
      ) THEN
        RAISE EXCEPTION 'Items cannot be both craftable and crystal';
      END IF;
      IF EXISTS (
        SELECT 1 FROM public.item_tree AS usage
        JOIN public.items AS item ON item.id = usage.child_item_id
        WHERE (usage.type = 'crystal') <> item.is_crystal
          OR usage.type NOT IN ('material', 'crystal')
      ) THEN
        RAISE EXCEPTION 'Inconsistent material/crystal usage in item_tree';
      END IF;
    END $$;
  `);
  await client.query("REFRESH MATERIALIZED VIEW public.crafts");
};
