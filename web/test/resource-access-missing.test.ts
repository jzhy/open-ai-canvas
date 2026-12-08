import { afterEach, expect, test } from "bun:test";
import { apiClient, ApiError } from "@/services/api/request";
import { clearResourceAccessCache, getResourceAccess } from "@/services/api/resources";

const previousAdapter = apiClient.defaults.adapter;
afterEach(() => {
    apiClient.defaults.adapter = previousAdapter;
    clearResourceAccessCache();
});

test("a missing resource stops repeated variant requests while a deliberate refresh can recover it", async () => {
    clearResourceAccessCache();
    let calls = 0;
    let ready = false;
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
                            resourceId: "missing-image",
                            ...(ready
                                ? { access: { resourceId: "missing-image", requestedVariant: "original", actualVariant: "original", url: "/signed-original", delivery: "platform-local", refreshAt: new Date(Date.now() + 60000).toISOString() } }
                                : { error: { code: 404, reason: "not_found", msg: "资源不存在或不可访问" } }),
                        },
                    ],
                },
            },
        };
    };
    const read = () => getResourceAccess("resource:missing-image", "display", "thumbnail");
    await expect(read()).rejects.toBeInstanceOf(ApiError);
    await expect(getResourceAccess("resource:missing-image", "display", "original")).rejects.toMatchObject({ status: 404 });
    await expect(read()).rejects.toMatchObject({ status: 404 });
    expect(calls).toBe(1);
    ready = true;
    expect((await getResourceAccess("resource:missing-image", "display", "original", "", { forceRefresh: true })).actualVariant).toBe("original");
    expect(calls).toBe(2);
});
