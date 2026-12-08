import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("creation results and selected images reopen the original preview after closing", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/creation-image-preview.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 40000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 45000);
