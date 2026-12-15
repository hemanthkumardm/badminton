import { cookies } from "next/headers";
import { ensureTodayPoll, getDb, queryAll } from "@/lib/db";
import { GROUP_COOKIE, resolveGroup } from "@/lib/state";

export async function GET() {
  const db = await getDb();
  const cookieStore = await cookies();
  const group = await resolveGroup(cookieStore.get(GROUP_COOKIE)?.value ?? null, null);
  if (!group) {
    return new Response("Group not found", { status: 404 });
  }

  const poll = await ensureTodayPoll(db, group);
  const [y, m, d] = poll.poll_date.split("-");
  const [hh, mm] = poll.target_time.split(":");
  const startLocal = `${y}${m}${d}T${hh}${mm}00`;
  const endHour = String((Number(hh) + 1) % 24).padStart(2, "0");
  const endLocal = `${y}${m}${d}T${endHour}${mm}00`;

  const inRows = await queryAll(
    db,
    `SELECT p.name FROM poll_votes pv
     JOIN players p ON p.id = pv.player_id
     WHERE pv.poll_id = ? AND pv.status = 'in'`,
    [poll.id]
  );

  const names = inRows.map((r) => String(r.name)).join(", ") || "Family Crew";
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Family Badminton Hub//EN",
    "BEGIN:VEVENT",
    `UID:${poll.id}@familybadminton.local`,
    `DTSTAMP:${startLocal}`,
    `DTSTART:${startLocal}`,
    `DTEND:${endLocal}`,
    `SUMMARY:🏸 ${group.name} Badminton`,
    `DESCRIPTION:Confirmed (${inRows.length}): ${names}. ${poll.reminder_note}`,
    "BEGIN:VALARM",
    "TRIGGER:-PT45M",
    "ACTION:DISPLAY",
    "DESCRIPTION:Badminton match starts in 45 minutes!",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ].join("\r\n");

  return new Response(ics, {
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="badminton-${poll.poll_date}.ics"`,
    },
  });
}
