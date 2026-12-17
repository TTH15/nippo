/** @type {import('next').NextConfig} */
const nextConfig = {
  // workspace の TS ソース（@repo/core と @platform/*）を Next がトランスパイルする
  transpilePackages: ["@repo/core", "@platform/auth", "@platform/api-client"],
  // sharp はネイティブ依存（libvips）を持つ。外部パッケージとして扱わせないと、
  // 関数から .node/.so が見つからず読み込みに失敗する（2026-09-09 に本番で発生）。
  serverExternalPackages: ["oidc-provider", "sharp", "@gltf-transform/core", "@gltf-transform/extensions"],
  // 外部AI連携のメニューは、入口を有効にした環境のビルドだけに出す。
  env: { NEXT_PUBLIC_MCP_ENABLED: process.env.MCP_ENABLED === "1" ? "1" : "" },
  // 外部AI連携: 発行元にパスがあるOAuthサーバーの公開情報（RFC 8414）の置き場所。
  async rewrites() {
    return [{ source: "/.well-known/oauth-authorization-server/api/oauth", destination: "/api/oauth/.well-known/openid-configuration" }];
  },
  // 車両登録時にサーバーでナンバープレートの GLB を作る（src/server/vehicles/plateModel.ts）。
  // 字形の SVG とプレートの無地の型は fs で読むため、関数へ同梱されるよう明示する。
  outputFileTracingIncludes: {
    "/api/admin/vehicles/**": [
      "./public/number_plate/**",
      "./src/server/vehicles/plate-blanks/**",
    ],
  },
};
export default nextConfig;
