import { afterAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import type { CreationMessage } from "../../src/pages/create/creation-types";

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
    SVGElement: dom.SVGElement,
    MutationObserver: dom.MutationObserver,
    ResizeObserver: dom.ResizeObserver,
    getComputedStyle: dom.getComputedStyle.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
}))
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });

const { act, useEffect, useState } = await import("react");
const { createRoot } = await import("react-dom/client");
mock.module("antd", () => ({ App: { useApp: () => ({ message: { success() {}, error() {} } }) }, Button: ({ children, loading: _loading, ...props }: { children: React.ReactNode; loading?: boolean }) => <button {...props}>{children}</button> }));
mock.module("../../src/components/ai/generation-tool-card", () => ({ GenerationToolCard: ({ children }: { children: React.ReactNode }) => <div>{children}</div> }));
mock.module("../../src/components/ai/ai-message-markdown", () => ({ AIMessageMarkdown: () => null }));
mock.module("../../src/components/ai/message-reasoning", () => ({ MessageReasoning: () => null }));
mock.module("../../src/components/ai/generation-phase-steps", () => ({ GenerationPhaseSteps: () => null }));
mock.module("../../src/components/ui/base/tooltip", () => ({ Tooltip: ({ children }: { children: React.ReactNode }) => children }));
mock.module("../../src/components/layout/user-avatar", () => ({ UserAvatar: () => null }));
mock.module("../../src/stores/use-appearance-store", () => ({ useAppearanceStore: (select: (state: unknown) => unknown) => select({ appearance: { brandName: "测试" } }) }));
mock.module("../../src/stores/use-user-store", () => ({ useUserStore: (select: (state: unknown) => unknown) => select({ user: null }) }));
mock.module("../../src/stores/use-asset-store", () => ({ useAssetStore: (select: (state: unknown) => unknown) => select({ assets: [] }) }));
mock.module("../../src/lib/canvas/canvas-generation-batch", () => ({ isGenerationCostUncertainError: () => false }));
mock.module("../../src/pages/create/creation-conversations", () => ({ creationMessageNeedsResultSync: () => false }));
mock.module("../../src/pages/create/creation-assets", () => ({ creationAttachmentKind: (item: { type: string }) => item.type.split("/")[0], creationMediaAspectRatio: () => "1:1" }));
mock.module("../../src/pages/create/creation-references", () => ({ displayCreationPrompt: (value: string) => value }));
mock.module("../../src/pages/create/creation-reference-drop", () => ({ CREATION_IMAGE_DRAG_TYPE: "application/x-creation-image" }));
mock.module("../../src/hooks/use-task-elapsed", () => ({ useTaskElapsed: () => "" }));
mock.module("../../src/components/ui/product/app-modal", () => ({
    AppModal: ({ open, onCancel, afterClose, children }: { open: boolean; onCancel: () => void; afterClose?: () => void; children: React.ReactNode }) => {
        useEffect(() => {
            if (!open) afterClose?.();
        }, [open]);
        return open ? (
            <div role="dialog">
                <button onClick={onCancel}>关闭预览</button>
                {children}
            </div>
        ) : null;
    },
}));
const { apiClient } = await import("../../src/services/api/request");
const { clearResourceAccessCache } = await import("../../src/services/api/resources");
const { CreationMessageView, CreationAttachmentThumbnail, CreationMediaPreviewModal, CreationUserMessage } = await import("../../src/pages/create/creation-workspace-messages");
const originalAdapter = apiClient.defaults.adapter;
const accessRequests: { resourceId: string; variant: string }[] = [];
apiClient.defaults.adapter = async (config) => {
    const entries = JSON.parse(String(config.data));
    accessRequests.push(...entries);
    return {
        status: 200,
        statusText: "OK",
        headers: {},
        config,
        data: {
            code: 0,
            data: {
                items: entries.map((entry: { resourceId: string; variant: string }) => ({
                    resourceId: entry.resourceId,
                    access: { resourceId: entry.resourceId, actualVariant: entry.variant, url: `https://media.example/${entry.resourceId}-${entry.variant}.png`, delivery: "origin", refreshAt: new Date(Date.now() + 60000).toISOString() },
                })),
            },
        },
    };
};
afterAll(() => {
    apiClient.defaults.adapter = originalAdapter;
    dom.happyDOM.abort();
});

const attachment = { id: "selected", name: "选中素材", type: "image/png", storageKey: "resource:selected", dataUrl: "", previewUrl: "" };
function SelectedImage() {
    const [preview, setPreview] = useState({ url: "", storageKey: undefined as string | undefined, type: "image" as "image" | "video" });
    return (
        <>
            <CreationAttachmentThumbnail item={attachment} onRemove={() => {}} onPreview={(type, url, storageKey) => setPreview({ type, url, storageKey })} />
            <CreationMediaPreviewModal {...preview} onClose={() => setPreview({ url: "", storageKey: undefined, type: "image" })} />
        </>
    );
}
async function waitFor(check: () => boolean) {
    for (let i = 0; i < 40 && !check(); i++)
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
    expect(check()).toBe(true);
}
async function previewTwice(host: HTMLElement, button: () => HTMLButtonElement, resourceId: string) {
    for (let attempt = 0; attempt < 2; attempt++) {
        await act(async () => button().click());
        await waitFor(() => Boolean(host.querySelector('[role="dialog"] img')));
        const image = host.querySelector<HTMLImageElement>('[role="dialog"] img')!;
        expect(image.src).toBe(`https://media.example/${resourceId}-original.png`);
        await act(async () => (host.querySelector('[role="dialog"] button') as HTMLButtonElement).click());
        expect(host.querySelector('[role="dialog"]')).toBeNull();
    }
}
async function fixture(element: React.ReactNode, check: (host: HTMLElement) => Promise<void>) {
    clearResourceAccessCache();
    accessRequests.length = 0;
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    try {
        await act(async () => root.render(element));
        await check(host);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
}

test("selected library image opens the original twice without depending on a thumbnail load", async () => {
    await fixture(<SelectedImage />, async (host) => {
        await previewTwice(host, () => host.querySelector('button[aria-label="放大预览 选中素材"]')!, "selected");
        expect(accessRequests.some((request) => request.resourceId === "selected" && request.variant === "original")).toBe(true);
    });
});
test("generated result reopens and resolves its original by stable resource identity", async () => {
    const message: CreationMessage = { id: "generated", role: "assistant", mode: "image", content: "", status: "done", createdAt: "2026-12-08T00:00:00Z", resultUrls: ["https://old.example/expired.png"], resultStorageKeys: ["resource:generated"] };
    await fixture(
        <CreationMessageView
            item={message}
            shotNumber={0}
            onRetryFailure={() => {}}
            onRefreshResult={() => {}}
            onRecoverMedia={() => {}}
            onCreateVariant={() => {}}
            onEditUserMessage={() => {}}
            onUseImageReference={() => {}}
            onContinueCanvas={() => {}}
            openingCanvas={false}
        />,
        async (host) => {
            await waitFor(() => Boolean(host.querySelector(".creation-image-result img")));
            await previewTwice(host, () => host.querySelector(".creation-image-result")!, "generated");
        },
    );
});
test("an image referenced in a sent message is keyboard accessible and opens the original", async () => {
    const message: CreationMessage = { id: "user", role: "user", content: "参考素材", createdAt: "2026-12-08T00:00:00Z", references: [{ id: "ref", nodeId: "ref", kind: "image", label: "场景图", title: "场景图", storageKey: "resource:reference" }] };
    await fixture(<CreationUserMessage item={message} shotNumber={0} onEditUserMessage={() => {}} />, async (host) => {
        const button = () => host.querySelector<HTMLButtonElement>('button[aria-label="预览 场景图"]')!;
        expect(button()).not.toBeNull();
        expect(button().type).toBe("button");
        await previewTwice(host, button, "reference");
    });
});

test("the image conversation exposes an accessible stop control while retrying", async () => {
    const message: CreationMessage = { id: "retrying", role: "assistant", mode: "image", content: "", createdAt: "2026-12-09T00:00:00Z", status: "pending" };
    let stopped = 0;
    await fixture(
        <CreationMessageView
            item={message}
            shotNumber={0}
            openingCanvas={false}
            onRetryFailure={() => {}}
            onRefreshResult={() => {}}
            onRecoverMedia={() => {}}
            onCreateVariant={() => {}}
            onEditUserMessage={() => {}}
            onUseImageReference={() => {}}
            onContinueCanvas={() => {}}
            imageRetry={{ attempt: 3, nextRetryAt: Date.now() + 5000 }}
            onStopImageRetry={() => stopped++}
        />,
        async (host) => {
            expect(host.textContent).toContain("第 3 次自动重试");
            const stop = Array.from(host.querySelectorAll("button")).find((button) => button.textContent === "停止自动重试")!;
            expect(stop.type).toBe("button");
            await act(async () => stop.click());
            expect(stopped).toBe(1);
        },
    );
});
