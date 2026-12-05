import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import {
  HouseholdSummarySchema,
  LetterRecordSchema,
  type HouseholdSummary,
  type LetterRecord,
} from "./types";

const DEFAULT_HOUSEHOLD_ID = "demo";
const memoryStore = new Map<string, LetterRecord[]>();
const writeLocks = new Map<string, Promise<void>>();
let diskWritable = true;

function getDataDir(): string {
  return process.env.DATA_DIR || path.join(process.cwd(), "data");
}

export function normalizeHouseholdId(raw?: string | null): string {
  const cleaned = (raw ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, "")
    .slice(0, 48);
  return cleaned || DEFAULT_HOUSEHOLD_ID;
}

function getHouseholdFilePath(householdId: string): string {
  return path.join(getDataDir(), `${householdId}.json`);
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

function isUtilityPayee(payee: string): boolean {
  const lower = payee.toLowerCase();
  return (
    lower.includes("sp group") ||
    lower.includes("sp services") ||
    lower.includes("singapore power") ||
    lower.includes("u-save") ||
    lower.includes("usave") ||
    lower.includes("utilit")
  );
}

function isRebateRecord(record: LetterRecord): boolean {
  return (
    record.letterType === "rebate" ||
    (record.letterType !== "suspicious" &&
      record.amountSgd !== null &&
      record.amountSgd < 0)
  );
}

function isBillRecord(record: LetterRecord): boolean {
  return (
    record.letterType === "bill" ||
    (record.letterType !== "suspicious" &&
      record.letterType !== "rebate" &&
      record.letterType !== "appointment" &&
      record.letterType !== "health_result" &&
      record.amountSgd !== null &&
      record.amountSgd > 0)
  );
}

function recordsMatchForRebate(bill: LetterRecord, rebate: LetterRecord): boolean {
  if (
    bill.accountRefLast4 &&
    rebate.accountRefLast4 &&
    bill.accountRefLast4.trim().toLowerCase() ===
      rebate.accountRefLast4.trim().toLowerCase()
  ) {
    return true;
  }

  const rebateText = `${rebate.payee} ${rebate.summaryInUserLanguage} ${rebate.verification.discrepancyNote ?? ""}`;
  if (isUtilityPayee(bill.payee) && isUtilityPayee(rebateText)) {
    return true;
  }

  return false;
}

function linkRebatesAcrossLetters(letters: LetterRecord[]): LetterRecord[] {
  const cloned = letters.map((l) => ({ ...l }));

  for (const record of cloned) {
    if (!isRebateRecord(record)) continue;
    if (record.linkedLetterId && cloned.some((b) => b.id === record.linkedLetterId)) {
      continue;
    }

    // Prefer most recent matching unpaid bill
    const matchingBill = [...cloned]
      .reverse()
      .find(
        (candidate) =>
          candidate.id !== record.id &&
          isBillRecord(candidate) &&
          !candidate.paid &&
          recordsMatchForRebate(candidate, record),
      );

    if (matchingBill) {
      record.linkedLetterId = matchingBill.id;
    }
  }

  return cloned;
}

function pickNextDueLetter(letters: LetterRecord[]): LetterRecord | null {
  const withDates = letters.filter(
    (l) =>
      !l.paid &&
      l.letterType !== "suspicious" &&
      l.dueDate !== null &&
      /^\d{4}-\d{2}-\d{2}$/.test(l.dueDate),
  );

  if (withDates.length === 0) return null;

  const todayIso = new Date().toISOString().slice(0, 10);
  const sorted = [...withDates].sort((a, b) =>
    (a.dueDate ?? "").localeCompare(b.dueDate ?? ""),
  );

  const upcoming = sorted.find((l) => (l.dueDate ?? "") >= todayIso);
  return upcoming ?? sorted[0] ?? null;
}

function buildHouseholdSummary(
  householdId: string,
  rawLetters: LetterRecord[],
): HouseholdSummary {
  const letters = linkRebatesAcrossLetters(rawLetters);

  let totalBills = 0;
  let totalRebates = 0;

  for (const letter of letters) {
    if (
      letter.paid ||
      letter.letterType === "suspicious" ||
      letter.letterType === "appointment" ||
      letter.letterType === "health_result" ||
      letter.amountSgd === null
    ) {
      continue;
    }
    if (isRebateRecord(letter)) {
      totalRebates += Math.abs(letter.amountSgd);
    } else if (letter.amountSgd > 0) {
      totalBills += letter.amountSgd;
    }
  }

  const totalBillsSgd = round2(totalBills);
  const totalRebatesSgd = round2(totalRebates);
  const netPayableSgd = round2(Math.max(0, totalBillsSgd - totalRebatesSgd));

  return HouseholdSummarySchema.parse({
    householdId,
    letters,
    totalBillsSgd,
    totalRebatesSgd,
    netPayableSgd,
    nextDueLetter: pickNextDueLetter(letters),
    updatedAt: new Date().toISOString(),
  });
}

async function readLetters(householdId: string): Promise<LetterRecord[]> {
  if (diskWritable) {
    try {
      const filePath = getHouseholdFilePath(householdId);
      const raw = await readFile(filePath, "utf8");
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        const valid: LetterRecord[] = [];
        for (const item of parsed) {
          const result = LetterRecordSchema.safeParse(item);
          if (result.success) {
            valid.push(result.data);
          }
        }
        memoryStore.set(householdId, valid);
        return valid;
      }
    } catch (err) {
      const code = (err as NodeJS.ErrnoException)?.code;
      if (code !== "ENOENT") {
        // Fall back gracefully to in-memory copy if file read/parse fails
      }
    }
  }

  return memoryStore.get(householdId) ?? [];
}

async function writeLetters(
  householdId: string,
  letters: LetterRecord[],
): Promise<void> {
  memoryStore.set(householdId, letters);

  if (!diskWritable) return;

  try {
    const dir = getDataDir();
    await mkdir(dir, { recursive: true });
    const filePath = getHouseholdFilePath(householdId);
    await writeFile(filePath, JSON.stringify(letters, null, 2), "utf8");
  } catch (err) {
    console.warn(
      "[store] Data directory is not writable; falling back to in-memory store.",
      err instanceof Error ? err.message : err,
    );
    diskWritable = false;
  }
}

async function withHouseholdLock<T>(
  householdId: string,
  fn: () => Promise<T>,
): Promise<T> {
  const prev = writeLocks.get(householdId) ?? Promise.resolve();
  let release!: () => void;
  const next = new Promise<void>((resolve) => {
    release = resolve;
  });
  writeLocks.set(householdId, prev.then(() => next));

  await prev;
  try {
    return await fn();
  } finally {
    release();
    if (writeLocks.get(householdId) === next) {
      writeLocks.delete(householdId);
    }
  }
}

export async function getHouseholdSummary(
  householdId: string = DEFAULT_HOUSEHOLD_ID,
): Promise<HouseholdSummary> {
  const id = normalizeHouseholdId(householdId);
  const letters = await readLetters(id);
  return buildHouseholdSummary(id, letters);
}

export async function addLetterRecord(
  householdId: string,
  record: LetterRecord,
): Promise<HouseholdSummary> {
  const id = normalizeHouseholdId(householdId);
  const validated = LetterRecordSchema.parse({
    ...record,
    householdId: id,
  });

  return withHouseholdLock(id, async () => {
    const existing = await readLetters(id);
    const filtered = existing.filter((l) => l.id !== validated.id);
    const updated = linkRebatesAcrossLetters([...filtered, validated]);
    await writeLetters(id, updated);
    return buildHouseholdSummary(id, updated);
  });
}

export async function deleteLetterRecord(
  householdId: string,
  recordId: string,
): Promise<HouseholdSummary> {
  const id = normalizeHouseholdId(householdId);

  return withHouseholdLock(id, async () => {
    const existing = await readLetters(id);
    const updated = linkRebatesAcrossLetters(
      existing
        .filter((l) => l.id !== recordId)
        .map((l) =>
          l.linkedLetterId === recordId ? { ...l, linkedLetterId: null } : l,
        ),
    );
    await writeLetters(id, updated);
    return buildHouseholdSummary(id, updated);
  });
}

export async function resetHousehold(
  householdId: string = DEFAULT_HOUSEHOLD_ID,
): Promise<HouseholdSummary> {
  const id = normalizeHouseholdId(householdId);

  return withHouseholdLock(id, async () => {
    await writeLetters(id, []);
    return buildHouseholdSummary(id, []);
  });
}
