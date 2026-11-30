import { NextRequest, NextResponse } from "next/server";
import { z } from "zod";
import { canManageWorkspace, getCurrentWorkspaceContext } from "@/lib/workspace-access";
import { generateMessageVariations } from "@/lib/ai/features/message-variations";

const requestSchema = z.object({
  baseText: z.string().trim().min(2, "متن پایه خیلی کوتاه است").max(1000),
  count: z.coerce.number().int().min(2).max(10).default(5),
  channel: z.enum(["DM", "COMMENT", "LEAD_PROMPT"]).default("DM"),
  maxTotalLength: z.coerce.number().int().min(100).max(10000).optional(),
});

export async function POST(req: NextRequest) {
  try {
    const context = await getCurrentWorkspaceContext();
    if (!context) {
      return NextResponse.json({ success: false, error: "Unauthorized" }, { status: 401 });
    }
    if (!canManageWorkspace(context.role)) {
      return NextResponse.json({ success: false, error: "Forbidden" }, { status: 403 });
    }

    const body = await req.json();
    const parsed = requestSchema.safeParse(body);
    if (!parsed.success) {
      return NextResponse.json(
        { success: false, error: "ورودی نامعتبر است", details: parsed.error.flatten() },
        { status: 400 }
      );
    }

    const result = await generateMessageVariations({
      workspaceId: context.workspaceId,
      baseText: parsed.data.baseText,
      count: parsed.data.count,
      channel: parsed.data.channel,
      maxTotalLength: parsed.data.maxTotalLength,
    });

    return NextResponse.json({
      success: true,
      variations: result.variations,
      usedBackup: result.usedBackup,
      truncatedByLengthLimit: result.truncatedByLengthLimit,
    });
  } catch (error) {
    console.error("[API /api/ai/variations] Error:", error);
    return NextResponse.json(
      { success: false, error: "خطا در تولید متن‌های جایگزین" },
      { status: 500 }
    );
  }
}
