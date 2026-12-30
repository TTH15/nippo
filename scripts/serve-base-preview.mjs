// ハコ虎 Base の操作プレビュー。apps/base/src の実画面を架空データで動かす。認証・DB・API には接続しない。
// 使い方: npm run preview:base -- --port 3213
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "node:http";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(path.join(root, "apps/web/package.json"));
const preview = path.join(root, "scripts/base-preview");
const args = process.argv.slice(2);
const port = args.includes("--port") ? Number(args[args.indexOf("--port") + 1]) : 3213;
if (!Number.isInteger(port) || port < 1024 || port > 65535) throw new Error("Invalid port");

const aliases = { "react-native": "native.tsx", "react-native-safe-area-context": "safe-area.tsx", "@expo/vector-icons": "icons.tsx" };
const result = await require("esbuild").build({
  entryPoints: [path.join(preview, "entry.tsx")], bundle: true, write: false, platform: "browser", format: "esm", jsx: "automatic",
  loader: { ".png": "dataurl", ".jpg": "dataurl" }, metafile: true, define: { "process.env.NODE_ENV": '"development"' },
  plugins: [{ name: "isolate-native", setup(build) {
    build.onResolve({ filter: /.*/ }, a => {
      if (aliases[a.path]) return { path: path.join(preview, aliases[a.path]) };
      if (/^(@\/|@supabase|@platform|expo|react-native|@repo\/core\/(api|auth))/.test(a.path)) return { errors: [{ text: `Live service forbidden: ${a.path}` }] };
    });
  } }],
});
if (Object.keys(result.metafile.inputs).some(p => /packages\/(auth|api-client)\/|\/server\/|node_modules\/(expo-|react-native)/.test(p))) throw new Error("Live service bundled");

const config = require(path.join(root, "apps/base/tailwind.config.js"));
delete config.presets;
const tailwind = async source => (await require("postcss")([require("tailwindcss")({ ...config, content: [path.join(root, "apps/base/src/**/*.{ts,tsx}")] })]).process(source, { from: undefined })).css;
const [preflight, utilities] = await Promise.all([tailwind("@tailwind base;"), tailwind("@tailwind components; @tailwind utilities;")]);
// RN の既定値に合わせる（View は縦並び・縮まない、Text は親の色を継がない）
const base = `
.rn-view{display:flex;flex-direction:column;position:relative;min-width:0;min-height:0;flex-shrink:0;box-sizing:border-box;border-style:solid}
.rn-button{text-align:left;cursor:pointer}.rn-button:disabled{cursor:default}.rn-button:focus-visible,.rn-input:focus-visible,select:focus-visible{outline:2px solid #2563eb;outline-offset:2px}
.rn-text{display:block;color:#000;font-size:14px;font-weight:400;text-align:left;overflow-wrap:anywhere;max-width:100%}
.rn-scroll{overflow-y:auto;min-height:0;flex-shrink:1}.rn-input{min-width:0;outline:none;resize:none}
.rn-spinner{border:3px solid currentColor;border-top-color:transparent;border-radius:50%;animation:rn-spin .9s linear infinite}@keyframes rn-spin{to{transform:rotate(1turn)}}
html,body{margin:0;font-family:-apple-system,BlinkMacSystemFont,"Hiragino Sans",sans-serif}.app{height:100dvh;display:flex;flex-direction:column}
.shell{min-height:100dvh;background:#dfe3e7;padding:0 16px 24px}.shell header{display:flex;flex-wrap:wrap;gap:8px 16px;align-items:center;padding:12px 0;font-size:14px;color:#252a30}
.shell select{height:36px;border-radius:8px;border:1px solid #a9b0b8;background:#fff;padding:0 8px}.shell header button{height:36px;border-radius:8px;background:#252a30;color:#fff;padding:0 12px}
.shell iframe{border:0;border-radius:14px;background:#fff;display:block;box-shadow:0 6px 28px #0003}`;
const html = '<!doctype html><html lang="ja"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>ハコ虎 Base｜操作プレビュー</title><link rel="stylesheet" href="/style.css"><div id="root"></div><script type="module" src="/app.js"></script></html>';
const files = new Map([
  ["/style.css", ["text/css", preflight + base + utilities]], ["/app.js", ["text/javascript", result.outputFiles[0].text]],
  ...["/", "/preview/admin/base", "/preview/admin/base/app"].map(p => [p, ["text/html; charset=utf-8", html]]),
]);
createServer((req, res) => {
  const file = files.get(new URL(req.url ?? "/", "http://localhost").pathname);
  if (!file || req.method !== "GET") { res.writeHead(404).end(); return; }
  res.writeHead(200, { "Content-Type": file[0], "Cache-Control": "no-store",
    "Content-Security-Policy": "default-src 'self'; connect-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; object-src 'none'; form-action 'none'; frame-ancestors 'self'" });
  res.end(file[1]);
}).listen(port, "127.0.0.1", () => console.log(`Preview: http://127.0.0.1:${port}/preview/admin/base`));
