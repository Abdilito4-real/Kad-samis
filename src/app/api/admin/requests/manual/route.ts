import { NextResponse } from "next/server";

export async function POST() {
  return NextResponse.json(
    { error: "Direct request entry has been removed. Agency Administrators must use Add New Request." },
    { status: 410 },
  );
}
