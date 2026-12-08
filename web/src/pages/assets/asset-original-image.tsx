import { useEffect, useRef, useState, type CSSProperties } from "react";
import { getResourceAccess, resolveResourceAccessURL, resourceIdFromStorageKey } from "@/services/api/resources";
import { resolveImageUrl } from "@/services/image-storage";
import { getActiveUserScope } from "@/lib/user-scope";

type ImageState = { identity: string; url: string; loaded: boolean; error: boolean };

/** Visible originals load directly; thumbnail preparation must not block the viewer. */
export function AssetOriginalImage({ storageKey, src, alt, style }: { storageKey?: string; src: string; alt: string; style: CSSProperties }) {
    const scope = getActiveUserScope();
    const identity = `${scope}:${storageKey || src}`;
    const [state, setState] = useState<ImageState | null>(null);
    const [attempt, setAttempt] = useState({ identity, sequence: 0, refreshed: false });
    const [slow, setSlow] = useState(false);
    const sequence = attempt.identity === identity ? attempt.sequence : 0;
    const refreshed = attempt.identity === identity && attempt.refreshed;
    const current = state?.identity === identity ? state : null;
    const activeIdentity = useRef(identity);
    activeIdentity.current = identity;

    useEffect(() => {
        let cancelled = false;
        setState(null);
        setSlow(false);
        const timer = setTimeout(() => {
            if (!cancelled) setSlow(true);
        }, 15_000);
        const load = async () => {
            let url = src;
            if (resourceIdFromStorageKey(storageKey)) {
                const access = await getResourceAccess(storageKey, "display", "original", "", { forceRefresh: sequence > 0 });
                url = resolveResourceAccessURL(access.url);
            } else if (storageKey) url = await resolveImageUrl(storageKey, src);
            if (!url) throw new Error("原图地址为空");
            if (!cancelled && getActiveUserScope() === scope) setState({ identity, url, loaded: false, error: false });
        };
        void load().catch(() => {
            if (!cancelled && getActiveUserScope() === scope) setState({ identity, url: "", loaded: false, error: true });
        });
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [identity, scope, sequence, src, storageKey]);

    const reload = () => setAttempt((previous) => ({ identity, sequence: (previous.identity === identity ? previous.sequence : 0) + 1, refreshed: false }));
    const onError = () => {
        if (activeIdentity.current !== identity || getActiveUserScope() !== scope) return;
        if (!refreshed && resourceIdFromStorageKey(storageKey)) {
            setAttempt((previous) => ({ identity, sequence: (previous.identity === identity ? previous.sequence : 0) + 1, refreshed: true }));
        } else setState((previous) => (previous?.identity === identity ? { ...previous, error: true } : previous));
    };

    return (
        <span className="asset-original-image">
            {current?.url && !current.error ? (
                <img
                    key={`${identity}:${sequence}`}
                    src={current.url}
                    alt={alt}
                    loading="eager"
                    fetchPriority="high"
                    decoding="async"
                    draggable={false}
                    className="asset-archive-preview-media asset-zoom-image"
                    style={style}
                    onLoad={() => {
                        if (getActiveUserScope() === scope) setState((previous) => (previous?.identity === identity ? { ...previous, loaded: true, error: false } : previous));
                    }}
                    onError={onError}
                />
            ) : null}
            {current?.error ? (
                <span className="asset-original-image-state" role="alert">
                    原图加载失败，请重试。
                    <button type="button" onClick={reload}>
                        重新加载
                    </button>
                </span>
            ) : !current?.loaded ? (
                <span className="asset-original-image-state" role="status">
                    {slow ? "原图较大，仍在加载…" : "正在加载原图…"}
                    {slow ? (
                        <button type="button" onClick={reload}>
                            重新加载
                        </button>
                    ) : null}
                </span>
            ) : null}
        </span>
    );
}
