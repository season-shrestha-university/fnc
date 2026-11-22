import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { mockReplace, mockSignOut, mockGetUser, mockCheckInMember, mockRemoveCheckIn } =
  vi.hoisted(() => ({
    mockReplace: vi.fn(),
    mockSignOut: vi.fn(),
    mockGetUser: vi.fn(),
    mockCheckInMember: vi.fn(),
    mockRemoveCheckIn: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  usePathname: () => "/dashboard",
  useRouter: () => ({ replace: mockReplace }),
}));

vi.mock("next/link", () => ({
  default: ({
    children,
    href,
    ...rest
  }: {
    children: React.ReactNode;
    href: string;
  }) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

vi.mock("@/lib/supabase/client", () => ({
  getSupabaseBrowserClient: () => ({
    auth: {
      signOut: mockSignOut,
      getUser: mockGetUser,
    },
  }),
}));

vi.mock("@/app/actions", () => ({
  checkInMember: mockCheckInMember,
  removeCheckIn: mockRemoveCheckIn,
}));

import {
  ACTIVE_USER_STORAGE_KEY,
  enqueueOutboxCheckIn,
  loadCachedRoster,
  loadOutbox,
  OUTBOX_STORAGE_KEY,
  PHOTO_CACHE_NAME,
  removeOutboxCheckIn,
  ROSTER_STORAGE_KEY,
  saveCachedRoster,
} from "@/components/rollcall/check-in/check-in-outbox";
import AppShell from "@/components/rollcall/layout/app-shell";
import { ToastProvider } from "@/components/rollcall/layout/toast-provider";

const sampleMember = {
  id: "uuid-1",
  memberId: "FNC-001",
  name: "Ada Lovelace",
  pictureUrl: "https://example.com/ada.webp",
};

describe("AppShell sign-out and cache lifecycle", () => {
  let deleteCache: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { delete: deleteCache },
    });
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-a" } },
      error: null,
    });
    mockSignOut.mockResolvedValue({ error: null });
  });

  it("blocks sign-out while offline check-ins are queued and enables it once drained", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, "user-a");
    const queued = enqueueOutboxCheckIn("evt-1", sampleMember);

    render(
      <ToastProvider>
        <AppShell>
          <div>Dashboard body</div>
        </AppShell>
      </ToastProvider>,
    );

    const signOutBtn = await screen.findByRole("button", { name: "Sign out" });
    expect(signOutBtn).toBeDisabled();
    expect(screen.getByRole("status")).toHaveTextContent(
      "1 check-in waiting to sync",
    );

    fireEvent.click(signOutBtn);
    expect(mockSignOut).not.toHaveBeenCalled();
    expect(loadOutbox()).toHaveLength(1);

    act(() => {
      removeOutboxCheckIn(queued.clientCheckInId);
    });

    await waitFor(() => {
      expect(signOutBtn).not.toBeDisabled();
    });
  });

  it("clears localStorage roster, outbox, user marker, and photo cache on clean sign-out", async () => {
    window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, "user-a");
    saveCachedRoster([sampleMember]);

    render(
      <ToastProvider>
        <AppShell>
          <div>Dashboard body</div>
        </AppShell>
      </ToastProvider>,
    );

    const signOutBtn = await screen.findByRole("button", { name: "Sign out" });
    fireEvent.click(signOutBtn);

    await waitFor(() => {
      expect(mockSignOut).toHaveBeenCalledTimes(1);
      expect(mockReplace).toHaveBeenCalledWith("/login");
    });

    expect(window.localStorage.getItem(ROSTER_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(OUTBOX_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY)).toBeNull();
    expect(deleteCache).toHaveBeenCalledWith(PHOTO_CACHE_NAME);
    expect(signOutBtn).toHaveTextContent("Sign out");
    expect(signOutBtn).not.toBeDisabled();
  });

  it("keeps device state and does not navigate when sign-out fails", async () => {
    window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, "user-a");
    saveCachedRoster([sampleMember]);
    mockSignOut.mockResolvedValue({ error: { message: "Sign-out failed" } });

    render(
      <ToastProvider>
        <AppShell>
          <div>Dashboard body</div>
        </AppShell>
      </ToastProvider>,
    );

    const signOutBtn = await screen.findByRole("button", { name: "Sign out" });
    fireEvent.click(signOutBtn);

    await waitFor(() => {
      expect(screen.getByText("Sign-out failed")).toBeInTheDocument();
    });

    expect(mockReplace).not.toHaveBeenCalled();
    expect(loadCachedRoster()).toHaveLength(1);
    expect(deleteCache).not.toHaveBeenCalled();
  });

  it("clears another user's leftover caches on mount when a different account is active", async () => {
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, "user-a");
    saveCachedRoster([sampleMember]);
    enqueueOutboxCheckIn("evt-1", sampleMember);

    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-b" } },
      error: null,
    });

    render(
      <ToastProvider>
        <AppShell>
          <div>Dashboard body</div>
        </AppShell>
      </ToastProvider>,
    );

    await waitFor(() => {
      expect(window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY)).toBe("user-b");
    });

    expect(loadCachedRoster()).toHaveLength(0);
    expect(loadOutbox()).toHaveLength(0);
    expect(deleteCache).toHaveBeenCalledWith(PHOTO_CACHE_NAME);
  });
});
