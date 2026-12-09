import { expect, test } from "bun:test";
import { canRetryCreationImage, runCreationImageBatch, type CreationImageRetryState } from "@/pages/create/creation-image-retry";
import { GenerationTaskTerminalError, type GenerationTask } from "@/services/api/task-center";
import type { runBackendGenerationTask } from "@/services/api/generation-task";

const failed = (id: string, changes: Partial<GenerationTask> = {}): GenerationTask => ({
    id,
    type: "canvas_image",
    status: "failed",
    prompt: "原提示词",
    attempts: 1,
    createdAt: "2026-12-09T00:00:00Z",
    updatedAt: "2026-12-09T00:00:00Z",
    error: "模型服务暂时不可用",
    ...changes,
});
const failure = (id: string, changes?: Partial<GenerationTask>) => new GenerationTaskTerminalError("模型服务暂时不可用", failed(id, changes));
const options = () => ({ mode: "image" as const, prompt: "原提示词", config: {} as Parameters<typeof runCreationImageBatch>[0]["config"], count: 1, stopRetrySignal: new AbortController().signal, onRetryState: (_state: CreationImageRetryState) => {} });
const retryContext = async (retryOf: string, attemptGroupId = retryOf) => ({ retryOf, attemptGroupId, clientOperationId: `idempotent:${attemptGroupId}:${retryOf}` });

test("confirmed failures retry beyond a fixed limit and keep the prompt, references and task chain", async () => {
    const received: Array<Parameters<typeof runBackendGenerationTask>[0]> = [];
    const delays: number[] = [];
    let calls = 0;
    const input = { ...options(), referenceImages: [{ storageKey: "resource:original", dataUrl: "", name: "参考图", type: "image/png" }] };
    const result = await runCreationImageBatch(input, {
        run: async (request) => {
            received.push(request);
            calls++;
            if (calls <= 8) throw failure(`task-${calls}`, { attemptGroupId: calls > 1 ? "task-1" : undefined });
            return { images: [{ dataUrl: "/original-result" }] };
        },
        retryContext,
        wait: async (delay) => {
            delays.push(delay);
        },
    });
    expect(result[0].status).toBe("fulfilled");
    expect(calls).toBe(9);
    expect(delays).toEqual([5000, 10000, 20000, 40000, 60000, 60000, 60000, 60000]);
    expect(received[8]).toMatchObject({ prompt: input.prompt, referenceImages: input.referenceImages, retryOf: "task-8", attemptGroupId: "task-1", clientOperationId: "idempotent:task-1:task-8" });
});

test("a successful image in a batch is never regenerated; original batch indices are preserved", async () => {
    const attempts = [0, 0];
    const result = await runCreationImageBatch(
        { ...options(), count: 2 },
        {
            run: async (request) => {
                const index = Number(request.metadata?.batchIndex);
                expect(request.metadata?.batchCount).toBe(2);
                attempts[index]++;
                if (index === 1 && attempts[index] < 3) throw failure(`task-${attempts[index]}`);
                return { images: [{ dataUrl: `/image-${index}` }] };
            },
            retryContext,
            wait: async () => {},
        },
    );
    expect(attempts).toEqual([1, 3]);
    expect(result.every((entry) => entry.status === "fulfilled")).toBe(true);
});

test("stopping a waiting retry submits no new task", async () => {
    const stop = new AbortController();
    let calls = 0;
    const error = failure("original");
    const result = await runCreationImageBatch(
        { ...options(), stopRetrySignal: stop.signal, onRetryState: () => stop.abort() },
        {
            run: async () => {
                calls++;
                throw error;
            },
            retryContext,
            wait: async (_delay, signal) => {
                expect(signal.aborted).toBe(true);
                throw new DOMException("Aborted", "AbortError");
            },
        },
    );
    expect(calls).toBe(1);
    expect(result[0]).toEqual({ status: "rejected", reason: error });
});

test("stopping an in-flight retry preserves the result without another submission", async () => {
    const stop = new AbortController();
    const result = await runCreationImageBatch(
        { ...options(), stopRetrySignal: stop.signal },
        {
            run: async () => {
                stop.abort();
                return { images: [{ dataUrl: "/already-paid-result" }] };
            },
            retryContext,
            wait: async () => {
                throw new Error("must not wait");
            },
        },
    );
    expect(result[0]).toMatchObject({ status: "fulfilled", value: { images: [{ dataUrl: "/already-paid-result" }] } });
});

test("polling disconnects and uncertain submissions do not create replacement tasks", async () => {
    for (const error of [new TypeError("Failed to fetch"), new Error("stream disconnected before completion"), failure("uncertain", { billing: { status: "uncertain", amountMicrocredits: 1, reservedMicrocredits: 1, refundedMicrocredits: 0 } })]) {
        let calls = 0;
        const result = await runCreationImageBatch(options(), {
            run: async () => {
                calls++;
                throw error;
            },
            retryContext,
            wait: async () => {
                throw new Error("must not wait");
            },
        });
        expect(calls).toBe(1);
        expect(result[0]).toEqual({ status: "rejected", reason: error });
    }
});

test("a polling disconnect resumes the same task and a later failure joins automatic retry", async () => {
    let submissions = 0;
    const queried: string[] = [];
    const observed: GenerationTask[] = [];
    const result = await runCreationImageBatch(
        { ...options(), onTaskUpdate: (task) => observed.push(task) },
        {
            run: async (request) => {
                submissions++;
                if (submissions === 1) {
                    request.onTaskUpdate?.(failed("original", { status: "running" }));
                    throw new TypeError("Failed to fetch");
                }
                expect(request.retryOf).toBe("original");
                return { images: [{ dataUrl: "/success" }] };
            },
            resume: async (id) => {
                queried.push(id);
                throw failure(id);
            },
            retryContext,
            wait: async () => {},
        },
    );
    expect(submissions).toBe(2);
    expect(queried).toEqual(["original"]);
    expect(observed[0].clientContext).toMatchObject({ batchIndex: 0, batchCount: 1 });
    expect(result[0].status).toBe("fulfilled");
});

test("resuming a successful task reads its result without submitting another generation", async () => {
    let submissions = 0;
    const result = await runCreationImageBatch(options(), {
        run: async (request) => {
            submissions++;
            request.onTaskUpdate?.(failed("original", { status: "running" }));
            throw new Error("Network error");
        },
        resume: async () => failed("original", { status: "succeeded", resultJson: JSON.stringify({ images: [{ dataUrl: "/saved" }] }) }),
        retryContext,
        wait: async () => {},
    });
    expect(submissions).toBe(1);
    expect(result[0]).toMatchObject({ status: "fulfilled", value: { images: [{ dataUrl: "/saved" }] } });
});

test("cancelled, recoverable, moderated and invalid requests pause automatic regeneration", () => {
    for (const changes of [
        { status: "cancelled" as const },
        { status: "succeeded" as const },
        { canRecoverMedia: true },
        { errorCode: "content_moderation" },
        { errorCode: "invalid_argument" },
        { errorCode: "quota_exceeded" },
        { error: "生成服务鉴权失败" },
        { error: "费用状态不确定" },
        { outputs: [{ outputIndex: 0, mediaType: "image" as const, providerArtifactRef: "paid-image" }] },
    ])
        expect(canRetryCreationImage(failed("task", changes))).toBe(false);
    expect(canRetryCreationImage(failed("temporary"))).toBe(true);
});

test("page cancellation interrupts backoff", async () => {
    const page = new AbortController();
    const result = await runCreationImageBatch(
        { ...options(), signal: page.signal, onRetryState: () => page.abort() },
        {
            run: async () => {
                throw failure("task");
            },
            retryContext,
            wait: async () => {
                throw new DOMException("Aborted", "AbortError");
            },
        },
    );
    expect(result[0].status).toBe("rejected");
    if (result[0].status === "rejected") expect(result[0].reason.name).toBe("AbortError");
});
