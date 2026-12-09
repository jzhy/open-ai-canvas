#!/usr/bin/env node
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createRequire } from "node:module";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const webDir = resolve(root, "web");
const require = createRequire(resolve(webDir, "package.json"));
const { createServer, loadEnv } = await import(pathToFileURL(require.resolve("vite")).href);
const configured = process.argv[2] || process.env.VITE_API_PROXY_TARGET || loadEnv("development", webDir, "VITE_").VITE_API_PROXY_TARGET;
if (!configured) throw new Error("请传入云端 HTTPS 地址，或在 web/.env.local 中设置 VITE_API_PROXY_TARGET。");
const endpoint = new URL(configured);
if (endpoint.protocol !== "https:" || endpoint.username || endpoint.password || endpoint.pathname !== "/" || endpoint.search || endpoint.hash) {
    throw new Error("云端地址必须是没有路径、查询参数或账号信息的 HTTPS origin。");
}
const target = endpoint.origin;
process.env.VITE_API_PROXY_TARGET = target;
process.env.VITE_CANVAS_BACKEND_URL = "/api";

const proxy = {
    target,
    changeOrigin: true,
    xfwd: false,
    ws: true,
    cookieDomainRewrite: "",
    configure(server) {
        server.on("proxyReq", (outgoing, incoming) => {
            if (incoming.headers.origin === `http://${incoming.headers.host}`) outgoing.setHeader("origin", target);
            outgoing.setHeader("x-forwarded-proto", "https");
            outgoing.setHeader("x-forwarded-host", endpoint.host);
        });
        server.on("proxyRes", (response) => {
            // Only the loopback HTTP response drops Secure; upstream remains HTTPS.
            if (response.headers["set-cookie"]) response.headers["set-cookie"] = response.headers["set-cookie"].map((cookie) => cookie.replace(/;\s*Secure(?=;|$)/gi, ""));
        });
    },
};
const server = await createServer({
    root: webDir,
    configFile: resolve(webDir, "vite.config.ts"),
    server: {
        host: "127.0.0.1",
        port: 3000,
        strictPort: true,
        proxy: { "/api": proxy, "/oauth/linuxdo/callback": proxy },
    },
});
await server.listen();
server.printUrls();
console.log(`Cloud backend: ${target}`);
