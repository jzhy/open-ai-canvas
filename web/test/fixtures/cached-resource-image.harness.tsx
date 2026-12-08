import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import { readFileSync } from "node:fs";

const dom = new Window({ url: "http://localhost/create" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    sessionStorage: dom.sessionStorage,
    HTMLElement: dom.HTMLElement,
    HTMLImageElement: dom.HTMLImageElement,
    Element: dom.Element,
    Node: dom.Node,
    IS_REACT_ACT_ENVIRONMENT: true,
}))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
class PendingImage {
    decoding = "";
    complete = false;
    naturalWidth = 0;
    src = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    removeAttribute() {}
}
Object.defineProperty(globalThis, "Image", { configurable: true, value: PendingImage });
const { act, StrictMode } = await import("react");
const { createRoot } = await import("react-dom/client");
const { apiClient } = await import("../../src/services/api/request");
const { clearResourceAccessCache } = await import("../../src/services/api/resources");
const { CachedResourceImage } = await import("../../src/components/cached-resource-image");
const { prepareCanvasImage, canvasImagePreparationStats } = await import("../../src/services/canvas-image-loader");
const previousAdapter = apiClient.defaults.adapter;
afterAll(() => {
    apiClient.defaults.adapter = previousAdapter;
    dom.happyDOM.abort();
});
async function waitFor(check: () => boolean) {
    for (let i = 0; i < 30 && !check(); i++)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
}
function adapter(variant: string, url: (call: number) => string) {
    let calls = 0;
    const requests: unknown[] = [];
    apiClient.defaults.adapter = async (config) => {
        const entries = JSON.parse(String(config.data));
        requests.push(...entries);
        calls++;
        return {
            status: 200,
            statusText: "OK",
            config,
            headers: {},
            data: {
                code: 0,
                data: {
                    items: entries.map((entry: { resourceId: string; variant: string }) => ({
                        resourceId: entry.resourceId,
                        access: { resourceId: entry.resourceId, requestedVariant: entry.variant, actualVariant: variant, url: url(calls), delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() },
                    })),
                },
            },
        };
    };
    return requests;
}

test("the real result styles keep the thumbnail container visible at full size", () => {
    const css = readFileSync(new URL("../../src/styles/globals.css", import.meta.url), "utf8");
    const rules = [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)]
        .filter((match) => {
            const selector = match[1].trim();
            return (
                selector.startsWith(".creation-image-result span,") ||
                selector.startsWith(".creation-image-result >") ||
                selector.startsWith(".creation-home :is(.creation-image-result, .creation-video-result):not(") ||
                selector === ".cached-resource-image-shell"
            );
        })
        .map((match) => `${match[1]}{${match[2]}}`)
        .join("\n");
    const style = document.createElement("style");
    style.textContent = rules;
    document.head.append(style);
    const host = document.createElement("div");
    host.className = "creation-home";
    host.innerHTML = '<button class="creation-image-result" data-media-state="loading"><span class="cached-resource-image-shell"><img /></span><span class="zoom-icon"></span></button>';
    document.body.append(host);
    try {
        const shell = host.querySelector(".cached-resource-image-shell")!;
        expect(dom.getComputedStyle(shell).display).not.toBe("none");
        host.querySelector("button")!.setAttribute("data-media-state", "loaded");
        expect(dom.getComputedStyle(shell).opacity).not.toBe("0");
        expect(dom.getComputedStyle(shell).width).not.toBe("27px");
    } finally {
        style.remove();
        host.remove();
    }
});

test("thumbnail mounts while four other images are pending, emits load, and never requests original", async () => {
    clearResourceAccessCache();
    const controller = new AbortController();
    const pending = Array.from({ length: 4 }, (_, i) => prepareCanvasImage(`/slow-${i}`, controller.signal).catch(() => undefined));
    expect(canvasImagePreparationStats().active).toBe(4);
    const requests = adapter("thumbnail", () => "/signed-thumbnail");
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let loaded = 0;
    try {
        await act(async () =>
            root.render(
                <StrictMode>
                    <CachedResourceImage storageKey="resource:chat-image" src="/original-url" variant="thumbnail" eager onLoad={() => loaded++} />
                </StrictMode>,
            ),
        );
        await waitFor(() => Boolean(host.querySelector("img[src]")));
        const image = host.querySelector("img");
        expect(image, "thumbnail should be visible without completing the preparation queue").not.toBeNull();
        expect(image!.getAttribute("src")).toContain("signed-thumbnail");
        expect(canvasImagePreparationStats().queued).toBe(0);
        await act(async () => image!.dispatchEvent(new dom.Event("load")));
        expect(loaded).toBe(1);
        expect(requests).toEqual([{ resourceId: "chat-image", purpose: "display", variant: "thumbnail" }]);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        controller.abort();
        await Promise.all(pending);
    }
});

test("native thumbnail error renews its URL once, then uses original if its derivative still fails", async () => {
    clearResourceAccessCache();
    const requests = adapter("thumbnail", (call) => `/thumbnail-${call}`);
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let failed = 0;
    try {
        await act(async () => root.render(<CachedResourceImage storageKey="resource:retry-chat" variant="thumbnail" eager onLoadFailure={() => failed++} />));
        await waitFor(() => Boolean(host.querySelector("img")));
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("error")));
        await waitFor(() => Boolean(host.querySelector('img[src*="thumbnail-2"]')));
        expect(failed).toBe(0);
        adapter("original", () => "/original-fallback");
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("error")));
        await waitFor(() => Boolean(host.querySelector('img[src*="original-fallback"]')));
        expect(requests).toHaveLength(2);
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("error")));
        expect(failed).toBe(1);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("changing from a thumbnail to a selected original requests the original variant", async () => {
    clearResourceAccessCache();
    const requests: string[] = [];
    apiClient.defaults.adapter = async (config) => {
        const entries = JSON.parse(String(config.data));
        return {
            status: 200,
            statusText: "OK",
            config,
            headers: {},
            data: {
                code: 0,
                data: {
                    items: entries.map((entry: { resourceId: string; variant: string }) => {
                        requests.push(entry.variant);
                        return {
                            resourceId: entry.resourceId,
                            access: { resourceId: entry.resourceId, requestedVariant: entry.variant, actualVariant: entry.variant, url: `/image-${entry.variant}`, delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() },
                        };
                    }),
                },
            },
        };
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(<CachedResourceImage storageKey="resource:selection" variant="thumbnail" eager />));
        await waitFor(() => Boolean(host.querySelector('img[src*="thumbnail"]')));
        await act(async () => root.render(<CachedResourceImage storageKey="resource:selection" variant="original" eager />));
        await waitFor(() => Boolean(host.querySelector('img[src*="original"]')));
        expect(host.querySelector("img")?.getAttribute("src")).toContain("image-original");
        expect(requests).toEqual(["thumbnail", "original"]);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
