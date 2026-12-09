import { afterAll, expect, mock, test } from "bun:test";
import { Window } from "happy-dom";
import type { CreationMessage } from "../../src/pages/create/creation-types";
import type { CreationThreadHandle } from "../../src/pages/create/creation-thread-messages";

const dom = new Window({ url: "http://localhost/create" });
for (const [key, value] of Object.entries({
    window: dom,
    document: dom.document,
    navigator: dom.navigator,
    HTMLElement: dom.HTMLElement,
    Element: dom.Element,
    Node: dom.Node,
    ResizeObserver: dom.ResizeObserver,
    requestAnimationFrame: dom.requestAnimationFrame.bind(dom),
    cancelAnimationFrame: dom.cancelAnimationFrame.bind(dom),
    IS_REACT_ACT_ENVIRONMENT: true,
})) {
    Object.defineProperty(globalThis, key, { configurable: true, writable: true, value });
}
let rowRenders = 0;
mock.module("../../src/pages/create/creation-workspace-messages", () => ({
    CreationMessageView: ({ item, onRetryFailure }: { item: CreationMessage; onRetryFailure: () => void }) => {
        rowRenders++;
        return <button onClick={onRetryFailure}>{item.id}</button>;
    },
}));
mock.module("../../src/pages/create/creation-conversations", () => ({ creationVideoShotOrdinal: () => 0 }));
const { act, createRef } = await import("react");
const { createRoot } = await import("react-dom/client");
const { CreationThreadMessages } = await import("../../src/pages/create/creation-thread-messages");
afterAll(() => dom.happyDOM.abort());

test("320 persisted messages render 40 initially; older pages, jumps and current callbacks remain usable", async () => {
    const host = document.createElement("div");
    document.body.append(host);
    const root = createRoot(host);
    let messages = Array.from({ length: 320 }, (_, i) => ({ id: `message-${i}`, role: "user", content: `history ${i}`, createdAt: "2026-11-30T00:00:00Z" }) as CreationMessage);
    const scrollRef = { current: host as unknown as HTMLElement };
    const followLatestRef = { current: false };
    const ref = createRef<CreationThreadHandle>();
    const noAction = () => {};
    const refreshingIds = new Set<string>();
    let retryIndex = -1;
    let version = 0;
    const render = async () =>
        act(async () =>
            root.render(
                <CreationThreadMessages
                    messages={messages}
                    shots={[]}
                    refreshingIds={refreshingIds}
                    openingCanvas={false}
                    scrollRef={scrollRef}
                    followLatestRef={followLatestRef}
                    reducedMotion
                    ref={ref}
                    onRetry={(_, index) => {
                        retryIndex = index + version;
                    }}
                    onRefresh={noAction}
                    onRecover={noAction}
                    onVariant={noAction}
                    onContinue={noAction}
                    onEdit={noAction}
                    onUseImageReference={noAction}
                />,
            ),
        );
    try {
        await render();
        expect(host.querySelectorAll(".creation-thread-message").length).toBe(40);
        expect(host.textContent).toContain("message-319");
        const renders = rowRenders;
        version = 10;
        await render();
        expect(rowRenders).toBe(renders);
        await act(async () => (host.querySelector("#creation-shot-message-280 button") as HTMLButtonElement).click());
        expect(retryIndex).toBe(290);

        const anchor = host.querySelector("#creation-shot-message-280")!;
        anchor.getBoundingClientRect = () => ({ top: host.querySelectorAll(".creation-thread-message").length === 40 ? 100 : 4100 }) as DOMRect;
        host.scrollTop = 500;
        await act(async () => (host.querySelector(".creation-load-earlier") as HTMLButtonElement).click());
        expect(host.querySelectorAll(".creation-thread-message").length).toBe(80);
        expect(host.scrollTop).toBe(4500);

        let jumped = "";
        dom.HTMLElement.prototype.scrollIntoView = function () {
            jumped = this.id;
        };
        await act(async () => ref.current?.scrollToMessage("message-10"));
        expect(host.querySelector("#creation-shot-message-10")).not.toBeNull();
        expect(jumped).toBe("creation-shot-message-10");
        expect(followLatestRef.current).toBe(false);
        await act(async () => (host.querySelector(".creation-load-earlier") as HTMLButtonElement).click());
        expect(host.querySelectorAll(".creation-thread-message").length).toBe(320);
        expect(messages.length).toBe(320);
        const beforeAppend = rowRenders;
        messages = [...messages, { ...messages[319], id: "message-320", content: "new message" }];
        await render();
        expect(host.querySelectorAll(".creation-thread-message").length).toBe(321);
        expect(rowRenders - beforeAppend).toBe(1);
    } finally {
        await act(async () => root.unmount());
        host.remove();
    }
});
