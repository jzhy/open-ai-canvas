import { createGenerationRetryContext } from "@/lib/canvas/canvas-project-generation";
import { isGenerationCostUncertainError } from "@/lib/canvas/canvas-generation-batch";
import { isContentModerationError } from "@/lib/generation-error";
import { parseBackendGenerationResult, runBackendGenerationTask } from "@/services/api/generation-task";
import { isGenerationTaskTerminalError, waitForGenerationTask, type GenerationTask } from "@/services/api/task-center";

export type CreationImageRetryState = { attempt: number; nextRetryAt?: number };
type Options = Parameters<typeof runBackendGenerationTask>[0] & {
    count: number;
    stopRetrySignal: AbortSignal;
    onRetryState: (state: CreationImageRetryState) => void;
};
type Dependencies = {
    run: typeof runBackendGenerationTask;
    retryContext: typeof createGenerationRetryContext;
    wait: typeof waitForRetry;
    resume?: typeof waitForGenerationTask;
};

function waitForRetry(delay: number, signal: AbortSignal) {
    return new Promise<void>((resolve, reject) => {
        const stop = () => {
            clearTimeout(timer);
            signal.removeEventListener("abort", stop);
            reject(new DOMException("Aborted", "AbortError"));
        };
        const timer = setTimeout(() => {
            signal.removeEventListener("abort", stop);
            resolve();
        }, delay);
        signal.addEventListener("abort", stop, { once: true });
        if (signal.aborted) stop();
    });
}

export function canRetryCreationImage(task: GenerationTask) {
    if (task.status !== "failed" || task.canRecoverMedia || task.billing?.status === "uncertain" || task.billing?.status === "settled" || task.outputs?.some((output) => output.providerArtifactRef || output.materializedAssetId)) return false;
    const failure = `${task.errorCode || ""} ${task.error || ""}`;
    if (isGenerationCostUncertainError(failure) || isContentModerationError(failure)) return false;
    return !/content_moderation|quota_exceeded|unauthorized|forbidden|invalid_argument|invalid_model|model_catalog_mismatch|model_price_not_configured|model_capability_not_supported|provider_reference_invalid|storage_capacity|storage_read_only|积分.*不足|额度.*不足|余额.*不足|参数|鉴权|权限|审核|参考.*(?:无效|不存在|不支持)|401|403/i.test(
        failure,
    );
}

/** Retry only confirmed failures. Each image keeps its own task chain and idempotency key. */
export function runCreationImageBatch(options: Options, dependencies: Dependencies = { run: runBackendGenerationTask, retryContext: createGenerationRetryContext, wait: waitForRetry }) {
    const count = Math.max(1, Math.min(15, Math.floor(Number(options.count)) || 1));
    if (options.retryContextsByBatchIndex && options.retryContextsByBatchIndex.length !== count) throw new Error("生成重试批次任务数量不匹配");
    const { stopRetrySignal, onRetryState, ...request } = options;
    if (stopRetrySignal.aborted) throw new DOMException("Aborted", "AbortError");
    return Promise.allSettled(
        Array.from({ length: count }, async (_, batchIndex) => {
            let context: Partial<Awaited<ReturnType<typeof createGenerationRetryContext>>> =
                options.retryContextsByBatchIndex?.[batchIndex] || (batchIndex === 0 && options.retryOf ? { retryOf: options.retryOf, attemptGroupId: options.attemptGroupId || options.retryOf, clientOperationId: options.clientOperationId } : {});
            let attempt = 0;
            let interrupted: GenerationTask | undefined;
            let observed: GenerationTask | undefined;
            const observe = (task: GenerationTask) => {
                observed = { ...task, clientContext: { ...task.clientContext, batchIndex, batchCount: count } };
                options.onTaskUpdate?.(observed);
            };
            for (;;) {
                if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
                try {
                    if (interrupted) {
                        const task = await (dependencies.resume || waitForGenerationTask)(interrupted.id, { signal: options.signal, initialTask: interrupted, onTaskUpdate: observe });
                        return parseBackendGenerationResult(task);
                    }
                    return await dependencies.run({
                        ...request,
                        retryOf: undefined,
                        clientOperationId: undefined,
                        attemptGroupId: undefined,
                        ...context,
                        mode: "image",
                        onTaskUpdate: observe,
                        retryContextsByBatchIndex: undefined,
                        metadata: { ...options.metadata, batchIndex, batchCount: count },
                    });
                } catch (error) {
                    if (!options.signal?.aborted && !stopRetrySignal.aborted && !isGenerationTaskTerminalError(error) && observed) {
                        interrupted = observed;
                        try {
                            await dependencies.wait(5000, AbortSignal.any([stopRetrySignal, ...(options.signal ? [options.signal] : [])]));
                        } catch {
                            if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
                            throw error;
                        }
                        continue;
                    }
                    if (options.signal?.aborted || stopRetrySignal.aborted || !isGenerationTaskTerminalError(error) || !canRetryCreationImage(error.task)) throw error;
                    interrupted = undefined;
                    observed = undefined;
                    const task = error.task;
                    const delay = Math.min(60_000, 5_000 * 2 ** Math.min(attempt, 4));
                    attempt++;
                    onRetryState({ attempt, nextRetryAt: Date.now() + delay });
                    try {
                        await dependencies.wait(delay, AbortSignal.any([stopRetrySignal, ...(options.signal ? [options.signal] : [])]));
                    } catch {
                        if (options.signal?.aborted) throw new DOMException("Aborted", "AbortError");
                        throw error;
                    }
                    if (stopRetrySignal.aborted) throw error;
                    context = await dependencies.retryContext(task.id, task.attemptGroupId || task.retryOf || task.id);
                    if (stopRetrySignal.aborted) throw error;
                    onRetryState({ attempt });
                }
            }
        }),
    );
}
