"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  Activity,
  Bot,
  BriefcaseBusiness,
  Command,
  GitBranch,
  LogOut,
  Menu,
  Moon,
  Play,
  Search,
  Server,
  ShieldCheck,
  Sun,
  X,
} from "lucide-react";
import { useApp } from "@/components/providers/app-provider";

const NAV_ITEMS = [
  { href: "/", label: "Overview", icon: Activity, shortcut: "G O" },
  { href: "/github", label: "GitHub Maintainer", icon: GitBranch, shortcut: "G G" },
  { href: "/internships", label: "Internships & Mail", icon: BriefcaseBusiness, shortcut: "G I" },
  { href: "/copilot", label: "Apply Copilot", icon: Bot, shortcut: "G C" },
  { href: "/architecture", label: "Gateway & Vault", icon: Server, shortcut: "G V" },
];

export function AppShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const router = useRouter();
  const {
    theme,
    toggleTheme,
    envMode,
    setEnvMode,
    session,
    authReady,
    firebaseEnabled,
    signInDemo,
    signInWithGoogle,
    authenticateGateway,
    resetPassword,
    signOut,
    commandOpen,
    setCommandOpen,
    runRepoScan,
    discoverInternships,
    runCopilotBatch,
    services,
    copilotQueue,
    toasts,
    dismissToast,
  } = useApp();

  const [mobileNavOpen, setMobileNavOpen] = useState(false);
  const [cmdQuery, setCmdQuery] = useState("");
  const [authMode, setAuthMode] = useState<"login" | "register">("login");
  const [loginName, setLoginName] = useState("");
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [authBusy, setAuthBusy] = useState(false);
  const [authError, setAuthError] = useState<string | null>(null);

  const pausedCount = useMemo(
    () => copilotQueue.filter((c) => c.status === "paused-captcha").length,
    [copilotQueue]
  );

  const healthyCount = useMemo(
    () => services.filter((s) => s.status === "healthy").length,
    [services]
  );

  const commandActions = useMemo(
    () => [
      ...NAV_ITEMS.map((item) => ({
        id: `nav-${item.href}`,
        label: `Go to ${item.label}`,
        group: "Navigation",
        action: () => router.push(item.href),
      })),
      {
        id: "act-scan",
        label: "Run GitHub Daily Maintenance Scan",
        group: "Automations",
        action: () => runRepoScan(),
      },
      {
        id: "act-jobs",
        label: "Scan Latest Internships & Draft Mails",
        group: "Automations",
        action: () => discoverInternships(),
      },
      {
        id: "act-copilot",
        label: "Run Apply Copilot Queue Batch",
        group: "Automations",
        action: () => runCopilotBatch(),
      },
      {
        id: "act-theme",
        label: `Switch to ${theme === "light" ? "Dark" : "Light"} Surface`,
        group: "Preferences",
        action: () => toggleTheme(),
      },
    ],
    [discoverInternships, router, runCopilotBatch, runRepoScan, theme, toggleTheme]
  );

  const filteredCommands = useMemo(() => {
    const q = cmdQuery.trim().toLowerCase();
    if (!q) return commandActions;
    return commandActions.filter(
      (c) =>
        c.label.toLowerCase().includes(q) || c.group.toLowerCase().includes(q)
    );
  }, [cmdQuery, commandActions]);

  if (!authReady && !session) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-4 py-3 text-xs text-muted">
          <div className="flex h-6 w-6 items-center justify-center rounded border border-line-strong bg-subtle font-mono text-[11px] font-semibold text-ink">
            CD
          </div>
          <span>Opening workspace...</span>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <div className="min-h-screen bg-canvas flex items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-lg border border-line bg-surface p-6">
          <div className="flex items-center justify-between border-b border-line pb-4">
            <div className="flex items-center gap-2">
              <div className="flex h-7 w-7 items-center justify-center rounded-md border border-line-strong bg-subtle font-mono text-xs font-semibold">
                CD
              </div>
              <div>
                <div className="text-sm font-semibold text-ink">Cadence Ops</div>
                <div className="text-[11px] text-muted">
                  {firebaseEnabled ? "Firebase Multi-User Auth" : "JWT Gateway Auth"}
                </div>
              </div>
            </div>
            <button
              onClick={toggleTheme}
              className="rounded-md border border-line p-1.5 text-muted hover:text-ink"
              aria-label="Toggle theme"
            >
              {theme === "light" ? <Moon className="h-3.5 w-3.5" /> : <Sun className="h-3.5 w-3.5" />}
            </button>
          </div>
          <form
            className="mt-5 space-y-4"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!loginEmail.trim() || loginPassword.length < 6) {
                setAuthError("Enter a valid email and at least 6 character password.");
                return;
              }
              setAuthBusy(true);
              setAuthError(null);
              const res = await authenticateGateway(
                loginEmail.trim(),
                loginPassword,
                authMode,
                loginName.trim() || undefined
              );
              setAuthBusy(false);
              if (!res.ok && res.error) {
                setAuthError(res.error);
              }
            }}
          >
            {authError && (
              <div className="rounded-md border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-600 dark:text-rose-400">
                {authError}
              </div>
            )}
            {firebaseEnabled && (
              <>
                <button
                  type="button"
                  disabled={authBusy}
                  onClick={async () => {
                    setAuthBusy(true);
                    setAuthError(null);
                    const res = await signInWithGoogle();
                    setAuthBusy(false);
                    if (!res.ok && res.error) {
                      setAuthError(res.error);
                    }
                  }}
                  className="w-full rounded-md border border-line-strong bg-canvas px-3 py-2 text-[13px] font-medium text-ink hover:bg-subtle disabled:opacity-50 transition-colors"
                >
                  Continue with Google (Firebase)
                </button>
                <div className="relative flex items-center py-0.5">
                  <div className="flex-grow border-t border-line" />
                  <span className="mx-2 shrink text-[10px] uppercase tracking-wider text-muted">
                    or email
                  </span>
                  <div className="flex-grow border-t border-line" />
                </div>
              </>
            )}

            <div className="flex rounded-md border border-line bg-canvas p-0.5 text-[12px]">
              <button
                type="button"
                onClick={() => {
                  setAuthMode("login");
                  setAuthError(null);
                }}
                className={`flex-1 rounded py-1 font-medium ${
                  authMode === "login"
                    ? "bg-surface text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setAuthMode("register");
                  setAuthError(null);
                }}
                className={`flex-1 rounded py-1 font-medium ${
                  authMode === "register"
                    ? "bg-surface text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                Create Account
              </button>
            </div>
            {authMode === "register" && (
              <div>
                <label className="block text-[12px] font-medium text-ink">
                  Full Name
                </label>
                <input
                  type="text"
                  value={loginName}
                  onChange={(e) => setLoginName(e.target.value)}
                  placeholder="Your Name"
                  className="mt-1.5 w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
                />
              </div>
            )}
            <div>
              <label className="block text-[12px] font-medium text-ink">
                Workspace Email
              </label>
              <input
                type="email"
                value={loginEmail}
                onChange={(e) => setLoginEmail(e.target.value)}
                placeholder="you@example.com"
                className="mt-1.5 w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
                required
              />
            </div>
            <div>
              <div className="flex items-center justify-between">
                <label className="block text-[12px] font-medium text-ink">
                  Password
                </label>
                {firebaseEnabled && authMode === "login" && (
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={async () => {
                      if (!loginEmail.trim()) {
                        setAuthError("Enter your Workspace Email first to reset password.");
                        return;
                      }
                      setAuthBusy(true);
                      setAuthError(null);
                      const res = await resetPassword(loginEmail.trim());
                      setAuthBusy(false);
                      if (!res.ok && res.error) setAuthError(res.error);
                    }}
                    className="text-[11px] text-muted hover:text-ink underline underline-offset-2"
                  >
                    Forgot password?
                  </button>
                )}
              </div>
              <input
                type="password"
                value={loginPassword}
                onChange={(e) => setLoginPassword(e.target.value)}
                placeholder="Min 6 characters"
                minLength={6}
                className="mt-1.5 w-full rounded-md border border-line bg-canvas px-3 py-2 text-[13px] text-ink outline-none focus:border-ink"
                required
              />
            </div>
            <button
              type="submit"
              disabled={authBusy}
              className="w-full rounded-md bg-ink px-3 py-2 text-[13px] font-medium text-canvas hover:opacity-90 disabled:opacity-50 transition-opacity"
            >
              {authBusy
                ? "Verifying..."
                : authMode === "login"
                  ? "Sign In to My Workspace"
                  : "Create Isolated Workspace"}
            </button>

            <div className="border-t border-line pt-3 flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => signInDemo("demo@cadence.dev")}
                className="text-[11px] font-medium text-muted hover:text-ink underline underline-offset-2"
              >
                Preview Demo Sandbox
              </button>
              <span className="font-mono text-[10px] text-muted">
                Firebase + Aiven Free
              </span>
            </div>
          </form>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-canvas text-ink flex">
      {/* Desktop Left Rail */}
      <aside className="no-print hidden lg:sticky lg:top-0 lg:flex lg:h-screen lg:w-[232px] lg:shrink-0 lg:flex-col border-r border-line bg-surface">
        <div className="flex h-12 items-center justify-between border-b border-line px-4">
          <Link href="/" className="flex items-center gap-2.5">
            <div className="flex h-6 w-6 items-center justify-center rounded border border-line-strong bg-subtle font-mono text-[11px] font-semibold text-ink">
              CD
            </div>
            <span className="text-[13px] font-semibold tracking-tight text-ink">
              Cadence
            </span>
          </Link>
          <span className="rounded border border-line bg-subtle px-1.5 py-0.5 font-mono text-[10px] text-muted">
            v1.0
          </span>
        </div>

        <nav className="flex-1 space-y-0.5 p-2.5">
          <div className="px-2 pb-1.5 pt-1 text-[10px] font-medium uppercase tracking-wider text-muted">
            Workspaces
          </div>
          {NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = pathname === item.href;
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`flex items-center justify-between rounded-md px-2.5 py-1.5 text-[13px] transition-colors ${
                  active
                    ? "bg-subtle font-medium text-ink"
                    : "text-muted hover:bg-subtle/60 hover:text-ink"
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <Icon className="h-4 w-4 stroke-[1.75]" />
                  {item.label}
                </span>
                {item.href === "/copilot" && pausedCount > 0 && (
                  <span className="rounded bg-amber-500/15 px-1.5 py-0.5 font-mono text-[10px] font-medium text-amber-700 dark:text-amber-400">
                    {pausedCount}
                  </span>
                )}
              </Link>
            );
          })}
        </nav>

        <div className="border-t border-line p-3 space-y-2.5">
          <div className="rounded-md border border-line bg-canvas p-2.5">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-ink flex items-center gap-1.5">
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-500" />
                Gateway Mesh
              </span>
              <span className="font-mono text-[10px] tabular-nums text-muted">
                {healthyCount}/{services.length} up
              </span>
            </div>
            <div className="mt-1.5 flex items-center justify-between text-[11px] text-muted">
              <span>JWT Expires</span>
              <span className="font-mono tabular-nums">{session.expiresIn}</span>
            </div>
          </div>

          <div className="flex items-center justify-between px-1">
            <div className="min-w-0">
              <div className="truncate text-[12px] font-medium text-ink">
                {session.name}
              </div>
              <div className="truncate font-mono text-[10px] text-muted">
                {session.email}
              </div>
            </div>
            <button
              onClick={signOut}
              title="Sign out"
              className="rounded p-1.5 text-muted hover:bg-subtle hover:text-ink"
            >
              <LogOut className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </aside>

      {/* Mobile Drawer */}
      {mobileNavOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-black/40"
            onClick={() => setMobileNavOpen(false)}
          />
          <aside className="relative z-10 flex w-64 flex-col border-r border-line bg-surface">
            <div className="flex h-12 items-center justify-between border-b border-line px-4">
              <span className="text-sm font-semibold">Cadence</span>
              <button
                onClick={() => setMobileNavOpen(false)}
                className="rounded p-1 text-muted hover:text-ink"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <nav className="flex-1 space-y-1 p-3">
              {NAV_ITEMS.map((item) => {
                const Icon = item.icon;
                const active = pathname === item.href;
                return (
                  <Link
                    key={item.href}
                    href={item.href}
                    onClick={() => setMobileNavOpen(false)}
                    className={`flex items-center gap-2.5 rounded-md px-2.5 py-2 text-[13px] ${
                      active
                        ? "bg-subtle font-medium text-ink"
                        : "text-muted hover:text-ink"
                    }`}
                  >
                    <Icon className="h-4 w-4" />
                    {item.label}
                  </Link>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Content Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Utility Bar */}
        <header className="no-print sticky top-0 z-30 flex h-12 items-center justify-between border-b border-line bg-surface/95 px-4 backdrop-blur-sm lg:px-6">
          <div className="flex items-center gap-2.5">
            <button
              onClick={() => setMobileNavOpen(true)}
              className="rounded-md border border-line p-1.5 text-muted hover:text-ink lg:hidden"
              aria-label="Open menu"
            >
              <Menu className="h-4 w-4" />
            </button>
            <button
              onClick={() => setCommandOpen(true)}
              className="flex items-center gap-2 rounded-md border border-line bg-canvas px-2.5 py-1 text-[12px] text-muted hover:border-line-strong hover:text-ink transition-colors"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Jump or trigger action...</span>
              <span className="sm:hidden">Search</span>
              <kbd className="ml-2 inline-flex items-center gap-0.5 rounded border border-line bg-surface px-1 py-0.5 font-mono text-[10px]">
                <Command className="h-2.5 w-2.5" />K
              </kbd>
            </button>
          </div>

          <div className="flex items-center gap-2">
            {/* Environment Switcher */}
            <div className="hidden sm:flex items-center rounded-md border border-line bg-canvas p-0.5 text-[11px]">
              <button
                onClick={() => setEnvMode("sandbox")}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  envMode === "sandbox"
                    ? "bg-surface text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                UI Sandbox
              </button>
              <button
                onClick={() => setEnvMode("gateway")}
                className={`rounded px-2 py-0.5 font-medium transition-colors ${
                  envMode === "gateway"
                    ? "bg-surface text-ink shadow-sm"
                    : "text-muted hover:text-ink"
                }`}
              >
                Gateway :8000
              </button>
            </div>

            <Link
              href="/architecture"
              className="hidden md:inline-flex items-center gap-1.5 rounded-md border border-line bg-canvas px-2.5 py-1 font-mono text-[11px] text-muted hover:text-ink"
            >
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-500" />
              JWT Active
            </Link>

            <button
              onClick={toggleTheme}
              className="rounded-md border border-line bg-canvas p-1.5 text-muted hover:text-ink transition-colors"
              aria-label="Toggle color theme"
            >
              {theme === "light" ? (
                <Moon className="h-3.5 w-3.5" />
              ) : (
                <Sun className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1360px] flex-1 p-4 lg:p-6">
          {children}
        </main>
      </div>

      {/* Command Palette Modal */}
      {commandOpen && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-center bg-black/45 pt-20 p-4"
          onClick={() => setCommandOpen(false)}
        >
          <div
            className="w-full max-w-lg overflow-hidden rounded-lg border border-line bg-surface"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center border-b border-line px-3">
              <Search className="h-4 w-4 text-muted" />
              <input
                autoFocus
                value={cmdQuery}
                onChange={(e) => setCmdQuery(e.target.value)}
                placeholder="Type a workspace or automation command..."
                className="w-full bg-transparent px-3 py-3 text-[13px] text-ink outline-none placeholder:text-muted"
              />
              <button
                onClick={() => setCommandOpen(false)}
                className="rounded border border-line px-1.5 py-0.5 font-mono text-[10px] text-muted"
              >
                ESC
              </button>
            </div>
            <div className="max-h-72 overflow-y-auto p-1.5">
              {filteredCommands.map((cmd) => (
                <button
                  key={cmd.id}
                  onClick={() => {
                    cmd.action();
                    setCommandOpen(false);
                    setCmdQuery("");
                  }}
                  className="flex w-full items-center justify-between rounded-md px-3 py-2 text-left text-[13px] text-ink hover:bg-subtle"
                >
                  <span className="flex items-center gap-2">
                    <Play className="h-3 w-3 text-muted" />
                    {cmd.label}
                  </span>
                  <span className="font-mono text-[10px] uppercase tracking-wider text-muted">
                    {cmd.group}
                  </span>
                </button>
              ))}
              {filteredCommands.length === 0 && (
                <div className="px-3 py-6 text-center text-[12px] text-muted">
                  No matching commands.
                </div>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Toast Notifications */}
      <div className="no-print fixed bottom-4 right-4 z-50 flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className="flex items-start justify-between gap-3 rounded-md border border-line bg-surface p-3 shadow-sm"
          >
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-[12px] font-medium text-ink">
                <span
                  className={`h-1.5 w-1.5 rounded-full ${
                    toast.tone === "success"
                      ? "bg-emerald-500"
                      : toast.tone === "warning"
                        ? "bg-amber-500"
                        : "bg-sky-500"
                  }`}
                />
                {toast.title}
              </div>
              {toast.detail && (
                <p className="mt-0.5 truncate text-[11px] text-muted">
                  {toast.detail}
                </p>
              )}
            </div>
            <button
              onClick={() => dismissToast(toast.id)}
              className="text-muted hover:text-ink"
              aria-label="Dismiss"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}
