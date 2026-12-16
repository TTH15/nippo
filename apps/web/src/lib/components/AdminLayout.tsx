"use client";

import { restrictFinancialCapabilities } from "@/lib/financialCapabilities";

import { useEffect, useLayoutEffect, useState, useRef } from "react";
import Link from "next/link";
import Image from "next/image";
import { usePathname, useRouter } from "next/navigation";
import { FontAwesomeIcon } from "@fortawesome/react-fontawesome";
import { faChevronDown, faLock, faRightFromBracket, faXmark } from "@fortawesome/free-solid-svg-icons";
import type { IconDefinition } from "@fortawesome/fontawesome-svg-core";
import { activeAdminNavGroup, activeAdminNavHref, adminNavItems as navItems, type NavChild, type NavItem } from "./adminNavItems";
import { AdminSidebar } from "@/lib/components/AdminSidebar";
import { scrollAdminNavItemIntoView } from "@/lib/ui/scrollAdminNavItemIntoView";
import { SmoothCollapse } from "./SmoothCollapse";
import { clearAuth, getStoredDriver, getToken, setAuth, apiFetch, type StoredDriver } from "@/lib/api";
import { useApi } from "@/lib/useApi";
import { getCompany } from "@/config/companies";
import { canAdminWrite, isAdminViewerRole } from "@/lib/authz";
import { ModeSwitchFab } from "@/lib/components/ModeSwitchFab";

// 試験提供中バッジ。ラベルの直後に置く。
function BetaBadge() {
  return (
    <span className="inline-flex items-center rounded-full bg-violet-100 px-1.5 py-px text-[10px] font-bold leading-none text-violet-700">
      β
    </span>
  );
}

// ロック済みメニュー行（クリック不可）。「権限が無い＝そもそも開けない」ことを見せる。
function LockedNavRow({ label, icon }: { label: string; icon?: IconDefinition }) {
  return (
    <div
      className="flex items-center gap-2 px-3 group-data-[sidebar-open]/sidebar:px-[17px] py-2.5 rounded-lg text-[13px] font-bold text-slate-300 cursor-not-allowed select-none"
      title={`${label}：権限がありません`}
      aria-label={label}
      aria-disabled
    >
      {icon && <FontAwesomeIcon icon={icon} className="w-3.5 h-3.5 opacity-60" />}
      <span className="group-data-[sidebar-open=false]/sidebar:invisible">{label}</span>
      <span className="ml-auto flex items-center gap-2 group-data-[sidebar-open=false]/sidebar:invisible">
        <FontAwesomeIcon icon={faLock} className="w-3 h-3 opacity-70" />
      </span>
    </div>
  );
}

export function AdminLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname() ?? "";
  const router = useRouter();
  const [driver, setDriver] = useState<StoredDriver | null>(null);
  const [openMenu, setOpenMenu] = useState<string | null>(() => activeAdminNavGroup(pathname));
  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  useEffect(() => {
    let active = true;
    let checking = false;
    const refreshCapabilities = async () => {
      if (checking || !active || document.visibilityState === "hidden") return;
      const stored = getStoredDriver(), token = getToken();
      if (!stored || !token) return;
      checking = true;
      try {
        const latest = await apiFetch<{ capabilities: string[]; role: string }>("/api/admin/capabilities", { cache: "no-store" });
        if (!active || getStoredDriver()?.id !== stored.id) return;
        if (latest.role !== stored.role || JSON.stringify([...latest.capabilities].sort()) !== JSON.stringify([...(stored.capabilities ?? [])].sort())) {
          setAuth(token, { ...stored, role: latest.role, capabilities: latest.capabilities });
          // 古い金額キャッシュと画面内の権限状態をまとめて破棄する。
          window.location.reload();
        }
      } catch { /* 個々のAPIは毎回DB認可し、取得失敗時は拒否する。 */ }
      finally { checking = false; }
    };
    void refreshCapabilities();
    const timer = window.setInterval(() => void refreshCapabilities(), 60_000);
    window.addEventListener("focus", refreshCapabilities);
    return () => { active = false; window.clearInterval(timer); window.removeEventListener("focus", refreshCapabilities); };
  }, []);
  // 要対応件数は統合エンドポイント1本（/api/admin/badges）を SWR でグローバルに
  // キャッシュする。ページ遷移で AdminLayout が再マウントされても前回値が即返るため、
  // バッジが一瞬消えない。60秒ごとに自動更新（従来の5本×60秒ポーリングを1本に統合）。
  const badgesApi = useApi<{
    dailyUnread: number | null;
    otherUnread: number | null;
    oilAlert: number | null;
    licenseAlert: number | null;
    pendingApproval: number | null;
  }>("/api/admin/badges", { refreshInterval: 60000 });
  const dailyUnreadCount = Number(badgesApi.data?.dailyUnread) || 0;
  const otherUnreadCount = Number(badgesApi.data?.otherUnread) || 0;
  // オイル交換が迫っている車両の台数（「管理」メニューに通知バッジで表示）
  const oilAlertCount = Number(badgesApi.data?.oilAlert) || 0;
  // 免許更新が迫っているドライバーの人数（「管理」「ドライバー」メニューに通知バッジで表示）
  const licenseAlertCount = Number(badgesApi.data?.licenseAlert) || 0;
  // 参加承認待ちの申請件数（「ドライバー」→「参加・承認」に通知バッジで表示）
  const pendingApprovalCount = Number(badgesApi.data?.pendingApproval) || 0;
  const company = getCompany(process.env.NEXT_PUBLIC_COMPANY_CODE);
  const canWrite = canAdminWrite(driver?.role);
  const isViewer = isAdminViewerRole(driver?.role);
  // メニューのロック判定。capabilities 未取得（旧セッション・読込前）のときはロックしない
  //（誤ロックを避ける。最終的な防壁はサーバー側の requirePermission 403）。
  const capList = driver?.capabilities ? [...restrictFinancialCapabilities(new Set(driver.capabilities))] : undefined;
  const isLocked = (cap?: string | string[]) => Array.isArray(capList) && !!cap && !(Array.isArray(cap) ? cap.some(item => capList.includes(item)) : capList.includes(cap));

  useEffect(() => {
    setDriver(getStoredDriver());
  }, []);

  // モバイルヘッダーの実高さを CSS 変数へ公開する。ページ側の sticky ツールバーは
  // top: var(--admin-header-h) で貼り付けるため、端末差・フォント差でズレない
  // （PC ではヘッダーが非表示＝高さ 0 になり、そのままページ上端に貼り付く）。
  const mobileHeaderRef = useRef<HTMLElement | null>(null);
  useLayoutEffect(() => {
    const el = mobileHeaderRef.current;
    const apply = () => {
      const h = el?.getBoundingClientRect().height ?? 0;
      document.documentElement.style.setProperty("--admin-header-h", `${Math.round(h)}px`);
    };
    apply();
    if (!el || typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", apply);
      return () => window.removeEventListener("resize", apply);
    }
    const ro = new ResizeObserver(apply);
    ro.observe(el);
    window.addEventListener("resize", apply);
    return () => {
      ro.disconnect();
      window.removeEventListener("resize", apply);
    };
  }, []);

  // ページ遷移時に最新化（キャッシュ値は保持したまま裏で再検証するのでバッジは消えない）。
  useEffect(() => {
    void badgesApi.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname]);

  const [logoutError, setLogoutError] = useState("");
  const logout = async () => {
    setLogoutError("");
    try {
    await clearAuth();
    router.push("/login");
    } catch (error) { setLogoutError(error instanceof Error ? error.message : "ログアウトできませんでした"); }
  };

  const isActive = (href: string) => activeAdminNavHref(pathname) === href;

  useEffect(() => {
    setOpenMenu(activeAdminNavGroup(pathname));
  }, [pathname]);

  const toggleMenu = (label: string) => setOpenMenu((current) => current === label ? null : label);

  useEffect(() => {
    if (!openMenu) return;
    const timer = window.setTimeout(() => {
      const panel = document.getElementById(`${mobileNavOpen ? "admin-mobile-nav" : "admin-nav"}-${openMenu}`);
      scrollAdminNavItemIntoView(panel);
    }, 170);
    return () => window.clearTimeout(timer);
  }, [openMenu, mobileNavOpen]);

  const getChildUnreadCount = (href: string) => {
    if (href === "/admin/daily") return dailyUnreadCount;
    if (href === "/admin/misc-reports/others") return otherUnreadCount;
    if (href === "/admin/vehicles") return oilAlertCount;
    if (href === "/admin/users") return licenseAlertCount;
    if (href === "/admin/users/pending") return pendingApprovalCount;
    return 0;
  };

  const getParentUnreadCount = (item: Extract<NavItem, { children: NavChild[] }>) => {
    if (item.label === "車両") return oilAlertCount;
    if (item.label === "報告") return dailyUnreadCount + otherUnreadCount;
    if (item.label === "ドライバー") return licenseAlertCount + pendingApprovalCount;
    return 0;
  };

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 max-md:bg-transparent">
      {logoutError && <p role="alert" className="fixed bottom-4 left-4 z-[100] rounded-lg border border-red-200 bg-white p-3 text-sm text-red-700">{logoutError}</p>}
      {/* モバイルヘッダー（運営モードの外枠。ダークで「運営に居る」ことを示す） */}
      {/* z-40: ページ内の sticky テーブルヘッダー（z-20〜30）より前面に置き、スクロール時の重なりを防ぐ */}
      {/* 高さは実測して --admin-header-h に公開する（ページ側の sticky がこの値で貼り付く） */}
      <header
        ref={mobileHeaderRef}
        className="sticky top-0 z-40 flex h-14 items-center justify-between gap-2 px-3 border-b border-brand-700 bg-brand-800/95 backdrop-blur shadow-sm md:hidden"
      >
        <button
          type="button"
          onClick={() => setMobileNavOpen(true)}
          className="inline-flex flex-col items-center justify-center w-9 h-9 rounded-md border border-brand-600 bg-brand-700"
          aria-label="メニューを開く"
        >
          <span className="sr-only">メニュー</span>
          <span className="block w-4 h-0.5 bg-slate-100 rounded-sm" />
          <span className="block w-4 h-0.5 bg-slate-100 rounded-sm mt-1" />
          <span className="block w-4 h-0.5 bg-slate-100 rounded-sm mt-1" />
        </button>
        {/* ロゴは濃色の塗りを含むため、ダークヘッダーでは白チップに載せて視認性を保つ */}
        <Link href="/admin" className="inline-flex items-center rounded-lg bg-white px-1.5">
          <Image
            src={"/logo/hakotora-logo_secondary_logo.svg"}
            alt="ハコ虎"
            width={120}
            height={40}
            className="h-9 w-auto"
            priority
          />
        </Link>
        <button
          onClick={logout}
          className="px-2.5 py-1 rounded-md font-bold text-slate-300 hover:text-white"
          title="ログアウト"
        >
          <FontAwesomeIcon icon={faRightFromBracket} className="w-4 h-4" />
        </button>
      </header>

      <div className="flex flex-1 min-h-0">
        <AdminSidebar logo={
          <Link href="/admin" className="inline-flex max-w-full items-center">
            <Image src="/logo/hakotora-logo_primary_logo.svg" alt="ハコ虎" width={150} height={50}
              className="h-auto w-full max-w-[150px]" priority />
          </Link>
        }>{({ open: sidebarOpen, expand }) => <>
          {/* Navigation */}
          <nav aria-label="管理メニュー" className="min-h-0 flex-1 overflow-y-auto overscroll-contain py-3">
            <ul className="space-y-0.5 px-2">
              {navItems.map((item) => {
                if (item.children) {
                  const filteredChildren = canWrite
                    ? item.children
                    : item.children.filter((c) => c.href !== "/admin/invoices/new");
                  const unlockedChildren = filteredChildren.filter((c) => !isLocked(c.cap));
                  // 配下すべてに権限が無ければ親ごとロック
                  if (unlockedChildren.length === 0) {
                    return (
                      <li key={item.label}>
                        <LockedNavRow label={item.label} icon={item.icon} />
                      </li>
                    );
                  }
                  const hasActiveChild = unlockedChildren.some((c) => isActive(c.href));
                  const isOpen = openMenu === item.label;
                  const panelId = `admin-nav-${item.label}`;

                  return (
                    <li key={item.label}>
                      <button
                        type="button"
                        id={`${panelId}-button`}
                        aria-expanded={isOpen}
                        aria-controls={panelId}
                        onClick={() => { if (sidebarOpen) toggleMenu(item.label); else { setOpenMenu(item.label); expand(`${panelId}-button`); } }}
                        aria-label={getParentUnreadCount(item) > 0 ? `${item.label}（要確認${getParentUnreadCount(item)}件）` : item.label} title={item.label}
                        className={`flex min-h-11 w-full group-data-[sidebar-open=false]/sidebar:w-12 items-center gap-2 rounded-lg px-[17px] py-2 text-left text-[13px] font-bold transition-colors ${hasActiveChild
                          ? "bg-amber-100 text-amber-800"
                          : isOpen ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
                      >
                        {item.icon && <span className="relative shrink-0"><FontAwesomeIcon icon={item.icon} className="h-3.5 w-3.5 opacity-90" />{getParentUnreadCount(item) > 0 && <span aria-hidden="true" className="absolute -right-1 -top-1 hidden h-1.5 w-1.5 rounded-full bg-rose-500 group-data-[sidebar-open=false]/sidebar:block"/>}</span>}
                        <span className="whitespace-nowrap group-data-[sidebar-open=false]/sidebar:invisible">{item.label}</span>
                        <span className="ml-auto flex items-center gap-2 group-data-[sidebar-open=false]/sidebar:invisible">
                          {getParentUnreadCount(item) > 0 && (
                            <span className="inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] leading-none text-white tabular-nums">
                              {getParentUnreadCount(item)}
                            </span>
                          )}
                          <FontAwesomeIcon icon={faChevronDown} className={`h-3 w-3 opacity-60 transition-transform motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`} />
                        </span>
                      </button>
                      <SmoothCollapse open={isOpen} id={panelId} labelledBy={`${panelId}-button`} speed="quick">
                        <ul className="mb-1 ml-2 border-l border-slate-200">
                          {filteredChildren.map((child) => (
                            <li key={child.href}>
                              {isLocked(child.cap) ? <LockedNavRow label={child.label} icon={child.icon} /> : (
                                <Link
                                  href={child.href}
                                  aria-label={child.label} title={child.label}
                                  aria-current={isActive(child.href) ? "page" : undefined}
                                  className={`flex min-h-11 group-data-[sidebar-open=false]/sidebar:w-11 items-center gap-2 rounded-lg px-2 py-2 text-[12px] font-semibold transition-colors ${isActive(child.href)
                                    ? "bg-amber-50 text-amber-800"
                                    : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
                                >
                                  {child.icon && <FontAwesomeIcon icon={child.icon} className="h-3.5 w-3.5 shrink-0 opacity-90" />}
                                  <span className="whitespace-nowrap group-data-[sidebar-open=false]/sidebar:invisible">{child.label}</span>
                                  {child.beta && <span className="whitespace-nowrap group-data-[sidebar-open=false]/sidebar:invisible"><BetaBadge /></span>}
                                  {getChildUnreadCount(child.href) > 0 && (
                                    <span className="ml-auto group-data-[sidebar-open=false]/sidebar:invisible inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] leading-none text-white tabular-nums">
                                      {getChildUnreadCount(child.href)}
                                    </span>
                                  )}
                                </Link>
                              )}
                            </li>
                          ))}
                        </ul>
                      </SmoothCollapse>
                    </li>
                  );
                }

                if (isLocked(item.cap)) {
                  return (
                    <li key={item.href}>
                      <LockedNavRow label={item.label} icon={item.icon} />
                    </li>
                  );
                }
                const active = isActive(item.href);
                const linkUnread = getChildUnreadCount(item.href);
                return (
                  <li key={item.href}>
                    <Link
                      href={item.href}
                      aria-label={item.label} title={item.label}
                      aria-current={active ? "page" : undefined}
                      className={`flex min-h-11 group-data-[sidebar-open=false]/sidebar:w-12 items-center gap-2 px-[17px] py-2.5 rounded-lg text-[13px] font-bold transition-colors ${active
                          ? "bg-amber-100 text-amber-800"
                          : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                        }`}
                    >
                      {item.icon && (
                        <FontAwesomeIcon icon={item.icon} className="w-3.5 h-3.5 shrink-0 opacity-90" />
                      )}
                      <span className="whitespace-nowrap group-data-[sidebar-open=false]/sidebar:invisible">{item.label}</span>
                      {item.beta && <span className="whitespace-nowrap group-data-[sidebar-open=false]/sidebar:invisible"><BetaBadge /></span>}
                      {/* chevron を持たないリンクも、同じ幅のスペーサーでバッジ右端を親項目と揃える */}
                      <span className="ml-auto flex items-center gap-2 group-data-[sidebar-open=false]/sidebar:invisible">
                        {linkUnread > 0 && (
                          <span className="inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] leading-none tabular-nums">
                            {linkUnread}
                          </span>
                        )}
                        <span className="w-3" aria-hidden="true" />
                      </span>
                    </Link>
                  </li>
                );
              })}
            </ul>
          </nav>

          {/* User section */}
          <div inert={!sidebarOpen || undefined} aria-hidden={!sidebarOpen || undefined} className="shrink-0 p-4 border-t border-slate-200 group-data-[sidebar-open=false]/sidebar:invisible">
            <div className="flex items-center justify-between">
              <Link href="/admin/account" className="min-w-0 hover:opacity-70 transition-opacity">
                <p className="text-sm font-bold text-slate-900 truncate">{driver?.name}</p>
                <p className="text-[11px] text-slate-500 font-medium">
                  {company.name}
                  {isViewer ? "（閲覧）" : ""}
                </p>
              </Link>
              <button
                onClick={logout}
                className="px-2.5 py-1 rounded-md font-bold text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
                title="ログアウト"
              >
                <FontAwesomeIcon icon={faRightFromBracket} className="w-4 h-4" />
              </button>
            </div>
          </div>
        </>}
        </AdminSidebar>

        {/* モバイル用ドロワーナビ。常時マウントし、開閉ともスライド＋フェードで滑らかに動かす
            （条件付きマウントだと初期状態が無く transition が効かない） */}
        <div
          inert={mobileNavOpen ? undefined : true}
          className={`fixed inset-0 z-50 md:hidden ${mobileNavOpen ? "" : "pointer-events-none"}`}
          aria-hidden={!mobileNavOpen}
        >
          <button
            type="button"
            tabIndex={mobileNavOpen ? 0 : -1}
            className={`absolute inset-0 bg-black/40 transition-opacity duration-300 ease-out ${
              mobileNavOpen ? "opacity-100" : "opacity-0"
            }`}
            onClick={() => setMobileNavOpen(false)}
            aria-label="メニューを閉じる"
          />
          <aside
            className={`absolute right-0 top-0 h-full w-64 max-w-[80%] bg-white text-slate-700 flex flex-col shadow-2xl transition-transform duration-300 ease-out will-change-transform ${
              mobileNavOpen ? "translate-x-0" : "translate-x-full"
            }`}
          >
              <div className="h-16 flex items-center justify-between border-b border-slate-200 px-3">
                <Link
                  href="/admin"
                  className="inline-flex items-center"
                  onClick={() => setMobileNavOpen(false)}
                >
                  <Image
                    src={"/logo/hakotora-logo_secondary_logo.svg"}
                    alt="ハコ虎"
                    width={130}
                    height={40}
                    className="h-10 w-auto"
                    priority
                  />
                </Link>
                <button
                  type="button"
                  onClick={() => setMobileNavOpen(false)}
                  className="p-1.5 rounded-md text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                  aria-label="メニューを閉じる"
                >
                  <FontAwesomeIcon icon={faXmark} className="h-4 w-4" />
                </button>
              </div>
              <nav className="flex-1 overflow-y-auto py-3">
                <ul className="space-y-0.5 px-2">
                  {navItems.map((item) => {
                    if (item.children) {
                      const filteredChildren = canWrite
                        ? item.children
                        : item.children.filter((c) => c.href !== "/admin/invoices/new");
                      const unlockedChildren = filteredChildren.filter((c) => !isLocked(c.cap));
                      // 配下すべてに権限が無ければ見出しごとロック表示
                      if (unlockedChildren.length === 0) {
                        return (
                          <li key={item.label}>
                            <LockedNavRow label={item.label} icon={item.icon} />
                          </li>
                        );
                      }
                      const hasActiveChild = unlockedChildren.some((child) => isActive(child.href));
                      const isOpen = openMenu === item.label;
                      const panelId = `admin-mobile-nav-${item.label}`;
                      return (
                        <li key={item.label}>
                          <button
                            type="button"
                            id={`${panelId}-button`}
                            aria-expanded={isOpen}
                            aria-controls={panelId}
                            onClick={() => toggleMenu(item.label)}
                            className={`flex min-h-11 w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-[13px] font-bold ${hasActiveChild
                              ? "bg-amber-100 text-amber-800"
                              : isOpen ? "bg-slate-100 text-slate-900" : "text-slate-600 hover:bg-slate-100"}`}
                          >
                            {item.icon && <FontAwesomeIcon icon={item.icon} className="h-3.5 w-3.5" />}
                            {item.label}
                            <span className="ml-auto flex items-center gap-2">
                              {getParentUnreadCount(item) > 0 && (
                                <span className="inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] text-white tabular-nums">
                                  {getParentUnreadCount(item)}
                                </span>
                              )}
                              <FontAwesomeIcon icon={faChevronDown} className={`h-3 w-3 opacity-60 transition-transform motion-reduce:transition-none ${isOpen ? "rotate-180" : ""}`} />
                            </span>
                          </button>
                          <SmoothCollapse open={isOpen} id={panelId} labelledBy={`${panelId}-button`} speed="quick">
                            <ul className="mb-1 ml-5 border-l border-slate-200 pl-2">
                              {filteredChildren.map((child) => (
                                <li key={child.href}>
                                  {isLocked(child.cap) ? <LockedNavRow label={child.label} icon={child.icon} /> : (
                                    <Link
                                      href={child.href}
                                      onClick={() => setMobileNavOpen(false)}
                                      aria-current={isActive(child.href) ? "page" : undefined}
                                      className={`flex min-h-11 items-center gap-2 rounded-lg px-2 py-2 text-[12px] font-semibold ${isActive(child.href)
                                        ? "bg-amber-50 text-amber-800"
                                        : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"}`}
                                    >
                                      {child.icon && <FontAwesomeIcon icon={child.icon} className="h-3.5 w-3.5 shrink-0" />}
                                      <span>{child.label}</span>
                                      {child.beta && <BetaBadge />}
                                      {getChildUnreadCount(child.href) > 0 && (
                                        <span className="ml-auto inline-flex min-h-5 min-w-5 items-center justify-center rounded-full bg-rose-500 px-1 text-[10px] text-white tabular-nums">
                                          {getChildUnreadCount(child.href)}
                                        </span>
                                      )}
                                    </Link>
                                  )}
                                </li>
                              ))}
                            </ul>
                          </SmoothCollapse>
                        </li>
                      );
                    }
                    if (isLocked(item.cap)) {
                      return (
                        <li key={item.href}>
                          <LockedNavRow label={item.label} icon={item.icon} />
                        </li>
                      );
                    }
                    const active = isActive(item.href);
                    const linkUnread = getChildUnreadCount(item.href);
                    return (
                      <li key={item.href}>
                        <Link
                          href={item.href}
                          onClick={() => setMobileNavOpen(false)}
                          className={`flex items-center gap-2 px-3 py-2.5 rounded-lg text-[13px] font-bold ${active
                              ? "bg-amber-100 text-amber-800"
                              : "text-slate-600 hover:bg-slate-100 hover:text-slate-900"
                            }`}
                        >
                          {item.icon && (
                            <FontAwesomeIcon icon={item.icon} className="w-3.5 h-3.5 opacity-90" />
                          )}
                          {item.label}
                          {item.beta && <BetaBadge />}
                          {linkUnread > 0 && (
                            <span className="ml-auto inline-flex items-center justify-center min-w-5 h-5 px-1 rounded-full bg-rose-500 text-white text-[10px] leading-none tabular-nums">
                              {linkUnread}
                            </span>
                          )}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </nav>
              <div className="p-4 border-t border-slate-200 text-sm text-slate-600">
                <Link href="/admin/account" onClick={() => setMobileNavOpen(false)} className="block mb-2">
                  <p className="font-bold">{driver?.name}</p>
                  <p className="text-[11px] text-slate-500">
                    {company.name}
                    {isViewer ? "（閲覧）" : ""}
                  </p>
                </Link>
                <button
                  onClick={logout}
                  className="w-full mt-1 inline-flex items-center justify-center gap-2 px-3 py-2 rounded-md bg-slate-100 text-slate-800 hover:bg-slate-200 text-sm font-semibold"
                >
                  <FontAwesomeIcon icon={faRightFromBracket} className="w-4 h-4" />
                  ログアウト
                </button>
              </div>
            </aside>
        </div>

        {/* Main content。スマホ幅ではダークな外枠の上に載るライトのシートにする
            （既存 admin ページの配色を変えずにモード識別色を成立させるため） */}
        <main className="relative flex-1 overflow-auto max-md:mt-1.5 max-md:rounded-t-2xl max-md:bg-slate-50">
          <div className="px-3 py-4 md:p-6">{children}</div>
        </main>
      </div>
      {/* スマホ幅のみ: ドライバー画面への切替 FAB（旧サイドバー/ドロワーのリンクを置換） */}
      <ModeSwitchFab mode="admin" />
    </div>
  );
}
