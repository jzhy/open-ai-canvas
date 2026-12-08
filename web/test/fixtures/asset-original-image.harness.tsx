import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";

const dom = new Window({ url: "http://localhost/assets" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    localStorage: dom.localStorage,
    sessionStorage: dom.sessionStorage,
    HTMLElement: dom.HTMLElement,
    HTMLImageElement: dom.HTMLImageElement,
    HTMLInputElement: dom.HTMLInputElement,
    SVGElement: dom.SVGElement,
    Element: dom.Element,
    Node: dom.Node,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
const queuedImages: unknown[] = [];
// Keep real loader jobs pending as if the list's downloads are slow.
class PendingImage {
    decoding = "";
    complete = false;
    naturalWidth = 0;
    naturalHeight = 0;
    src = "";
    onload: (() => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
        queuedImages.push(this);
    }
    removeAttribute() {}
}
Object.defineProperty(globalThis, "Image", { configurable: true, value: PendingImage });
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { apiClient } = await import("../../src/services/api/request");
const { clearResourceAccessCache } = await import("../../src/services/api/resources");
const { prepareCanvasImage, canvasImagePreparationStats } = await import("../../src/services/canvas-image-loader");
const { AssetOriginalImage } = await import("../../src/pages/assets/asset-original-image");
const { CachedResourceImage } = await import("../../src/components/cached-resource-image");
const OriginalImage = process.env.TEST_ORIGINAL_IMPL === "previous" ? CachedResourceImage : AssetOriginalImage;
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

test("four slow list images cannot block the visible original; loading ends on native load", async () => {
    clearResourceAccessCache();
    const controller = new AbortController();
    const background = Array.from({ length: 4 }, (_, i) => prepareCanvasImage(`/slow-thumbnail-${i}`, controller.signal).catch(() => undefined));
    expect(canvasImagePreparationStats().active).toBe(4);
    let calls = 0;
    const variants: string[] = [];
    apiClient.defaults.adapter = async (config) => {
        calls++;
        const request = JSON.parse(String(config.data))[0];
        variants.push(request.variant);
        return {
            status: 200,
            statusText: "OK",
            config,
            headers: {},
            data: {
                code: 0,
                data: {
                    items: [
                        {
                            resourceId: request.resourceId,
                            access: { resourceId: request.resourceId, requestedVariant: "original", actualVariant: "original", url: "/signed-original", delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() },
                        },
                    ],
                },
            },
        };
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(<OriginalImage storageKey="resource:original" src="/stale-original" alt="Original" style={{}} eager />));
        await waitFor(() => Boolean(host.querySelector("img[src]")));
        const image = host.querySelector("img")!;
        expect(image, "the visible original must mount before thumbnail preparation completes").not.toBeNull();
        expect(image.getAttribute("src")).toContain("signed-original");
        expect(variants).toEqual(["original"]);
        expect(canvasImagePreparationStats().queued).toBe(0);
        expect(queuedImages.length).toBe(4);
        expect(host.querySelector('[role="status"]')).not.toBeNull();
        await act(async () => image.dispatchEvent(new dom.Event("load")));
        expect(host.querySelector('[role="status"]')).toBeNull();
        expect(host.querySelector('[role="alert"]')).toBeNull();
        expect(calls).toBe(1);
    } finally {
        await act(async () => root.unmount());
        host.remove();
        controller.abort();
        await Promise.all(background);
    }
});

test("native image errors refresh only once; manual retry can then recover", async () => {
    clearResourceAccessCache();
    let calls = 0;
    apiClient.defaults.adapter = async (config) => {
        calls++;
        return {
            status: 200,
            statusText: "OK",
            config,
            headers: {},
            data: {
                code: 0,
                data: {
                    items: [
                        {
                            resourceId: "retry",
                            access: { resourceId: "retry", requestedVariant: "original", actualVariant: "original", url: `/original-attempt-${calls}`, delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() },
                        },
                    ],
                },
            },
        };
    };
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(<AssetOriginalImage storageKey="resource:retry" src="/old" alt="Retry" style={{}} />));
        await waitFor(() => Boolean(host.querySelector("img")));
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("error")));
        await waitFor(() => Boolean(host.querySelector('img[src*="attempt-2"]')));
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("error")));
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(calls).toBe(2);
        await act(async () => (host.querySelector('[role="alert"] button') as HTMLButtonElement).click());
        await waitFor(() => Boolean(host.querySelector('img[src*="attempt-3"]')));
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("load")));
        expect(host.querySelector('[role="alert"]')).toBeNull();
        expect(host.querySelector('[role="status"]')).toBeNull();
        expect(calls).toBe(3);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("a slow original stays mounted when the slow-download notice appears", async () => {
    clearResourceAccessCache();
    const previousTimeout = globalThis.setTimeout;
    let showSlow: (() => void) | undefined;
    globalThis.setTimeout = ((callback: () => void, delay?: number) => {
        if (delay === 15_000) {
            showSlow = callback;
            return previousTimeout(() => {}, 15_000);
        }
        return previousTimeout(callback, delay);
    }) as typeof setTimeout;
    apiClient.defaults.adapter = async (config) => ({
        status: 200,
        statusText: "OK",
        config,
        headers: {},
        data: {
            code: 0,
            data: { items: [{ resourceId: "slow", access: { resourceId: "slow", requestedVariant: "original", actualVariant: "original", url: "/slow-original", delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() } }] },
        },
    });
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(<AssetOriginalImage storageKey="resource:slow" src="" alt="Slow" style={{}} />));
        await waitFor(() => Boolean(host.querySelector("img")));
        const image = host.querySelector("img");
        await act(async () => showSlow!());
        expect(host.querySelector("img")).toBe(image);
        expect(host.querySelector('[role="status"]')?.textContent).toContain("仍在加载");
        expect(host.querySelector('[role="status"] button')).not.toBeNull();
        expect(host.querySelector('[role="alert"]')).toBeNull();
        await act(async () => image!.dispatchEvent(new dom.Event("load")));
        expect(host.querySelector('[role="status"]')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        host.remove();
        globalThis.setTimeout = previousTimeout;
    }
});
