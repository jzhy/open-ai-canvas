import { expect, test } from "bun:test";
import { resolve } from "node:path";

test("long creation histories mount recent messages and retain navigation and scroll position", () => {
    const result = Bun.spawnSync([process.execPath, "test", "./test/fixtures/creation-thread-messages.harness.tsx"], { cwd: resolve(import.meta.dir, ".."), timeout: 20000 });
    const output = new TextDecoder().decode(result.stdout) + new TextDecoder().decode(result.stderr);
    expect(result.exitCode, output).toBe(0);
    expect(output).toContain("0 fail");
}, 25000);
