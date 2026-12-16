import { cookies } from "next/headers";
import { GROUP_COOKIE } from "@/lib/state";
import { getStore } from "@/lib/store";

export async function GET() {
  const store = getStore();
  const cookieStore = await cookies();
  const group = await store.resolveGroup(
    cookieStore.get(GROUP_COOKIE)?.value ?? null,
    null
  );
  if (!group) {
    return new Response("Group not found", { status: 404 });
  }

  const info = await store.getCalendarInfo(group.id);
  if (!info) {
    return new Response("Poll not found", { status: 404 });
  }

  const [y, m, d] = info.pollDate.split("-");
  const [hh, mm] = info.targetTime.split(":");
  const startLocal = `${y}${m}${d}T${hh}${mm}00`;
  const endHour = String((Number(hh) + 1) % 24).padStart(2, "0");
  const endLocal = `${y}${m}${d}T${endHour}${mm}00`;

  const names = info.inNames.join(", ") || "Family Crew";
  const ics = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//Family Badminton Hub//EN",
    "BEGIN:VEVENT",
    `UID:${info.pollId}@familybadminton.local`,
    `DTSTAMP:${startLocal}`,
    `DTSTART:${startLocal}`,
    `DTEND:${endLocal}`,
    `SUMMARY:🏸 ${info.groupName} Badminton (${info.venue} · Court ${info.courtNumber})`,
    `LOCATION:${info.venue} - Court ${info.courtNumber}`,
    `DESCRIPTION:Confirmed (${info.inNames.length}): ${names}. ${info.reminderNote}`,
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
      "Content-Disposition": `attachment; filename="badminton-${info.pollDate}.ics"`,
    },
  });
}
