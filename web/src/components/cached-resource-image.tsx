import { useEffect, useRef, useState, type ImgHTMLAttributes, type ReactNode } from "react";

import { getResourceAccess, resolveResourceAccessURL, resourceIdFromStorageKey, type ResourceAccessVariant } from "@/services/api/resources";
import { getActiveUserScope } from "@/lib/user-scope";
import { resolveImageUrl } from "@/services/image-storage";

type CachedResourceImageProps = Omit<ImgHTMLAttributes<HTMLImageElement>, "src"> & {
    storageKey?: string;
    src?: string;
    fallback?: ReactNode;
    loadingFallback?: ReactNode;
    eager?: boolean;
    variant?: ResourceAccessVariant;
    onLoadFailure?: () => void;
    refreshAccess?: boolean;
};

/** Cache access descriptors; let the visible image own its download and load events. */
export function CachedResourceImage({ storageKey, src = "", fallback = null, loadingFallback = fallback, eager = false, variant = "original", onError, onLoadFailure, refreshAccess = false, ...props }: CachedResourceImageProps) {
    const resourceId = resourceIdFromStorageKey(storageKey);
    const remoteResource = Boolean(resourceId);
    const scope = getActiveUserScope();
    const identity = `${scope}:${resourceId || storageKey || src}:${variant}`;
    const targetRef = useRef<HTMLSpanElement>(null);
    const [nearViewport, setNearViewport] = useState(eager || !remoteResource);
    const [displayed, setDisplayed] = useState<{ identity: string; src: string; revision: number } | null>(null);
    const [failedIdentity, setFailedIdentity] = useState("");
    const callbacks = useRef({ onError, onLoadFailure });
    callbacks.current = { onError, onLoadFailure };
    const generationRef = useRef(0);
    const recoveryRef = useRef({ renewed: false, original: false, local: false, busy: false, actualVariant: variant });
    const cachedSrc = displayed?.identity === identity ? displayed.src : "";

    useEffect(() => {
        if (!remoteResource || eager) {
            setNearViewport(true);
            return;
        }
        const target = targetRef.current;
        if (!target || typeof IntersectionObserver === "undefined") {
            setNearViewport(true);
            return;
        }
        setNearViewport(false);
        const observer = new IntersectionObserver(
            (entries) => {
                if (entries.some((entry) => entry.isIntersecting)) {
                    setNearViewport(true);
                    observer.disconnect();
                }
            },
            { rootMargin: "240px" },
        );
        observer.observe(target);
        return () => observer.disconnect();
    }, [eager, identity, remoteResource]);

    useEffect(() => {
        if (remoteResource && !nearViewport) return;
        const generation = ++generationRef.current;
        let cancelled = false;
        recoveryRef.current = { renewed: false, original: false, local: false, busy: false, actualVariant: variant };
        const isCurrent = () => !cancelled && generationRef.current === generation && getActiveUserScope() === scope;
        const load = async () => {
            let candidate = src;
            if (remoteResource) {
                const access = await getResourceAccess(storageKey, "display", variant, "", { forceRefresh: refreshAccess });
                if (!isCurrent()) return;
                recoveryRef.current.actualVariant = access.actualVariant;
                candidate = resolveResourceAccessURL(access.url);
            } else if (storageKey?.startsWith("image:")) candidate = (await resolveImageUrl(storageKey, src)) || src;
            if (!candidate) throw new Error("图片地址为空");
            if (isCurrent()) {
                setDisplayed({ identity, src: candidate, revision: 0 });
                setFailedIdentity("");
            }
        };
        void load().catch(() => {
            if (isCurrent()) {
                setFailedIdentity(identity);
                callbacks.current.onLoadFailure?.();
            }
        });
        return () => {
            cancelled = true;
            generationRef.current++;
        };
    }, [identity, nearViewport, refreshAccess, remoteResource, scope, src, storageKey, variant]);

    const handleImgError = (event: React.SyntheticEvent<HTMLImageElement, Event>) => {
        const generation = generationRef.current;
        const isCurrent = () => generationRef.current === generation && getActiveUserScope() === scope;
        const recovery = recoveryRef.current;
        if (recovery.busy || !isCurrent()) return;
        const fail = () => {
            if (!isCurrent()) return;
            setFailedIdentity(identity);
            callbacks.current.onError?.(event);
            callbacks.current.onLoadFailure?.();
        };
        let recover: (() => Promise<string>) | undefined;
        if (remoteResource && !recovery.renewed) {
            recovery.renewed = true;
            recover = async () => {
                const access = await getResourceAccess(storageKey, "display", variant, "", { forceRefresh: true });
                if (isCurrent()) recovery.actualVariant = access.actualVariant;
                return resolveResourceAccessURL(access.url);
            };
        } else if (remoteResource && recovery.actualVariant === "thumbnail" && !recovery.original) {
            recovery.original = true;
            recovery.actualVariant = "original";
            recover = async () => resolveResourceAccessURL((await getResourceAccess(storageKey, "display", "original")).url);
        } else if (!remoteResource && storageKey?.startsWith("image:") && !recovery.local) {
            recovery.local = true;
            recover = async () => resolveImageUrl(storageKey, src);
        }
        if (!recover) {
            fail();
            return;
        }
        recovery.busy = true;
        void recover()
            .then((url) => {
                if (!isCurrent()) return;
                if (!url) throw new Error("图片地址为空");
                recovery.busy = false;
                setDisplayed((current) => ({ identity, src: url, revision: (current?.revision || 0) + 1 }));
                setFailedIdentity("");
            })
            .catch(() => {
                recovery.busy = false;
                fail();
            });
    };

    if (failedIdentity === identity) return <>{fallback}</>;
    const image = cachedSrc ? <img {...props} key={`${identity}:${displayed?.revision}`} src={cachedSrc} onError={handleImgError} /> : null;
    if (!remoteResource) return image || <>{loadingFallback}</>;
    return (
        <span ref={targetRef} className="cached-resource-image-shell">
            {image || loadingFallback}
        </span>
    );
}
