import { describe, expect, test } from "bun:test";
import { CONTENT_MODERATION_MESSAGE, generationErrorMessage, generationFailureMetadata } from "../src/lib/generation-error";
import { STORAGE_LIMIT_REASONS } from "../src/lib/workspace-storage";

test("Agent history quota explains recovery without offering file storage", () => {
    const reason = "agent_history_capacity_exceeded";
    expect(generationErrorMessage({ reason })).toContain("管理员");
    expect(generationErrorMessage({ reason })).not.toMatch(/充值|购买|素材/);
    expect(STORAGE_LIMIT_REASONS.has(reason)).toBe(false);
    expect(STORAGE_LIMIT_REASONS.has("storage_capacity_exceeded")).toBe(true);
});

describe("reference upload failures", () => {
    test("does not diagnose network failures as object storage configuration failures", () => {
        expect(generationErrorMessage(new Error("参考图片上传失败：Network Error"))).toBe("参考素材上传失败，网络连接异常，请检查网络后重试。");
        expect(generationErrorMessage(new Error("参考媒体上传失败：timeout of 60000ms exceeded"))).toBe("参考素材上传超时，请检查网络后重试。");
    });
    test("preserves upload authentication and storage quota causes", () => {
        const cause = Object.assign(new Error("request rejected"), { status: 401 });
        expect(generationErrorMessage(new Error("参考图片上传失败：request rejected", { cause }))).toBe("参考素材上传失败，登录已失效，请重新登录后重试。");
        expect(generationErrorMessage(new Error("参考图片上传失败", { cause: { reason: "storage_capacity_exceeded" } }))).toContain("存储空间不足");
    });
    test("does not invent a storage configuration diagnosis for unknown uploads", () => {
        expect(generationErrorMessage("参考图片上传失败")).toBe("参考素材上传失败，请重试；若持续失败，请重新上传参考素材。");
        expect(generationErrorMessage("参考图片上传失败：文件过大，无法上传")).toBe("参考素材文件过大，请缩小文件后重新上传。");
    });
    test("keeps an explicit object storage diagnosis", () => {
        expect(generationErrorMessage("参考图片上传失败：OSS 上传失败")).toContain("对象存储");
        expect(generationErrorMessage("参考图片上传失败：UserDisable")).toContain("账号已停用");
    });
});

describe("safe upstream error details", () => {
    const detail = "非常抱歉，生成的图片可能违反了关于裸露、色情或情色内容的防护限制。请重试或修改提示语。";
    test("drops upstream detail from the card", () => {
        const message = `模型服务拒绝了请求，请检查模型和参数；上游：${detail}`;
        expect(generationErrorMessage(new Error(message))).toBe("模型服务拒绝了请求，请检查模型和参数");
    });
    test("does not replace a safe upstream message with a generic HTTP hint", () => {
        const message = `模型服务暂时不可用（HTTP 500）；上游：${detail}`;
        expect(generationErrorMessage(message)).toBe("模型服务暂时不可用，请稍后再试。");
        expect(generationErrorMessage("模型服务暂时不可用（HTTP 500）")).toBe("模型服务暂时不可用，请稍后再试。");
    });
    test("keeps details when moderation metadata is stored", () => {
        const message = `内容审核未通过；上游：${detail}`;
        const metadata = generationFailureMetadata(message, "test prompt");
        expect(metadata.errorDetails).toBe(CONTENT_MODERATION_MESSAGE);
        expect(metadata.generationErrorCode).toBe("sensitive_words_detected");
    });
    test("gives actionable hints for known upstream failures", () => {
        expect(generationErrorMessage(`模型服务暂时不可用（HTTP 503）；上游：model_not_found request id abc`)).toContain("更换模型");
        expect(generationErrorMessage(`模型服务拒绝请求；上游：image file too large 25MB`)).toContain("压缩图片");
    });
    test("upstream marker does not bypass URL hiding", () => {
        expect(generationErrorMessage("模型服务请求失败；上游：https://private.test")).toBe("模型服务请求失败");
    });
});
