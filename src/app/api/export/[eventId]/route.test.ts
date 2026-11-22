import { beforeEach, describe, expect, it, vi } from "vitest";
import { read, utils } from "xlsx";

const { mockGetUser, mockFrom } = vi.hoisted(() => ({
  mockGetUser: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock("@/lib/supabase/server", () => ({
  getSupabaseServerClient: vi.fn(async () => ({
    auth: { getUser: mockGetUser },
    from: mockFrom,
  })),
}));

import { GET } from "./route";

describe("GET /api/export/[eventId]", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockGetUser.mockResolvedValue({
      data: { user: { id: "staff-1" } },
      error: null,
    });
  });

  it("returns 401 when the caller is unauthenticated", async () => {
    mockGetUser.mockResolvedValue({
      data: { user: null },
      error: null,
    });

    const response = await GET(
      new Request("http://localhost/api/export/event-1"),
      { params: Promise.resolve({ eventId: "event-1" }) },
    );

    expect(response.status).toBe(401);
    expect(mockFrom).not.toHaveBeenCalled();
  });

  it("returns 404 when the event does not exist", async () => {
    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({ data: null, error: null }),
            }),
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await GET(
      new Request("http://localhost/api/export/missing"),
      { params: Promise.resolve({ eventId: "missing" }) },
    );

    expect(response.status).toBe(404);
  });

  it("exports server-sourced contact columns matching tracked_fields plus Date with no-store", async () => {
    const mockIn = vi.fn().mockResolvedValue({
      data: [
        {
          id: "uuid-1",
          member_id: "FNC-001",
          name: "Ada Lovelace",
          email: "ada@example.com",
          phone: "555-0100",
          address: "10 Downing St",
          dob: "1815-12-10",
          picture_url: "https://example.com/ada.jpg",
        },
      ],
      error: null,
    });

    mockFrom.mockImplementation((table: string) => {
      if (table === "events") {
        return {
          select: () => ({
            eq: () => ({
              maybeSingle: async () => ({
                data: {
                  id: "event-1",
                  name: "Town Hall",
                  tracked_fields: ["Name", "Member ID", "Email", "Address"],
                },
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "check_ins") {
        return {
          select: () => ({
            eq: () => ({
              order: async () => ({
                data: [
                  {
                    member_id: "uuid-1",
                    created_at: "2026-11-20T12:00:00Z",
                  },
                ],
                error: null,
              }),
            }),
          }),
        };
      }
      if (table === "members") {
        return {
          select: () => ({
            in: mockIn,
          }),
        };
      }
      throw new Error(`Unexpected table ${table}`);
    });

    const response = await GET(
      new Request("http://localhost/api/export/event-1"),
      { params: Promise.resolve({ eventId: "event-1" }) },
    );

    expect(response.status).toBe(200);
    expect(response.headers.get("Cache-Control")).toBe("no-store");
    expect(response.headers.get("Content-Disposition")).toContain(
      "town-hall-attendance.xlsx",
    );
    expect(mockIn).toHaveBeenCalledWith("id", ["uuid-1"]);

    const buffer = await response.arrayBuffer();
    const workbook = read(buffer, { type: "array" });
    const sheet = workbook.Sheets.Attendance;
    const rows = utils.sheet_to_json<Record<string, string>>(sheet);

    expect(rows).toEqual([
      {
        Name: "Ada Lovelace",
        "Member ID": "FNC-001",
        Email: "ada@example.com",
        Address: "10 Downing St",
        Date: "2026-11-20",
      },
    ]);
  });
});
