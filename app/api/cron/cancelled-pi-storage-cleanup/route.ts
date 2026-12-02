import { NextRequest, NextResponse } from "next/server";
import { drainCancelledPiStorageQueue } from "@/lib/cancelled-pi-storage-cleanup";

export async function GET(request: NextRequest) {
  if (!process.env.CRON_SECRET || request.headers.get("authorization") !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: "UNAUTHORIZED" }, { status: 401 });
  }
  try {
    return NextResponse.json(await drainCancelledPiStorageQueue(100));
  } catch (error) {
    console.error("[cancelled-pi-storage-cleanup]", error);
    return NextResponse.json({ error: "附件清理暂不可用，稍后重试" }, { status: 500 });
  }
}
