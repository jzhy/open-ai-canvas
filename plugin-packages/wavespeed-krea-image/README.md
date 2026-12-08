# WaveSpeed Krea Image

用于 `wavespeed-ai/krea-v2-large/text-to-image` 的专用异步图片协议。渠道提供 WaveSpeed Bearer API Key，Base URL 为 `https://api.wavespeed.ai/api/v3`。

创建请求为 `POST /{{model}}`，JSON 包含 `prompt`、`aspect_ratio`、`creativity` 和 `reference`。比例可选 `1:1`、`4:3`、`3:2`、`16:9`、`2.35:1`、`4:5`、`2:3`、`9:16`，默认 `1:1`。创意强度为 `raw`、`low`、`medium`、`high`，默认 `medium`，通过 `providerOptions.wavespeed-krea-image.creativity` 映射。

风格参考图映射为 `reference: [{image: 公网原图URL, strength: 1}]`，最多10张；无参考图时发送空数组。每次生成一张图。不发送质量、分辨率、数量和输出格式等上游未声明字段，不支持蒙版编辑。

响应 `data.id` 为任务标识，使用 `GET /predictions/{{taskId}}/result` 查询；`data.status` 表示状态，`data.outputs` 是完成后的图片地址，`data.error` 是失败信息。宿主下载持久化临时结果。模型能力、价格和启用状态由系统渠道单独配置。
