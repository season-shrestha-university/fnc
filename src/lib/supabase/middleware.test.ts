import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { mockGetUser, mockCreateServerClient } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockCreateServerClient: vi.fn(),
}));

vi.mock("@supabase/ssr", () => ({
  createServerClient: mockCreateServerClient,
}));

import { updateSupabaseSession } from "./middleware";

describe("updateSupabaseSession", () => {
  const originalUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const originalKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY;

  beforeEach(() => {
    vi.clearAllMocks();
    process.env.NEXT_PUBLIC_SUPABASE_URL = "https://example.supabase.co";
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = "sb_publishable_test";
    mockCreateServerClient.mockImplementation((_url, _key, options) => ({
      auth: {
        getUser: async () => {
          return mockGetUser(options);
        },
      },
    }));
  });

  afterEach(() => {
    process.env.NEXT_PUBLIC_SUPABASE_URL = originalUrl;
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY = originalKey;
  });

  it("redirects unauthenticated visitors on protected pages to /login and preserves mutated cookies", async () => {
    mockGetUser.mockImplementation(async (options) => {
      options.cookies.setAll([
        { name: "sb-access-token", value: "", options: { path: "/" } },
      ]);
      return { data: { user: null }, error: null };
    });

    const request = new NextRequest("http://localhost:3000/events/evt-1/check-in");
    const response = await updateSupabaseSession(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/login");
    expect(response.cookies.get("sb-access-token")?.value).toBe("");
  });

  it("allows unauthenticated visitors to view /login without redirecting", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    const request = new NextRequest("http://localhost:3000/login");
    const response = await updateSupabaseSession(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("does not redirect unauthenticated API requests so route handlers can return 401", async () => {
    mockGetUser.mockResolvedValue({ data: { user: null }, error: null });

    const request = new NextRequest("http://localhost:3000/api/export/evt-1");
    const response = await updateSupabaseSession(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });

  it("redirects authenticated users away from /login to /", async () => {
    mockGetUser.mockImplementation(async (options) => {
      options.cookies.setAll([
        { name: "sb-refresh", value: "fresh-token", options: { path: "/" } },
      ]);
      return { data: { user: { id: "user-1" } }, error: null };
    });

    const request = new NextRequest("http://localhost:3000/login");
    const response = await updateSupabaseSession(request);

    expect(response.status).toBe(307);
    expect(response.headers.get("location")).toBe("http://localhost:3000/");
    expect(response.cookies.get("sb-refresh")?.value).toBe("fresh-token");
  });

  it("allows authenticated users to access protected pages", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: { id: "user-1" } },
      error: null,
    });

    const request = new NextRequest("http://localhost:3000/members");
    const response = await updateSupabaseSession(request);

    expect(response.status).toBe(200);
    expect(response.headers.get("location")).toBeNull();
  });
});
