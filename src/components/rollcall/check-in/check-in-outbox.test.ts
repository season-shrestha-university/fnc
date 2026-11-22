import { beforeEach, describe, expect, it, vi } from "vitest";

import type { DirectoryMember } from "@/app/actions";
import {
  ACTIVE_USER_STORAGE_KEY,
  clearDeviceCaches,
  enqueueOutboxCheckIn,
  enqueueOutboxDelete,
  findRosterMember,
  flushOutbox,
  getPendingOutboxCount,
  getRetryDelayMs,
  loadCachedRoster,
  loadOutbox,
  mergeCheckInsWithOutbox,
  OUTBOX_STORAGE_KEY,
  PHOTO_CACHE_NAME,
  reconcileCacheOwner,
  removeOutboxCheckIn,
  ROSTER_STORAGE_KEY,
  saveCachedRoster,
  subscribeOutboxCount,
  warmMemberPhotos,
} from "./check-in-outbox";

const sampleRoster: DirectoryMember[] = [
  {
    id: "uuid-1",
    memberId: "FNC-001",
    name: "Ada Lovelace",
    email: "ada@example.com",
    phone: "555-0100",
    address: "10 Downing St",
    dob: "1815-12-10",
    pictureUrl: "https://example.com/ada.webp",
  },
  {
    id: "uuid-2",
    memberId: "FNC-002",
    name: "Grace Hopper",
    email: "",
    phone: "",
    address: "",
    dob: "",
    pictureUrl: "",
  },
];

describe("check-in-outbox", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.restoreAllMocks();
    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
  });

  it("persists only minimal non-PII fields in the local member roster", () => {
    saveCachedRoster(sampleRoster);

    const rawStored = window.localStorage.getItem(ROSTER_STORAGE_KEY) ?? "";
    expect(rawStored).not.toContain("ada@example.com");
    expect(rawStored).not.toContain("555-0100");
    expect(rawStored).not.toContain("10 Downing St");
    expect(rawStored).not.toContain("1815-12-10");

    const loaded = loadCachedRoster();
    expect(loaded).toEqual([
      {
        id: "uuid-1",
        memberId: "FNC-001",
        name: "Ada Lovelace",
        pictureUrl: "https://example.com/ada.webp",
      },
      {
        id: "uuid-2",
        memberId: "FNC-002",
        name: "Grace Hopper",
        pictureUrl: "",
      },
    ]);
    expect(findRosterMember(loaded, "  FNC-001 ")?.name).toBe("Ada Lovelace");
    expect(findRosterMember(loaded, "UNKNOWN")).toBeUndefined();
  });

  it("omits optional PII from queued outbox snapshots and notifies subscribers", () => {
    const counts: number[] = [];
    const unsubscribe = subscribeOutboxCount((count) => counts.push(count));

    const item = enqueueOutboxCheckIn(
      "evt-1",
      sampleRoster[0],
      new Date("2026-11-20T12:00:00.000Z"),
    );

    expect(item.clientCheckInId).toMatch(/^local-/);
    expect(item.memberSnapshot.syncStatus).toBe("pending");
    expect(item.memberSnapshot.email).toBeUndefined();
    expect(item.memberSnapshot.phone).toBeUndefined();
    expect(item.memberSnapshot.address).toBeUndefined();
    expect(item.memberSnapshot.dob).toBeUndefined();

    const rawOutbox = window.localStorage.getItem(OUTBOX_STORAGE_KEY) ?? "";
    expect(rawOutbox).not.toContain("ada@example.com");
    expect(rawOutbox).not.toContain("10 Downing St");

    expect(loadOutbox("evt-1")).toHaveLength(1);
    expect(loadOutbox("evt-2")).toHaveLength(0);
    expect(getPendingOutboxCount()).toBe(1);
    expect(counts).toEqual([1]);

    const merged = mergeCheckInsWithOutbox(
      [
        {
          checkInId: "ci-2",
          id: "FNC-002",
          name: "Grace Hopper",
          initials: "GH",
          date: "2026-11-20",
          createdDate: "2026-11-20",
          color: "bg-[#e3f2ef] text-[#0b5e52]",
        },
      ],
      loadOutbox("evt-1"),
      "evt-1",
    );

    expect(merged.map((m) => [m.id, m.syncStatus])).toEqual([
      ["FNC-001", "pending"],
      ["FNC-002", "synced"],
    ]);

    removeOutboxCheckIn(item.clientCheckInId);
    expect(loadOutbox("evt-1")).toHaveLength(0);
    expect(counts).toEqual([1, 0]);
    unsubscribe();
  });

  it("deduplicates pending outbox items when already synced on the server", () => {
    enqueueOutboxCheckIn("evt-1", sampleRoster[0]);

    const merged = mergeCheckInsWithOutbox(
      [
        {
          checkInId: "ci-1",
          id: "FNC-001",
          name: "Ada Lovelace",
          initials: "AL",
          date: "2026-11-20",
          createdDate: "2026-11-20",
          color: "bg-[#e3f2ef] text-[#0b5e52]",
        },
      ],
      loadOutbox("evt-1"),
      "evt-1",
    );

    expect(merged).toHaveLength(1);
    expect(merged[0].checkInId).toBe("ci-1");
    expect(merged[0].syncStatus).toBe("synced");
  });

  it("flushes outbox items in FIFO order when online, serializes concurrent flushes, and increments retryCount on failure", async () => {
    const first = enqueueOutboxCheckIn("evt-1", sampleRoster[0]);
    const second = enqueueOutboxCheckIn("evt-1", sampleRoster[1]);

    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: false,
    });
    const offlineSync = vi.fn();
    const offlineResult = await flushOutbox({
      eventId: "evt-1",
      syncFn: offlineSync,
    });
    expect(offlineSync).not.toHaveBeenCalled();
    expect(offlineResult).toEqual({
      syncedCount: 0,
      remainingCount: 2,
      hadError: false,
    });

    Object.defineProperty(window.navigator, "onLine", {
      configurable: true,
      value: true,
    });
    const failingSync = vi.fn().mockRejectedValueOnce(new Error("Network down"));
    const failResult = await flushOutbox({
      eventId: "evt-1",
      syncFn: failingSync,
    });
    expect(failResult).toEqual({
      syncedCount: 0,
      remainingCount: 2,
      hadError: true,
    });
    expect(
      loadOutbox("evt-1").find(
        (i) => i.kind !== "delete" && i.clientCheckInId === first.clientCheckInId,
      )?.retryCount,
    ).toBe(1);

    const syncedOrder: string[] = [];
    const onItemSynced = vi.fn();
    const successSync = vi.fn(async (item) => {
      syncedOrder.push(item.memberId);
      return {
        checkInId: `server-${item.memberId}`,
        id: item.memberId,
        name: item.memberSnapshot.name,
        email: "",
        phone: "",
        address: "",
        dob: "",
        pictureUrl: "",
        createdDate: item.createdDate,
      };
    });

    const [firstFlush, concurrentFlush] = await Promise.all([
      flushOutbox({
        eventId: "evt-1",
        syncFn: successSync,
        onItemSynced,
      }),
      flushOutbox({
        eventId: "evt-1",
        syncFn: successSync,
      }),
    ]);

    expect(syncedOrder).toEqual(["FNC-001", "FNC-002"]);
    expect(firstFlush).toEqual({
      syncedCount: 2,
      remainingCount: 0,
      hadError: false,
    });
    expect(concurrentFlush).toEqual({
      syncedCount: 0,
      remainingCount: 0,
      hadError: false,
    });
    expect(onItemSynced).toHaveBeenCalledTimes(2);
    expect(loadOutbox("evt-1")).toHaveLength(0);
    expect(second.clientCheckInId).toMatch(/^local-/);
  });

  it("clears roster, outbox, active-user marker, and photo cache on clearDeviceCaches", async () => {
    const deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { delete: deleteCache },
    });

    saveCachedRoster(sampleRoster);
    enqueueOutboxCheckIn("evt-1", sampleRoster[0]);
    window.localStorage.setItem(ACTIVE_USER_STORAGE_KEY, "user-a");

    await clearDeviceCaches();

    expect(window.localStorage.getItem(ROSTER_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(OUTBOX_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY)).toBeNull();
    expect(deleteCache).toHaveBeenCalledWith(PHOTO_CACHE_NAME);
  });

  it("reconciles cache ownership across accounts and sanitizes legacy pre-upgrade caches", async () => {
    const deleteCache = vi.fn().mockResolvedValue(true);
    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { delete: deleteCache },
    });

    // Legacy device state: no active user marker, full PII in roster and outbox.
    window.localStorage.setItem(
      ROSTER_STORAGE_KEY,
      JSON.stringify(sampleRoster),
    );
    window.localStorage.setItem(
      OUTBOX_STORAGE_KEY,
      JSON.stringify([
        {
          kind: "check_in",
          clientCheckInId: "local-legacy-1",
          eventId: "evt-1",
          memberUuid: "uuid-1",
          memberId: "FNC-001",
          createdDate: "2026-11-20",
          createdAt: "2026-11-20T10:00:00.000Z",
          retryCount: 0,
          memberSnapshot: {
            checkInId: "local-legacy-1",
            id: "FNC-001",
            name: "Ada Lovelace",
            initials: "AL",
            date: "2026-11-20",
            createdDate: "2026-11-20",
            color: "bg-[#e3f2ef] text-[#0b5e52]",
            email: "ada@example.com",
            phone: "555-0100",
            address: "10 Downing St",
            dob: "1815-12-10",
            pictureUrl: "https://example.com/ada.webp",
            syncStatus: "pending",
          },
        },
      ]),
    );

    const legacyResult = await reconcileCacheOwner("user-a");
    expect(legacyResult).toEqual({ cleared: false });
    expect(window.localStorage.getItem(ROSTER_STORAGE_KEY)).toBeNull();
    expect(window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY)).toBe("user-a");
    const sanitizedOutbox = loadOutbox();
    expect(sanitizedOutbox).toHaveLength(1);
    const rawOutbox = window.localStorage.getItem(OUTBOX_STORAGE_KEY) ?? "";
    expect(rawOutbox).not.toContain("ada@example.com");
    expect(rawOutbox).not.toContain("10 Downing St");

    // Same user signing back in keeps queued items intact.
    saveCachedRoster(sampleRoster);
    const sameUserResult = await reconcileCacheOwner("user-a");
    expect(sameUserResult).toEqual({ cleared: false });
    expect(loadOutbox()).toHaveLength(1);
    expect(loadCachedRoster()).toHaveLength(2);
    expect(deleteCache).not.toHaveBeenCalled();

    // Different user signing in wipes all previous caches.
    const switchedResult = await reconcileCacheOwner("user-b");
    expect(switchedResult).toEqual({ cleared: true });
    expect(window.localStorage.getItem(ACTIVE_USER_STORAGE_KEY)).toBe("user-b");
    expect(loadOutbox()).toHaveLength(0);
    expect(loadCachedRoster()).toHaveLength(0);
    expect(deleteCache).toHaveBeenCalledWith(PHOTO_CACHE_NAME);
  });

  it("computes bounded exponential retry delays", () => {
    expect(getRetryDelayMs(0)).toBe(2000);
    expect(getRetryDelayMs(1)).toBe(2000);
    expect(getRetryDelayMs(2)).toBe(4000);
    expect(getRetryDelayMs(3)).toBe(8000);
    expect(getRetryDelayMs(5)).toBe(15000);
  });

  it("warms uncached member photos in CacheStorage and skips already-cached URLs", async () => {
    const match = vi
      .fn()
      .mockResolvedValueOnce(new Response("cached"))
      .mockResolvedValueOnce(undefined);
    const put = vi.fn().mockResolvedValue(undefined);
    const open = vi.fn().mockResolvedValue({ match, put });

    Object.defineProperty(window, "caches", {
      configurable: true,
      value: { open },
    });

    const fetchSpy = vi
      .spyOn(globalThis, "fetch")
      .mockResolvedValue(new Response("webp-bytes", { status: 200 }));

    await warmMemberPhotos([
      "https://example.com/cached.webp",
      "https://example.com/new.webp",
      "https://example.com/cached.webp",
      "",
    ]);

    expect(open).toHaveBeenCalledWith(PHOTO_CACHE_NAME);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledWith("https://example.com/new.webp", {
      signal: undefined,
    });
    expect(put).toHaveBeenCalledTimes(1);
  });

  it("queues synced deletes in FIFO order, filters them from merged check-ins, and drains them before re-scans", async () => {
    enqueueOutboxDelete("evt-1", "ci-1");
    enqueueOutboxCheckIn("evt-1", sampleRoster[0]);

    const merged = mergeCheckInsWithOutbox(
      [
        {
          checkInId: "ci-1",
          id: "FNC-001",
          name: "Ada Lovelace",
          initials: "AL",
          date: "2026-11-20",
          createdDate: "2026-11-20",
          color: "bg-[#e3f2ef] text-[#0b5e52]",
        },
      ],
      loadOutbox("evt-1"),
      "evt-1",
    );

    // ci-1 is hidden by pending delete, and the subsequent pending re-scan is visible.
    expect(merged).toHaveLength(1);
    expect(merged[0].syncStatus).toBe("pending");

    const ops: string[] = [];
    const result = await flushOutbox({
      eventId: "evt-1",
      deleteFn: async (item) => {
        ops.push(`delete:${item.checkInId}`);
      },
      syncFn: async (item) => {
        ops.push(`checkin:${item.memberId}`);
        return {
          checkInId: "ci-2",
          id: item.memberId,
          name: item.memberSnapshot.name,
          email: "",
          phone: "",
          address: "",
          dob: "",
          pictureUrl: "",
          createdDate: item.createdDate,
        };
      },
    });

    expect(ops).toEqual(["delete:ci-1", "checkin:FNC-001"]);
    expect(result).toEqual({
      syncedCount: 2,
      remainingCount: 0,
      hadError: false,
    });
  });
});
