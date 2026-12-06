// Standalone runner entry only. Not a Next route; live auth/API imports are replaced at build time.
// /preview/admin            … 登録ページ × シナリオ × 役割の一覧
// /preview/admin/<slug>?scenario=<name>&role=<admin|accounting|viewer> … 本番ページ本体を fixture で表示
import { useEffect, useMemo, useState, useSyncExternalStore, type ComponentType } from "react";
import { createFixtureStore } from "@/lib/preview/fixtureStore";
import { VehicleDetailProvider } from "@/lib/components/VehicleDetailSheet";
import { buildPreviewHref, parsePreviewLocation, PREVIEW_ROLES, PREVIEW_ROLE_ORDER } from "@/lib/preview/scenario";
import { scenariosOf } from "@/lib/preview/fixtureStore";
import TimelinePreview from "./shift-timeline/TimelinePreview";
import { PREVIEW_PAGES, findPageBySlug } from "./fixtures";
import { PreviewRuntimeContext, setPreviewRuntime, type PreviewRuntime } from "./kernel/runtime";
import { PREVIEW_PREFIX, slugFromPreviewPath, toPreviewHref } from "./kernel/paths";

function useLocation() {
  const read = () => ({ pathname: window.location.pathname, search: window.location.search });
  const [location, setLocation] = useState(read);
  useEffect(() => {
    const onChange = () => setLocation(read());
    window.addEventListener("popstate", onChange);
    window.addEventListener("preview:navigate", onChange);
    return () => {
      window.removeEventListener("popstate", onChange);
      window.removeEventListener("preview:navigate", onChange);
    };
  }, []);
  return location;
}

function navigate(adminHref: string) {
  const href = toPreviewHref(adminHref, window.location.search);
  window.history.pushState(null, "", href);
  window.dispatchEvent(new Event("preview:navigate"));
}

function IndexPage({ missing }: { missing: string | null }) {
  return (
    <div className="min-h-screen bg-slate-100 px-4 py-8">
      <div className="mx-auto max-w-2xl space-y-5">
        <div>
          <h1 className="text-lg font-bold text-slate-900">管理画面プレビュー（本番ページ本体）</h1>
          <p className="mt-1 text-xs text-slate-500">ログイン不要。URLの scenario と role で任意の状態を開く。架空データ・外部送信なし。</p>
        </div>
        {missing && (
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-800">
            <span className="font-bold">{missing}</span> はまだプレビューに登録されていません。scripts/previews/fixtures に fixture を追加すると開けます。
          </div>
        )}
        <div className="space-y-3">
          {PREVIEW_PAGES.map((page) => {
            const scenarios = scenariosOf(page.fixture);
            const base = `${PREVIEW_PREFIX}/${page.slug}`;
            return (
              <div key={page.slug} className="rounded-xl border border-slate-200 bg-white p-4">
                <div className="flex items-baseline justify-between gap-2">
                  <a href={base} className="text-sm font-semibold text-slate-900 hover:underline">{page.fixture.title}</a>
                  <span className="text-[11px] text-slate-400">{page.fixture.pathname}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {Object.entries(scenarios).map(([key, definition]) => (
                    <a key={key} href={buildPreviewHref(base, { scenario: key })} title={definition.description} className="rounded-full border border-slate-300 bg-white px-2 py-0.5 text-[11px] font-bold text-slate-600 hover:border-slate-500">
                      {definition.label}
                    </a>
                  ))}
                </div>
                <div className="mt-2 flex flex-wrap gap-1.5">
                  {PREVIEW_ROLE_ORDER.map((role) => (
                    <a key={role} href={buildPreviewHref(base, { role })} className="rounded-full border border-dashed border-slate-300 px-2 py-0.5 text-[11px] font-bold text-slate-500 hover:border-slate-500">
                      {PREVIEW_ROLES[role].label}で開く
                    </a>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
        <p className="text-[11px] text-slate-400">例: {PREVIEW_PREFIX}/vehicles?scenario=long-name&role=viewer</p>
      </div>
    </div>
  );
}

function ResettablePage({ Page, store }: { Page: ComponentType; store: { subscribe: (listener: () => void) => () => void; readonly resetVersion: number } }) {
  const resetVersion = useSyncExternalStore(store.subscribe, () => store.resetVersion, () => 0);
  return <Page key={resetVersion} />;
}

export default function AdminPreviewApp() {
  const location = useLocation();
  // 本番の素のa要素も隔離URLへ接続する（Next Link/Routerはkernel側で差し替え済み）。
  useEffect(() => {
    const click = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
      if (!(link instanceof HTMLAnchorElement) || link.target === "_blank" || link.hasAttribute("download")) return;
      const url = new URL(link.href, window.location.href);
      if (url.origin !== window.location.origin || !url.pathname.startsWith("/admin/")) return;
      event.preventDefault();
      navigate(url.pathname + url.search);
    };
    // モーダル内のクリックは伝播を止めるため、capture で本番リンクを拾う。
    document.addEventListener("click", click, true);
    return () => document.removeEventListener("click", click, true);
  }, []);
  const slug = slugFromPreviewPath(location.pathname);
  const page = slug ? findPageBySlug(slug) : undefined;
  const { scenario, role } = parsePreviewLocation(location.search);

  // ページ・シナリオ・役割が変わったら fixture を作り直す（本番でルート遷移で再マウントされるのと同じ）
  const store = useMemo(() => (page ? createFixtureStore(page.fixture, { scenario, role }) : null), [page, scenario, role]);
  // runtime は描画前に確定させる（子の useSWR・Link が初回描画で参照する）。通知は行わず、
  // フック側は Context で受け取るので描画中の購読者更新は起きない。
  const runtime = useMemo<PreviewRuntime | null>(() => {
    if (!page || !store) return null;
    const next = { store, pathname: page.fixture.pathname, search: location.search, navigate };
    setPreviewRuntime(next);
    return next;
  }, [page, store, location.search]);
  useEffect(() => {
    if (page) document.title = `ハコ虎｜プレビュー ${page.fixture.title}`;
  }, [page]);

  if (!page || !store || !runtime) {
    const params = new URLSearchParams(location.search);
    return <IndexPage missing={slug ? `${PREVIEW_PREFIX}/${slug}` : params.get("missing")} />;
  }
  const Page = page.slug === "shifts" && store.scenario === "vehicle-timeline" ? TimelinePreview : page.Page;
  return (
    <PreviewRuntimeContext.Provider value={runtime}>
      {/* 本番の (admin)/layout.tsx と同じく、運営の画面ではプレートの長押しで詳細が出る */}
      <VehicleDetailProvider>
        <ResettablePage key={`${page.slug}:${store.scenario}:${store.role}`} Page={Page} store={store} />
      </VehicleDetailProvider>
    </PreviewRuntimeContext.Provider>
  );
}
