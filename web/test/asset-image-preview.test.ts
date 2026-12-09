import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("the asset detail viewer loads originals, refreshes expired addresses and recovers from missing-resource errors", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/asset-image-preview.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 25000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 30000);
