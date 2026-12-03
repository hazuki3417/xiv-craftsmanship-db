import { postgresql, stderr, stdout } from "../../utils/index.js";
import { type Recipe } from "../../types/index.js";
import { createRecipeData, finalizeRecipeImport } from "./query.js";
import fs from "fs";
import readline from "readline";

export interface EngineArgs {
  path: string;
  option: {
    job: string;
  };
}

export const engine = async (args: EngineArgs) => {
  const { path, option } = args;
  const client = await postgresql.connect();
  try {
    await client.query("BEGIN");
    const stream = fs.createReadStream(path, "utf8");
    const rl = readline.createInterface({
      input: stream,
      crlfDelay: Infinity,
    });

    for await (const line of rl) {
      if (!line.trim()) continue;
      let recipe: Recipe;
      try {
        recipe = JSON.parse(line) as Recipe;
      } catch (error) {
        stderr(`error: parse error. ${line}\n`);
        throw error;
      }
      await createRecipeData({ client, recipe, option });
      stdout(`success: ${JSON.stringify(recipe)}\n`);
    }
    // Update authoritative flags and the search view as one committed batch.
    await finalizeRecipeImport(client);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK"); // エラーが発生した場合はロールバック
    throw error;
  } finally {
    client.release(); // クライアントを解放
  }
};
