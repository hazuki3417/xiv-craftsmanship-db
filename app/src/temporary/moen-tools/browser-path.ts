import { accessSync, constants, readdirSync, statSync } from "node:fs";
import { isAbsolute, join } from "node:path";

function isExecutable(path: string): boolean {
  try {
    accessSync(path, constants.X_OK);
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

// PuppeteerのDockerイメージにインストールされたChromeを使用する。
// Chromeのバージョンを実行パスに固定しない。
export function resolveChromePath(
  env: NodeJS.ProcessEnv = process.env,
): string {
  const explicit = env.PUPPETEER_EXECUTABLE_PATH;
  if (explicit) {
    if (!isAbsolute(explicit) || !isExecutable(explicit)) {
      throw new Error(`Invalid PUPPETEER_EXECUTABLE_PATH: ${explicit}`);
    }
    return explicit;
  }

  // scrapingコンテナはrootで実行されるため、HOMEには依存しない。
  const cacheDir =
    env.PUPPETEER_CACHE_DIR || "/home/pptruser/.cache/puppeteer";
  const chromeDir = join(cacheDir, "chrome");
  const candidates: string[] = [];
  let builds: string[];
  try {
    builds = readdirSync(chromeDir);
  } catch (cause) {
    throw new Error(
      `Cannot read Chrome cache: ${chromeDir}. Set PUPPETEER_EXECUTABLE_PATH to the installed Chrome executable.`,
      { cause },
    );
  }
  for (const build of builds) {
    const executable = join(chromeDir, build, "chrome-linux64", "chrome");
    if (isExecutable(executable)) candidates.push(executable);
  }
  if (candidates.length !== 1) {
    throw new Error(
      `Expected exactly one Chrome executable under ${chromeDir}; found ${candidates.length}. ` +
        "Set PUPPETEER_EXECUTABLE_PATH to the installed Chrome executable.",
    );
  }
  return candidates[0];
}
