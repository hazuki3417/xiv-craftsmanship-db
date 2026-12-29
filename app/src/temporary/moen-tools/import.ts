import { readFile } from "node:fs/promises";
import { postgresql, stderr } from "../../utils/index.js";
import { validateDataset } from "./dataset.js";
import { importDataset } from "./import-data.js";

async function main(): Promise<void> {
  const [, , path, flag, ...extra] = process.argv;
  if (!path || (flag !== undefined && flag !== "--apply") || extra.length > 0) {
    throw new Error("Usage: node import.js <dataset.json> [--apply]");
  }
  const dataset: unknown = JSON.parse(await readFile(path, "utf8"));
  validateDataset(dataset);
  const client = await postgresql.connect();
  try {
    const apply = flag === "--apply";
    const result = await importDataset(client, dataset, apply);
    console.log(JSON.stringify({ mode: apply ? "committed" : "dry-run (rolled back)", ...result }));
  } finally {
    client.release();
  }
}

main()
  .catch((error: unknown) => {
    // エラーの原因（未登録アイテムや外部キー違反）も出力する。
    stderr(error, {
      cause: error instanceof Error && error.cause instanceof Error
        ? error.cause.message
        : undefined,
    });
    process.exitCode = 1;
  })
  .finally(() => postgresql.end());
