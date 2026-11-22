"use client";

import { Suspense, useEffect, useState, type ReactNode } from "react";
import Link, { useLinkStatus } from "next/link";
import { usePathname, useRouter } from "next/navigation";
import {
  CalendarDays,
  CircleHelp,
  LayoutDashboard,
  LogOut,
  Menu,
  Users,
  X,
} from "lucide-react";

import { checkInMember, removeCheckIn } from "@/app/actions";
import { Button } from "@/components/ui/button";
import { getSupabaseBrowserClient } from "@/lib/supabase/client";
import RollCallLogo from "@/components/brand/rollcall-logo";
import { Avatar } from "@/components/rollcall/check-in/attendance-view";
import {
  clearDeviceCaches,
  flushOutbox,
  getPendingOutboxCount,
  reconcileCacheOwner,
  subscribeOutboxCount,
} from "@/components/rollcall/check-in/check-in-outbox";
import { useToast } from "@/components/rollcall/layout/toast-provider";

const navItems = [
  { label: "Dashboard", href: "/dashboard", icon: LayoutDashboard },
  { label: "Events", href: "/events", icon: CalendarDays },
  { label: "Members", href: "/members", icon: Users },
] as const;

function isActive(pathname: string | null, href: string) {
  if (pathname === null) return false;
  if (href === "/dashboard") return pathname === "/" || pathname === href;
  return pathname === href || pathname.startsWith(`${href}/`);
}

function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <RollCallLogo compact />
      <span className="min-w-0">
        <span className="block font-heading text-xl font-bold leading-tight tracking-[-.03em] text-foreground">
          RollCall
        </span>
        <span className="block text-[13px] font-semibold leading-tight tracking-normal text-muted-foreground">
          FNC UK Community Centre
        </span>
      </span>
    </span>
  );
}

function NavLinkHint() {
  const { pending } = useLinkStatus();
  return (
    <span
      aria-hidden="true"
      className={`ml-auto size-1.5 rounded-full bg-primary transition-opacity duration-150 ${
        pending ? "animate-pulse opacity-100 delay-100" : "opacity-0"
      }`}
    />
  );
}

function NavLinksView({
  pathname,
  label,
  onNavigate,
}: {
  pathname: string | null;
  label: string;
  onNavigate?: () => void;
}) {
  return (
    <nav className="grid gap-1" aria-label={label}>
      {navItems.map(({ label: itemLabel, href, icon: Icon }) => {
        const active = isActive(pathname, href);
        return (
          <Link
            key={href}
            href={href}
            aria-current={active ? "page" : undefined}
            onClick={onNavigate}
            className={`flex min-h-12 items-center gap-3 rounded-lg px-3 py-2.5 text-[15px] font-bold transition-colors ${
              active
                ? "bg-tint text-accent-foreground"
                : "text-muted-foreground hover:bg-muted hover:text-foreground"
            }`}
          >
            <Icon
              className={`size-5 ${
                active ? "text-primary" : "text-muted-foreground"
              }`}
            />
            {itemLabel}
            <NavLinkHint />
          </Link>
        );
      })}
    </nav>
  );
}

// usePathname() is runtime data for dynamic routes, so it lives in its own
// Suspense boundary; the links themselves prerender in the static shell.
function NavLinks({
  label,
  onNavigate,
}: {
  label: string;
  onNavigate?: () => void;
}) {
  return (
    <Suspense
      fallback={
        <NavLinksView pathname={null} label={label} onNavigate={onNavigate} />
      }
    >
      <ActiveNavLinks label={label} onNavigate={onNavigate} />
    </Suspense>
  );
}

function ActiveNavLinks({
  label,
  onNavigate,
}: {
  label: string;
  onNavigate?: () => void;
}) {
  const pathname = usePathname();
  return (
    <NavLinksView pathname={pathname} label={label} onNavigate={onNavigate} />
  );
}

function DrawerFooter({
  isSigningOut,
  pendingOutboxCount,
  onSignOut,
  onHelp,
}: {
  isSigningOut: boolean;
  pendingOutboxCount: number;
  onSignOut: () => void;
  onHelp: () => void;
}) {
  const hasPendingOutbox = pendingOutboxCount > 0;
  const pendingLabel = `${pendingOutboxCount} check-in${pendingOutboxCount === 1 ? "" : "s"} waiting to sync`;

  return (
    <div className="mt-auto flex flex-col gap-1 pt-4">
      <Button
        variant="ghost"
        className="min-h-12 w-full justify-start gap-3 px-3 py-2.5 text-[15px] font-bold text-muted-foreground hover:bg-muted hover:text-foreground"
        onClick={onHelp}
      >
        <CircleHelp className="size-5 text-muted-foreground" />
        Help
      </Button>

      <Button
        variant="ghost"
        aria-label="Sign out"
        className="min-h-12 w-full justify-start gap-3 px-3 py-2.5 text-[15px] font-bold text-muted-foreground hover:bg-destructive/10 hover:text-destructive"
        disabled={hasPendingOutbox}
        onClick={onSignOut}
        loading={isSigningOut}
      >
        {!isSigningOut && <LogOut className="size-5" />}
        <span>{isSigningOut ? "Signing out..." : "Sign out"}</span>
      </Button>

      {hasPendingOutbox && (
        <p
          role="status"
          className="px-3 text-xs font-semibold leading-4 text-muted-foreground"
        >
          {pendingLabel} — finish syncing before signing out.
        </p>
      )}

      <div className="mt-2 flex items-center gap-3 border-t border-border px-1.5 pt-[18px]">
        <Avatar initials="SS" small />
        <div className="min-w-0">
          <strong className="block truncate text-[15px] font-bold">
            Season Shrestha
          </strong>
          <span className="mt-0.5 block text-xs font-semibold text-muted-foreground">
            Workspace · Volunteer
          </span>
        </div>
      </div>
    </div>
  );
}

export default function AppShell({ children }: { children: ReactNode }) {
  const router = useRouter();
  const showToast = useToast();
  const [isMobileNavOpen, setIsMobileNavOpen] = useState(false);
  const [isSigningOut, setIsSigningOut] = useState(false);
  const [pendingOutboxCount, setPendingOutboxCount] = useState(0);

  useEffect(() => {
    let active = true;

    async function flushPendingIfOnline() {
      if (getPendingOutboxCount() === 0) return;
      if (typeof navigator !== "undefined" && navigator.onLine === false) {
        return;
      }
      await flushOutbox({
        syncFn: (item) =>
          checkInMember(item.eventId, item.memberId, {
            idempotent: true,
            createdAt: item.createdAt,
          }),
        deleteFn: (item) => removeCheckIn(item.checkInId),
      });
    }

    const syncCount = () => {
      if (!active) return;
      setPendingOutboxCount(getPendingOutboxCount());
    };

    syncCount();
    const unsubscribe = subscribeOutboxCount((count) => {
      if (!active) return;
      setPendingOutboxCount(count);
    });

    void getSupabaseBrowserClient()
      .auth.getUser()
      .then(async ({ data }) => {
        if (!active) return;
        if (data?.user?.id) {
          await reconcileCacheOwner(data.user.id);
          syncCount();
        }
        await flushPendingIfOnline();
      })
      .catch(() => {
        // Ignore session lookup errors; server actions enforce auth.
      });

    const handleOnline = () => {
      void flushPendingIfOnline();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void flushPendingIfOnline();
      }
    };

    window.addEventListener("online", handleOnline);
    document.addEventListener("visibilitychange", handleVisibilityChange);
    return () => {
      active = false;
      unsubscribe();
      window.removeEventListener("online", handleOnline);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
    };
  }, []);

  async function signOut() {
    const remaining = getPendingOutboxCount();
    if (remaining > 0) {
      setPendingOutboxCount(remaining);
      showToast(
        `${remaining} check-in${remaining === 1 ? "" : "s"} still waiting to sync. Please wait before signing out.`,
        "error",
      );
      return;
    }

    setIsMobileNavOpen(false);
    setIsSigningOut(true);
    try {
      const { error } = await getSupabaseBrowserClient().auth.signOut();
      if (error) {
        showToast(error.message, "error");
        setIsSigningOut(false);
        return;
      }
      await clearDeviceCaches();
      showToast("Signed out successfully", "success");
      router.replace("/login");
    } catch (error) {
      showToast(
        error instanceof Error ? error.message : "Unable to sign out",
        "error",
      );
      setIsSigningOut(false);
    }
  }

  return (
    <div className="min-h-screen bg-background text-foreground">
      <div className="flex min-h-screen">
        <aside className="sticky top-0 hidden h-dvh w-64 shrink-0 flex-col overflow-y-auto border-r border-border bg-card px-4 py-7 lg:flex">
          <div className="mb-10 px-2">
            <Logo />
          </div>

          <NavLinks label="Primary navigation" />
          <DrawerFooter
            isSigningOut={isSigningOut}
            pendingOutboxCount={pendingOutboxCount}
            onSignOut={() => void signOut()}
            onHelp={() => showToast("Help center coming soon")}
          />
        </aside>

        {isMobileNavOpen && (
          <div className="fixed inset-0 z-40 lg:hidden">
            <button
              aria-label="Close menu"
              className="absolute inset-0 bg-foreground/45"
              onClick={() => setIsMobileNavOpen(false)}
              type="button"
            />
            <aside className="relative flex h-full w-72 flex-col rounded-r-2xl bg-card px-4 py-6 shadow-xl">
              <div className="mb-8 flex items-center justify-between gap-2 px-2">
                <Logo />
                <Button
                  aria-label="Close menu"
                  size="icon"
                  variant="ghost"
                  className="rounded-full"
                  onClick={() => setIsMobileNavOpen(false)}
                >
                  <X />
                </Button>
              </div>
              <NavLinks
                label="Mobile navigation"
                onNavigate={() => setIsMobileNavOpen(false)}
              />
              <DrawerFooter
                isSigningOut={isSigningOut}
                pendingOutboxCount={pendingOutboxCount}
                onSignOut={() => void signOut()}
                onHelp={() => {
                  setIsMobileNavOpen(false);
                  showToast("Help center coming soon");
                }}
              />
            </aside>
          </div>
        )}

        <div className="mx-auto w-full max-w-[1180px] px-4 pb-20 sm:px-8 lg:px-12">
          <header className="flex h-16 items-center justify-between lg:hidden">
            <div className="flex items-center gap-3">
              <Button
                variant="ghost"
                size="icon"
                className="rounded-full bg-card ring-1 ring-border"
                aria-expanded={isMobileNavOpen}
                aria-label="Open menu"
                onClick={() => setIsMobileNavOpen(true)}
              >
                <Menu />
              </Button>
              <span className="flex items-center gap-2.5 font-heading text-lg font-bold tracking-[-.03em]">
                <RollCallLogo compact />
                RollCall
              </span>
            </div>
          </header>
          <main>{children}</main>
        </div>
      </div>
    </div>
  );
}
