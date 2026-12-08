import { afterAll, expect, test } from "bun:test";
import { Window } from "happy-dom";
import type { ComponentProps } from "react";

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
const { act } = await import("react");
const { createRoot } = await import("react-dom/client");
const { apiClient } = await import("../../src/services/api/request");
const { clearResourceAccessCache } = await import("../../src/services/api/resources");
const { AssetOriginalImage } = await import("../../src/pages/assets/asset-original-image");
const previousAdapter = apiClient.defaults.adapter;
afterAll(() => {
    apiClient.defaults.adapter = previousAdapter;
    dom.happyDOM.abort();
});
async function waitFor(check: () => boolean) {
    for (let attempt = 0; attempt < 30 && !check(); attempt++)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 20));
        });
}

test("original preview refreshes an expired URL and never tries the stale raw cover", async () => {
    clearResourceAccessCache();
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
                            access: {
                                resourceId: request.resourceId,
                                requestedVariant: request.variant,
                                actualVariant: "original",
                                url: calls === 1 ? "/expired-original" : "/fresh-original",
                                delivery: "platform-local",
                                refreshAt: new Date(Date.now() + 60000).toISOString(),
                            },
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
        await act(async () => {
            root.render(<AssetOriginalImage storageKey="resource:preview-image" src="/stale-raw-original" alt="Original" style={{}} />);
        });
        await waitFor(() => Boolean(host.querySelector("img")));
        expect(host.querySelector("img")?.getAttribute("src")).toContain("expired-original");
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("error")));
        await waitFor(() => Boolean(host.querySelector('img[src*="fresh-original"]')));
        await act(async () => host.querySelector("img")!.dispatchEvent(new dom.Event("load")));
        expect(host.querySelector("img")?.getAttribute("src")).toContain("fresh-original");
        expect(variants).toEqual(["original", "original"]);
        expect(host.querySelector(".asset-zoom-image")).not.toBeNull();
        expect(host.querySelector('[role="alert"]')).toBeNull();
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});

test("a missing original shows recovery UI and manual retry rechecks the server", async () => {
    clearResourceAccessCache();
    let ready = false,
        calls = 0;
    apiClient.defaults.adapter = async (config) => {
        calls++;
        const request = JSON.parse(String(config.data))[0];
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
                            ...(ready
                                ? { access: { resourceId: request.resourceId, requestedVariant: "original", actualVariant: "original", url: "/recovered-original", delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() } }
                                : { error: { code: 404, reason: "not_found", msg: "资源不存在" } }),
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
        await act(async () => {
            root.render(<AssetOriginalImage storageKey="resource:recover-image" src="/deleted-raw" alt="Recover" style={{}} />);
        });
        await waitFor(() => Boolean(host.querySelector('[role="alert"]')));
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(calls).toBe(1);
        ready = true;
        await act(async () => {
            (host.querySelector('[role="alert"] button') as HTMLButtonElement).click();
        });
        await waitFor(() => Boolean(host.querySelector("img")));
        expect(host.querySelector("img")?.getAttribute("src")).toContain("recovered-original");
        expect(calls).toBe(2);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
