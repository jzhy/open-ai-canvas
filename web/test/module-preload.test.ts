import { expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { runInNewContext } from "node:vm";
import { resilientPreload } from "../build/resilient-preload";
import { PageResourceError, prioritizeModuleLoad, warmPreloadResources, withModuleLoadPriority } from "../src/lib/module-preload";

test("资源下载有无进展超时保护", async () => {
    const original = globalThis.fetch;
    try {
        globalThis.fetch = (async (_input, init) => {
            expect(init?.signal).toBeInstanceOf(AbortSignal);
            return new Response("export default 1", { headers: { "Content-Type": "application/javascript" } });
        }) as typeof fetch;
        await warmPreloadResources(["https://assets.example/slow.js"]);
    } finally {
        globalThis.fetch = original;
    }
});

test("连接无响应会有限重试、释放下载槽位，之后可重新加载", async () => {
    const previousFetch = globalThis.fetch;
    const previousTimeout = globalThis.setTimeout;
    let calls = 0;
    let aborted = 0;
    globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => previousTimeout(callback, delay === 15_000 ? 5 : delay, ...args)) as typeof setTimeout;
    globalThis.fetch = ((_input, init) => {
        calls++;
        return new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener(
                "abort",
                () => {
                    aborted++;
                    reject(init.signal!.reason);
                },
                { once: true },
            );
        });
    }) as typeof fetch;
    try {
        const url = "https://assets.example/stalled-headers.js";
        await expect(warmPreloadResources([url])).rejects.toThrow("长时间无响应");
        expect(calls).toBe(3);
        expect(aborted).toBe(3);
        globalThis.fetch = (async () => new Response("export default 1", { headers: { "Content-Type": "application/javascript" } })) as typeof fetch;
        await warmPreloadResources([url]);
    } finally {
        globalThis.fetch = previousFetch;
        globalThis.setTimeout = previousTimeout;
    }
});

test("响应头成功但正文停滞也会退出，持续收到数据的慢下载可以完成", async () => {
    const previousFetch = globalThis.fetch;
    const previousTimeout = globalThis.setTimeout;
    globalThis.setTimeout = ((callback: (...args: unknown[]) => void, delay?: number, ...args: unknown[]) => previousTimeout(callback, delay === 15_000 ? 15 : delay, ...args)) as typeof setTimeout;
    let calls = 0;
    globalThis.fetch = (async (_input, init) => {
        calls++;
        return new Response(
            new ReadableStream({
                start(controller) {
                    init?.signal?.addEventListener("abort", () => controller.error(init.signal!.reason), { once: true });
                },
            }),
            { headers: { "Content-Type": "application/javascript" } },
        );
    }) as typeof fetch;
    try {
        await expect(warmPreloadResources(["https://assets.example/stalled-body.js"])).rejects.toThrow("长时间无响应");
        expect(calls).toBe(3);
        let emitted = 0;
        globalThis.fetch = (async (_input, init) =>
            new Response(
                new ReadableStream({
                    start(controller) {
                        let timer: ReturnType<typeof setTimeout>;
                        const send = () => {
                            controller.enqueue(new TextEncoder().encode("export const x = 1;"));
                            if (++emitted === 8) controller.close();
                            else timer = previousTimeout(send, 4);
                        };
                        init?.signal?.addEventListener(
                            "abort",
                            () => {
                                clearTimeout(timer);
                                controller.error(init.signal!.reason);
                            },
                            { once: true },
                        );
                        timer = previousTimeout(send, 4);
                    },
                }),
                { headers: { "Content-Type": "application/javascript" } },
            )) as typeof fetch;
        await warmPreloadResources(["https://assets.example/progressing.js"]);
        expect(emitted).toBe(8);
    } finally {
        globalThis.fetch = previousFetch;
        globalThis.setTimeout = previousTimeout;
    }
});

test("预热合并并发请求，最多四路下载，503 重试后完成正文读取", async () => {
    const original = globalThis.fetch;
    let active = 0;
    let peak = 0;
    const attempts = new Map<string, number>();
    globalThis.fetch = (async (input) => {
        const url = String(input);
        const count = (attempts.get(url) || 0) + 1;
        attempts.set(url, count);
        active += 1;
        peak = Math.max(peak, active);
        await new Promise((resolve) => setTimeout(resolve, 5));
        active -= 1;
        if (url.endsWith("/0.js") && count === 1) return new Response("unavailable", { status: 503 });
        return new Response("export default 1", { headers: { "Content-Type": "application/javascript" } });
    }) as typeof fetch;
    try {
        const urls = Array.from({ length: 8 }, (_, i) => `https://assets.example/${i}.js`);
        await Promise.all([warmPreloadResources(urls), warmPreloadResources(urls)]);
        expect(peak).toBeLessThanOrEqual(4);
        expect(attempts.get(urls[0])).toBe(2);
        expect([...attempts.values()].reduce((a, b) => a + b)).toBe(9);
    } finally {
        globalThis.fetch = original;
    }
});

test("404 与 HTML 响应立即失败，失败请求不会永久缓存", async () => {
    const original = globalThis.fetch;
    let calls = 0;
    globalThis.fetch = (async () => {
        calls += 1;
        return calls === 1 ? new Response("missing", { status: 404 }) : new Response("<html/>", { headers: { "Content-Type": "text/html" } });
    }) as typeof fetch;
    try {
        const urls = ["https://assets.example/missing.js"];
        await expect(warmPreloadResources(urls)).rejects.toThrow("404");
        await expect(warmPreloadResources(urls)).rejects.toThrow("错误的脚本或样式类型");
        expect(calls).toBe(2);
    } finally {
        globalThis.fetch = original;
    }
});

test("后台最多三路，打开预取中的页面时提升排队资源优先级且复用请求", async () => {
    const original = globalThis.fetch;
    const downloads = new Map<string, () => void>();
    globalThis.fetch = ((input) =>
        new Promise<Response>((resolve) => {
            downloads.set(String(input), () => resolve(new Response("export default 1", { headers: { "Content-Type": "application/javascript" } })));
        })) as typeof fetch;
    const files = Array.from({ length: 6 }, (_, index) => `https://assets.example/priority-${index}.js`);
    try {
        const first = withModuleLoadPriority({ foreground: false }, () => warmPreloadResources(files.slice(0, 4)));
        const priority = { foreground: false };
        const second = withModuleLoadPriority(priority, () => warmPreloadResources([files[0], files[4]]));
        expect([...downloads.keys()]).toEqual(files.slice(0, 3));
        prioritizeModuleLoad(priority);
        expect([...downloads.keys()]).toEqual([files[0], files[1], files[2], files[4]]);
        const foreground = warmPreloadResources([files[5]]);
        expect(downloads.size).toBe(4);
        downloads.get(files[4])!();
        await new Promise((resolve) => setTimeout(resolve, 0));
        expect(downloads.has(files[5])).toBe(true);
        expect(downloads.has(files[3])).toBe(false);
        for (const finish of downloads.values()) finish();
        await new Promise((resolve) => setTimeout(resolve, 0));
        downloads.get(files[3])!();
        await Promise.all([first, second, foreground]);
    } finally {
        globalThis.fetch = original;
    }
});

test("真实 Vite helper 的预热失败沿用可取消的恢复事件，不执行原生 import", async () => {
    const vite = readFileSync(resolve(import.meta.dir, "../node_modules/vite/dist/node/chunks/node.js"), "utf8");
    const start = vite.indexOf("function preload(baseModule, deps, importerUrl) {");
    const end = vite.indexOf("\nfunction getPreloadCode", start);
    expect(start).toBeGreaterThan(0);
    expect(end).toBeGreaterThan(start);
    const transform = resilientPreload().transform as Function;
    const transformed = transform(vite.slice(start, end), "\0vite/preload-helper.js").code.replace('import { PageResourceError, warmPreloadResources } from "@/lib/module-preload";', "").replaceAll("import.meta", "importMeta");
    const events: Event[] = [];
    const failure = new Error("asset 404");
    let cancel = true;
    let imported = false;
    const preload = runInNewContext(`${transformed}; preload`, {
        Event,
        PageResourceError,
        URL,
        importMeta: { url: "https://assets.example/entry.js" },
        assetsURL: (dep: string) => dep,
        warmPreloadResources: async () => {
            throw failure;
        },
        window: {
            dispatchEvent: (event: Event) => {
                events.push(event);
                if (cancel) event.preventDefault();
            },
        },
    });
    const nativeImport = async () => {
        imported = true;
    };
    await preload(nativeImport, ["./missing.js"]);
    expect(events[0].type).toBe("vite:preloadError");
    expect((events[0] as Event & { payload: unknown }).payload).toBe(failure);
    expect(imported).toBe(false);
    cancel = false;
    await expect(preload(nativeImport, ["./missing.js"])).rejects.toThrow("asset 404");
    expect(imported).toBe(false);
});
