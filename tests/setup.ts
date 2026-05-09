import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const dir = mkdtempSync(join(tmpdir(), "pipein-test-"));
process.env.PIPEIN_DB = join(dir, "test.db");
process.env.PIPEIN_INGEST_SECRET = "test-ingest-secret";

process.on("exit", () => {
  try {
    rmSync(dir, { recursive: true, force: true });
  } catch {
    /* best-effort cleanup */
  }
});
