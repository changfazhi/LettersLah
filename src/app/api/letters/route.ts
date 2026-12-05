import { NextRequest, NextResponse } from "next/server";
import {
  deleteLetterRecord,
  getHouseholdSummary,
  normalizeHouseholdId,
  resetHousehold,
} from "@/lib/store";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

export async function GET(request: NextRequest) {
  try {
    const householdId = normalizeHouseholdId(
      request.nextUrl.searchParams.get("household"),
    );
    const summary = await getHouseholdSummary(householdId);
    return NextResponse.json(summary);
  } catch (err) {
    console.error("[api/letters] GET failed:", err);
    return NextResponse.json(
      {
        error: "Failed to load household letters.",
        details: err instanceof Error ? err.message : String(err),
      },
      { status: 500 },
    );
  }
}

export async function DELETE(request: NextRequest) {
  try {
    const householdId = normalizeHouseholdId(
      request.nextUrl.searchParams.get("household"),
    );
    const recordId = request.nextUrl.searchParams.get("id")?.trim();

    const summary = recordId
      ? await deleteLetterRecord(householdId, recordId)
      : await resetHousehold(householdId);

    return NextResponse.json(summary);
  } catch (err) {
    console.error("[api/letters] DELETE failed:", err);
    return NextResponse.json(
      {
        error: "Failed to update household letters.",
        details: err instanceof Error ? err.message : String(err),
      },
      { status: 500 },
    );
  }
}
