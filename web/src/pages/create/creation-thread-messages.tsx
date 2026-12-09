import { memo, useImperativeHandle, useLayoutEffect, useMemo, useRef, useState, type Ref, type RefObject } from "react";
import { useTranslation } from "react-i18next";

import { CreationMessageView } from "./creation-workspace-messages";
import { creationVideoShotOrdinal } from "./creation-conversations";
import type { CreationMessage, CreationShotRailEntry } from "./creation-types";
import type { CreationImageDrag } from "./creation-reference-drop";
import type { CreationImageRetryState } from "./creation-image-retry";
import "@/styles/creation-thread.css";

const MESSAGE_PAGE_SIZE = 40;

export type CreationThreadHandle = { scrollToMessage: (id: string) => void };
type MessageActions = {
    onRetry: (item: CreationMessage, index: number) => void;
    onRefresh: (item: CreationMessage) => void;
    onRecover: (item: CreationMessage) => void;
    onVariant: (item: CreationMessage, index: number) => void;
    onContinue: (ids?: string[]) => void;
    onEdit: (text: string) => void;
    onUseImageReference: (image: CreationImageDrag) => void;
    onStopImageRetry?: (item: CreationMessage) => void;
};

const MessageRow = memo(function MessageRow({
    item,
    index,
    shotNumber,
    refreshing,
    openingCanvas,
    imageReferenceBusy,
    imageRetry,
    actions,
}: {
    item: CreationMessage;
    index: number;
    shotNumber: number;
    refreshing: boolean;
    openingCanvas: boolean;
    imageReferenceBusy: boolean;
    imageRetry?: CreationImageRetryState;
    actions: MessageActions;
}) {
    return (
        <div id={`creation-shot-${item.id}`} className="creation-thread-message">
            <CreationMessageView
                item={item}
                shotNumber={shotNumber}
                refreshingResult={refreshing}
                openingCanvas={openingCanvas}
                onRetryFailure={() => actions.onRetry(item, index)}
                onRefreshResult={() => actions.onRefresh(item)}
                onRecoverMedia={() => actions.onRecover(item)}
                onCreateVariant={() => actions.onVariant(item, index)}
                onContinueCanvas={actions.onContinue}
                onEditUserMessage={actions.onEdit}
                onUseImageReference={actions.onUseImageReference}
                imageReferenceBusy={imageReferenceBusy}
                imageRetry={imageRetry}
                onStopImageRetry={() => actions.onStopImageRetry?.(item)}
            />
        </div>
    );
});

/** Keep the persisted history complete while mounting recent messages first. */
export function CreationThreadMessages({
    messages,
    shots,
    refreshingIds,
    openingCanvas,
    imageReferenceBusy = false,
    imageRetries,
    scrollRef,
    followLatestRef,
    reducedMotion,
    ref,
    ...actions
}: MessageActions & {
    messages: CreationMessage[];
    shots: CreationShotRailEntry[];
    refreshingIds: ReadonlySet<string>;
    openingCanvas: boolean;
    imageReferenceBusy?: boolean;
    imageRetries?: ReadonlyMap<string, CreationImageRetryState>;
    scrollRef: RefObject<HTMLElement | null>;
    followLatestRef: RefObject<boolean>;
    reducedMotion: boolean;
    ref?: Ref<CreationThreadHandle>;
}) {
    const { t } = useTranslation();
    const [firstId, setFirstId] = useState(() => messages[Math.max(0, messages.length - MESSAGE_PAGE_SIZE)]?.id);
    const found = firstId ? messages.findIndex((message) => message.id === firstId) : -1;
    const start = found >= 0 ? found : Math.max(0, messages.length - MESSAGE_PAGE_SIZE);
    const contentRef = useRef<HTMLDivElement>(null);
    const anchorRef = useRef<{ id: string; top: number } | null>(null);
    const jumpRef = useRef<string | null>(null);
    const actionsRef = useRef(actions);
    useLayoutEffect(() => {
        actionsRef.current = actions;
    });
    const stableActions = useMemo<MessageActions>(
        () => ({
            onRetry: (...args) => actionsRef.current.onRetry(...args),
            onRefresh: (...args) => actionsRef.current.onRefresh(...args),
            onRecover: (...args) => actionsRef.current.onRecover(...args),
            onVariant: (...args) => actionsRef.current.onVariant(...args),
            onContinue: (...args) => actionsRef.current.onContinue(...args),
            onEdit: (...args) => actionsRef.current.onEdit(...args),
            onUseImageReference: (...args) => actionsRef.current.onUseImageReference(...args),
            onStopImageRetry: (...args) => actionsRef.current.onStopImageRetry?.(...args),
        }),
        [],
    );

    const scrollToVisible = (id: string) => document.getElementById(`creation-shot-${id}`)?.scrollIntoView({ block: "start", behavior: reducedMotion ? "auto" : "smooth" });
    useImperativeHandle(ref, () => ({
        scrollToMessage(id) {
            const index = messages.findIndex((message) => message.id === id);
            if (index < 0) return;
            followLatestRef.current = false;
            if (index < start) {
                jumpRef.current = id;
                setFirstId(messages[Math.max(0, index - 1)].id);
            } else scrollToVisible(id);
        },
    }));

    useLayoutEffect(() => {
        const anchor = anchorRef.current;
        anchorRef.current = null;
        if (anchor && scrollRef.current) {
            const element = document.getElementById(`creation-shot-${anchor.id}`);
            if (element) scrollRef.current.scrollTop += element.getBoundingClientRect().top - anchor.top;
        }
        if (jumpRef.current) {
            scrollToVisible(jumpRef.current);
            jumpRef.current = null;
        }
    }, [firstId]);

    useLayoutEffect(() => {
        const container = scrollRef.current;
        const content = contentRef.current;
        if (!container || !content) return;
        let frame = 0;
        const follow = () => {
            if (!followLatestRef.current) return;
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                if (followLatestRef.current) container.scrollTop = container.scrollHeight;
            });
        };
        const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(follow);
        observer?.observe(content);
        follow();
        return () => {
            observer?.disconnect();
            cancelAnimationFrame(frame);
        };
    }, [followLatestRef, messages, scrollRef]);

    const loadEarlier = () => {
        followLatestRef.current = false;
        const element = document.getElementById(`creation-shot-${messages[start].id}`);
        if (element) anchorRef.current = { id: messages[start].id, top: element.getBoundingClientRect().top };
        setFirstId(messages[Math.max(0, start - MESSAGE_PAGE_SIZE)].id);
    };

    return (
        <div ref={contentRef} className="creation-results">
            {start > 0 ? (
                <button type="button" className="creation-load-earlier" onClick={loadEarlier}>
                    {t("create.page.loadEarlierMessages", { count: start })}
                </button>
            ) : null}
            {messages.slice(start).map((item, offset) => (
                <MessageRow
                    key={item.id}
                    item={item}
                    index={start + offset}
                    shotNumber={creationVideoShotOrdinal(shots, item)}
                    refreshing={refreshingIds.has(item.id)}
                    openingCanvas={openingCanvas}
                    imageReferenceBusy={imageReferenceBusy}
                    imageRetry={imageRetries?.get(item.id)}
                    actions={stableActions}
                />
            ))}
        </div>
    );
}
