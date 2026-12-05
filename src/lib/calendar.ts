import type { LetterRecord } from "./types";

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

function formatUtcDateYmd(date: Date): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, "0");
  const d = String(date.getUTCDate()).padStart(2, "0");
  return `${y}${m}${d}`;
}

function addDaysUtc(date: Date, days: number): Date {
  const next = new Date(date.getTime());
  next.setUTCDate(next.getUTCDate() + days);
  return next;
}

function buildEventTitle(record: LetterRecord): string {
  if (record.letterType === "appointment") {
    return `Appointment: ${record.payee}`;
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

function buildEventDetails(record: LetterRecord): string {
  const lines: string[] = [
    `Payee: ${record.payee}`,
    `Type: ${record.letterType.replace("_", " ")}`,
  ];

  if (record.amountSgd !== null) {
    lines.push(`Verified Amount: ${formatSgd(record.amountSgd)} SGD`);
  }
  if (record.dueDate) {
    lines.push(`Due Date: ${record.dueDate}`);
  }
  if (record.accountRefLast4) {
    lines.push(`Account Ref: ****${record.accountRefLast4}`);
  }
  if (record.verification.checks.officialContactOrUrl) {
    lines.push(
      `Official Payee Link/Contact: ${record.verification.checks.officialContactOrUrl}`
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
 */
export function buildGoogleCalendarUrl(record: LetterRecord): string {
  const startDate =
    parseIsoDate(record.dueDate) ?? addDaysUtc(new Date(), 1);
  const endDate = addDaysUtc(startDate, 1);

  const params = new URLSearchParams({
    action: "TEMPLATE",
    text: buildEventTitle(record),
    dates: `${formatUtcDateYmd(startDate)}/${formatUtcDateYmd(endDate)}`,
    details: buildEventDetails(record),
    location:
      record.verification.checks.officialContactOrUrl || "Singapore",
  });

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
 * Generates an RFC 5545 .ics calendar payload for all non-suspicious letters with a due date.
 */
export function generateIcsContent(
  records: LetterRecord[],
  householdId: string
): string {
  const nowStamp = formatUtcTimestamp(new Date());
  const safeHousehold = householdId.replace(/[^a-zA-Z0-9_-]/g, "") || "demo";

  const validRecords = records.filter(
    (r) =>
      r.letterType !== "suspicious" &&
      r.verification.checks.officialPayeeVerified !== false &&
      parseIsoDate(r.dueDate) !== null
  );

  const events = validRecords.map((record) => {
    const startDate = parseIsoDate(record.dueDate)!;
    const endDate = addDaysUtc(startDate, 1);
    const title = escapeIcsText(buildEventTitle(record));
    const description = escapeIcsText(buildEventDetails(record));
    const location = escapeIcsText(
      record.verification.checks.officialContactOrUrl || "Singapore"
    );
    const uid = `${record.id}@letterlah.sg`;

    return [
      "BEGIN:VEVENT",
      `UID:${uid}`,
      `DTSTAMP:${nowStamp}`,
      `DTSTART;VALUE=DATE:${formatUtcDateYmd(startDate)}`,
      `DTEND;VALUE=DATE:${formatUtcDateYmd(endDate)}`,
      `SUMMARY:${title}`,
      `DESCRIPTION:${description}`,
      `LOCATION:${location}`,
      "BEGIN:VALARM",
      "ACTION:DISPLAY",
      "TRIGGER:-P2D",
      `DESCRIPTION:Reminder: ${title}`,
      "END:VALARM",
      "END:VEVENT",
    ].join("\r\n");
  });

  return [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//LetterLah//Singapore Senior Mail Companion//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(`LetterLah Deadlines (${safeHousehold})`)}`,
    ...events,
    "END:VCALENDAR",
    "",
  ].join("\r\n");
}

/**
 * Generates and triggers a browser download of a valid .ics calendar file
 * for all upcoming deadlines in the household.
 */
export function downloadIcsFile(
  records: LetterRecord[],
  householdId: string
): void {
  if (typeof window === "undefined" || typeof document === "undefined") return;

  const icsContent = generateIcsContent(records, householdId);
  const safeHousehold = householdId.replace(/[^a-zA-Z0-9_-]/g, "") || "demo";
  const blob = new Blob([icsContent], {
    type: "text/calendar;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);

  const link = document.createElement("a");
  link.href = url;
  link.download = `letterlah-${safeHousehold}-deadlines.ics`;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);

  window.setTimeout(() => {
    URL.revokeObjectURL(url);
  }, 1000);
}
