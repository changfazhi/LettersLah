import type { HealthStatus, LetterRecord } from "./types";

function formatSgd(amount: number | null): string {
  if (amount === null || Number.isNaN(amount)) return "No amount";
  const abs = Math.abs(amount).toFixed(2);
  return amount < 0 ? `-S$${abs}` : `S$${abs}`;
}

function parseIsoDate(dateStr: string | null): Date | null {
  if (!dateStr) return null;
  const match = /^(\d{4})-(\d{2})-(\d{2})/.exec(dateStr.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;
  return new Date(Date.UTC(year, month - 1, day));
}

function parseEventTime(
  timeStr: string | null | undefined
): { hours: number; minutes: number } | null {
  if (!timeStr) return null;
  const trimmed = timeStr.trim();
  const match12 = /^(\d{1,2}):(\d{2})\s*(am|pm)$/i.exec(trimmed);
  if (match12) {
    let hours = Number(match12[1]);
    const minutes = Number(match12[2]);
    const meridiem = match12[3].toLowerCase();
    if (hours < 1 || hours > 12 || minutes > 59) return null;
    if (meridiem === "pm" && hours !== 12) hours += 12;
    if (meridiem === "am" && hours === 12) hours = 0;
    return { hours, minutes };
  }
  const match24 = /^(\d{1,2}):(\d{2})$/.exec(trimmed);
  if (match24) {
    const hours = Number(match24[1]);
    const minutes = Number(match24[2]);
    if (hours > 23 || minutes > 59) return null;
    return { hours, minutes };
  }
  return null;
}

function formatUtcDateYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function formatLocalDateTime(
  date: Date,
  hours: number,
  minutes: number
): string {
  const ymd = formatUtcDateYmd(date);
  const hh = String(hours).padStart(2, "0");
  const mm = String(minutes).padStart(2, "0");
  return `${ymd}T${hh}${mm}00`;
}

function addDaysUtc(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function getTomorrowUtc(): Date {
  const now = new Date();
  return new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)
  );
}

function formatHealthStatusLabel(status: HealthStatus): string {
  switch (status) {
    case "normal":
      return "Normal";
    case "follow_up_needed":
      return "Follow-up Needed";
    case "urgent":
      return "Urgent — See Doctor";
  }
}

function getRecordMeta(record: LetterRecord) {
  return {
    eventTime: record.eventTime ?? record.verification.eventTime ?? null,
    location: record.location ?? record.verification.location ?? null,
    preparationInstructions:
      record.preparationInstructions ??
      record.verification.preparationInstructions ??
      null,
    healthStatus:
      record.healthStatus ?? record.verification.healthStatus ?? null,
    actionRequired:
      record.actionRequired ?? record.verification.actionRequired ?? null,
  };
}

/**
 * Returns all non-suspicious letters eligible for calendar reminder export.
 * Letters without an explicit due date are still included as a next-day review reminder.
 */
export function getExportableCalendarRecords(
  records: LetterRecord[]
): LetterRecord[] {
  return records.filter((r) => r.letterType !== "suspicious");
}

function buildEventTitle(record: LetterRecord): string {
  const meta = getRecordMeta(record);
  if (record.letterType === "appointment") {
    return `Appointment: ${record.payee}`;
  }
  if (record.letterType === "health_result") {
    if (
      meta.healthStatus === "urgent" ||
      meta.healthStatus === "follow_up_needed" ||
      meta.actionRequired
    ) {
      return `Health Follow-up: ${record.payee}`;
    }
    return `Health Report: ${record.payee}`;
  }
  if (record.letterType === "rebate") {
    const amt =
      record.amountSgd !== null ? ` (${formatSgd(record.amountSgd)})` : "";
    return `Rebate Credit: ${record.payee}${amt}`;
  }
  if (record.letterType === "government_notice") {
    return `Notice: ${record.payee}`;
  }
  if (record.amountSgd !== null) {
    return `Pay ${record.payee} (${formatSgd(record.amountSgd)})`;
  }
  return `Pay ${record.payee}`;
}

function buildEventLocation(record: LetterRecord): string {
  const meta = getRecordMeta(record);
  return (
    meta.location ||
    record.verification.checks.officialContactOrUrl ||
    "Singapore"
  );
}

function buildEventDetails(
  record: LetterRecord,
  isDefaultReviewDate: boolean
): string {
  const meta = getRecordMeta(record);
  const lines: string[] = [
    `Sender / Facility: ${record.payee}`,
    `Category: ${record.letterType.replace("_", " ")}`,
  ];

  if (record.amountSgd !== null) {
    lines.push(`Verified Amount: ${formatSgd(record.amountSgd)} SGD`);
  }
  if (record.dueDate) {
    const dateLabel =
      record.letterType === "appointment"
        ? "Appointment / Surgery Date"
        : record.letterType === "health_result"
          ? "Follow-up Target Date"
          : "Due Date";
    lines.push(`${dateLabel}: ${record.dueDate}`);
  } else if (isDefaultReviewDate) {
    lines.push("Reminder Type: Next-day review reminder (no date printed)");
  }
  if (meta.eventTime) {
    lines.push(`Time: ${meta.eventTime}`);
  }
  if (meta.location) {
    lines.push(`Location: ${meta.location}`);
  }
  if (meta.healthStatus) {
    lines.push(`Health Status: ${formatHealthStatusLabel(meta.healthStatus)}`);
  }
  if (meta.preparationInstructions) {
    lines.push(`Preparation Checklist: ${meta.preparationInstructions}`);
  }
  if (meta.actionRequired) {
    lines.push(`Action Required: ${meta.actionRequired}`);
  }
  if (record.accountRefLast4) {
    lines.push(`Account / Invoice Ref: ****${record.accountRefLast4}`);
  }
  if (record.verification.checks.officialContactOrUrl) {
    lines.push(
      `Official Contact / URL: ${record.verification.checks.officialContactOrUrl}`
    );
  }

  const verificationLabel =
    record.status === "self_corrected"
      ? "Self-Corrected by Gemini 4 Hydrogen"
      : record.status === "verified"
        ? "Verified (2/2 Match)"
        : "Needs Review";
  lines.push(`Verification: ${verificationLabel}`);
  lines.push("");
  lines.push(`Summary: ${record.summaryInUserLanguage}`);
  lines.push("");
  lines.push("Logged by LetterLah — Singapore Senior Mail Companion");

  return lines.join("\n");
}

/**
 * Builds a Google Calendar event creation URL for a verified LetterRecord.
 * Timed events (with Singapore timezone) are generated when eventTime is present.
 */
export function buildGoogleCalendarUrl(record: LetterRecord): string {
  const meta = getRecordMeta(record);
  const parsedDue = parseIsoDate(record.dueDate);
  const startDate = parsedDue ?? getTomorrowUtc();
  const parsedTime =
    record.letterType === "appointment" ? parseEventTime(meta.eventTime) : null;

  let datesParam: string;
  if (parsedTime) {
    const startDt = formatLocalDateTime(
      startDate,
      parsedTime.hours,
      parsedTime.minutes
    );
    const endHour = (parsedTime.hours + 1) % 24;
    const endDate = parsedTime.hours === 23 ? addDaysUtc(startDate, 1) : startDate;
    const endDt = formatLocalDateTime(endDate, endHour, parsedTime.minutes);
    datesParam = `${startDt}/${endDt}`;
  } else {
    const endDate = addDaysUtc(startDate, 1);
    datesParam = `${formatUtcDateYmd(startDate)}/${formatUtcDateYmd(endDate)}`;
  }

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: buildEventTitle(record),
    dates: datesParam,
    details: buildEventDetails(record, parsedDue === null),
    location: buildEventLocation(record),
  });

  if (parsedTime) {
    params.set("ctz", "Asia/Singapore");
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n|\r|\n/g, "\\n")
    .replace(/,/g, "\\,")
    .replace(/;/g, "\\;");
}

function formatUtcTimestamp(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  const hh = String(date.getUTCHours()).padStart(2, "0");
  const mm = String(date.getUTCMinutes()).padStart(2, "0");
  const ss = String(date.getUTCSeconds()).padStart(2, "0");
  return `${y}${m}${d}T${hh}${mm}${ss}Z`;
}

/**
 * Generates an RFC 5545 .ics calendar payload for all non-suspicious letters.
 * - Appointments/surgeries with eventTime include exact Singapore time, location,
 *   preparation instructions, and BOTH 2-day and 1-day advance reminders.
 * - Health results include findings and follow-up actions.
 * - Letters without a printed due date default to a next-day review reminder.
 */
export function generateIcsContent(
  records: LetterRecord[],
  householdId: string
): string {
  const nowStamp = formatUtcTimestamp(new Date());
  const safeHousehold = householdId.replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  const validRecords = getExportableCalendarRecords(records);

  const events = validRecords.map((record) => {
    const meta = getRecordMeta(record);
    const parsedDue = parseIsoDate(record.dueDate);
    const startDate = parsedDue ?? getTomorrowUtc();
    const parsedTime =
      record.letterType === "appointment"
        ? parseEventTime(meta.eventTime)
        : null;

    const title = escapeIcsText(buildEventTitle(record));
    const description = escapeIcsText(
      buildEventDetails(record, parsedDue === null)
    );
    const location = escapeIcsText(buildEventLocation(record));
    const uid = `${record.id}@letterlah.sg`;

    const dateLines = parsedTime
      ? [
          `DTSTART;TZID=Asia/Singapore:${formatLocalDateTime(
            startDate,
            parsedTime.hours,
            parsedTime.minutes
          )}`,
          `DTEND;TZID=Asia/Singapore:${formatLocalDateTime(
            parsedTime.hours === 23 ? addDaysUtc(startDate, 1) : startDate,
            (parsedTime.hours + 1) % 24,
            parsedTime.minutes
          )}`,
        ]
      : [
          `DTSTART;VALUE=DATE:${formatUtcDateYmd(startDate)}`,
          `DTEND;VALUE=DATE:${formatUtcDateYmd(addDaysUtc(startDate, 1))}`,
        ];

    const alarms: string[] = [
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-P2D",
      `DESCRIPTION:2-day reminder: ${title}`,
      "END:VALARM",
    ];

    if (record.letterType === "appointment") {
      const prepHint = meta.preparationInstructions
        ? ` — Prep: ${escapeIcsText(meta.preparationInstructions)}`
        : "";
      alarms.push(
        "BEGIN:VALARM",
        "ACTION:DISPLAY",
        "TRIGGER:-P1D",
        `DESCRIPTION:Tomorrow: ${title}${prepHint}`,
        "END:VALARM"
      );
    }

    return [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${nowStamp}`,
      ...dateLines,
      `SUMMARY:${title}`,
      `DESCRIPTION:${description}`,
      `LOCATION:${location}`,
      ...alarms,
      "END:VEVENT",
    ].join("\r\n");
  });

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LetterLah//Singapore Senior Mail Companion//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`LetterLah Reminders (${safeHousehold})`)}`,
    "X-WR-TIMEZONE:Asia/Singapore",
    ...events,
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/**
 * Generates and triggers a browser download of a valid .ics calendar file
 * for all non-suspicious letters in the household.
 * Returns the number of events exported.
 */
export function downloadIcsFile(
  records: LetterRecord[],
  householdId: string
): number {
  if (typeof window === "undefined" || typeof document === "undefined") {
    return 0;
  }

  const exportable = getExportableCalendarRecords(records);
  if (exportable.length === 0) return 0;

  const icsContent = generateIcsContent(exportable, householdId);
  const blob = new Blob([icsContent], {
    type: "text/calendar;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = "letterlah-reminders.ics";
  link.style.display = "none";
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);

  return exportable.length;
}
