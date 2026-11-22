import { utils, write } from "xlsx";

import {
  defaultTrackedFields,
  requiredTrackedFields,
  trackedFieldOptions,
} from "@/components/rollcall/shared/member-utils";
import { toDateOnly } from "@/lib/date";
import { getSupabaseServerClient } from "@/lib/supabase/server";

type ExportMember = {
  id: string;
  name: string;
  date: string;
  email: string;
  phone: string;
  address: string;
  dob: string;
  pictureUrl: string;
};

const fieldGetters: Record<string, (member: ExportMember) => string> = {
  Name: (member) => member.name,
  "Member ID": (member) => member.id,
  Email: (member) => member.email,
  Phone: (member) => member.phone,
  Address: (member) => member.address,
  "Date of birth": (member) => member.dob,
  Photo: (member) => member.pictureUrl,
};

function resolveExportColumns(trackedFields?: string[]): string[] {
  const requested =
    Array.isArray(trackedFields) && trackedFields.length
      ? trackedFields
      : defaultTrackedFields;
  const activeSet = new Set<string>([
    ...requiredTrackedFields,
    ...requested.filter((field) => field in fieldGetters),
  ]);
  const ordered = trackedFieldOptions.filter((field) => activeSet.has(field));
  return [...ordered, "Date"];
}

export async function GET(
  _request: Request,
  context: { params: Promise<{ eventId: string }> },
) {
  const supabase = await getSupabaseServerClient();
  const {
    data: { user },
    error: authError,
  } = await supabase.auth.getUser();

  if ((authError && authError.name !== "AuthSessionMissingError") || !user) {
    return Response.json({ error: "Unauthorized" }, { status: 401 });
  }

  const { eventId } = await context.params;
  if (!eventId?.trim()) {
    return Response.json({ error: "Invalid event ID" }, { status: 400 });
  }

  const { data: event, error: eventError } = await supabase
    .from("events")
    .select("id, name, tracked_fields")
    .eq("id", eventId)
    .maybeSingle();

  if (eventError) {
    return Response.json({ error: "Unable to load event" }, { status: 500 });
  }
  if (!event) {
    return Response.json({ error: "Event not found" }, { status: 404 });
  }

  const { data: checkIns, error: checkInsError } = await supabase
    .from("check_ins")
    .select("member_id, created_at")
    .eq("event_id", event.id)
    .order("created_at", { ascending: false });

  if (checkInsError) {
    return Response.json(
      { error: "Unable to load attendance" },
      { status: 500 },
    );
  }

  const memberIds = Array.from(
    new Set((checkIns ?? []).map((checkIn) => checkIn.member_id)),
  );

  type MemberRow = {
    id: string;
    member_id: string;
    name: string;
    email: string | null;
    phone: string | null;
    address: string | null;
    dob: string | null;
    picture_url: string | null;
  };

  let membersById = new Map<string, MemberRow>();
  if (memberIds.length > 0) {
    const { data: members, error: membersError } = await supabase
      .from("members")
      .select("id, member_id, name, email, phone, address, dob, picture_url")
      .in("id", memberIds);

    if (membersError) {
      return Response.json(
        { error: "Unable to load members" },
        { status: 500 },
      );
    }

    membersById = new Map((members ?? []).map((member) => [member.id, member]));
  }

  const exportMembers: ExportMember[] = (checkIns ?? []).flatMap((checkIn) => {
    const member = membersById.get(checkIn.member_id);
    if (!member) return [];
    return {
      id: member.member_id,
      name: member.name,
      email: member.email ?? "",
      phone: member.phone ?? "",
      address: member.address ?? "",
      dob: member.dob ?? "",
      pictureUrl: member.picture_url ?? "",
      date: toDateOnly(checkIn.created_at),
    };
  });

  const trackedFields = Array.isArray(event.tracked_fields)
    ? event.tracked_fields.filter(
        (field): field is string => typeof field === "string",
      )
    : undefined;

  const columns = resolveExportColumns(trackedFields);
  const rows = exportMembers.map((member) => {
    const row: Record<string, string> = {};
    for (const column of columns) {
      row[column] =
        column === "Date" ? member.date : fieldGetters[column](member);
    }
    return row;
  });

  const worksheet = utils.json_to_sheet(rows, { header: columns });
  const workbook = utils.book_new();
  utils.book_append_sheet(workbook, worksheet, "Attendance");
  const file = write(workbook, { bookType: "xlsx", type: "buffer" });
  const slug =
    event.name
      .replace(/[^a-z0-9]+/gi, "-")
      .replace(/^-+|-+$/g, "")
      .toLowerCase() || "event";
  const filename = `${slug}-attendance.xlsx`;

  return new Response(file, {
    headers: {
      "Cache-Control": "no-store",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Content-Type":
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    },
  });
}
