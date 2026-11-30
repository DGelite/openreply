import { prisma } from "@/lib/db/client";
import { applyDangerZoneBackoff } from "@/lib/meta/client";
import { applySmartDelay } from "@/lib/meta/smart-delay";
import { isAccountInCooldown } from "@/lib/meta/circuit-breaker";
import { checkPublicReplyQuota } from "@/lib/utils/rate-limiter";
import { renderMessageWithTracking } from "@/lib/tracking/message";
import { formatError } from "./error-handler";
import type { AutomationWithAccountAndLinks } from "./types";
import { providerManager } from "@/lib/providers/manager/provider-manager";

export async function handlePublicCommentReply(params: {
  automation: AutomationWithAccountAndLinks;
  accessToken: string;
  commentId: string;
  commenterName: string | null;
  existingLog: { publicReplySentAt: Date | null } | null;
}): Promise<void> {
  const { automation, commentId, commenterName, existingLog } = params;

  const replyPool =
    Array.isArray(automation.publicReplyMessages) && automation.publicReplyMessages.length > 0
      ? (automation.publicReplyMessages as string[])
      : automation.publicReplyMessage
        ? [automation.publicReplyMessage]
        : [];

  if (
    !automation.publicReplyEnabled ||
    replyPool.length === 0 ||
    existingLog?.publicReplySentAt
  ) {
    return;
  }

  const igAccountId = automation.instagramAccount.instagramId;
  if (isAccountInCooldown(igAccountId).inCooldown) {
    console.warn(`[Compliance] Skipping public comment reply for ${igAccountId}: account in cooldown.`);
    return;
  }

  const publicQuota = await checkPublicReplyQuota(automation.instagramAccount.id);
  if (!publicQuota.allowed) {
    console.warn(
      `[Compliance] Hourly public reply cap reached (${publicQuota.currentCount}/${publicQuota.limit}) for ${automation.instagramAccount.id}. Skipping public reply to prevent Action Block.`
    );
    return;
  }

  try {
    await applySmartDelay(automation.workspaceId);
    await applyDangerZoneBackoff();
    const chosen = replyPool[Math.floor(Math.random() * replyPool.length)];
    const publicReply = renderMessageWithTracking({
      message: chosen,
      commenterName,
      trackedLinks: automation.trackedLinks,
    });

    const result = await providerManager.replyComment(
      automation.instagramAccount.id,
      commentId,
      publicReply
    );

    if (!result.success) {
      throw new Error(result.error || "Failed to send public comment reply");
    }

    await prisma.dmLog.update({
      where: {
        automationId_commentId: { automationId: automation.id, commentId },
      },
      data: { publicReplySentAt: new Date(), publicReplyError: null },
    });
  } catch (error) {
    console.error(
      "[DM Processor] Public comment reply failed:",
      formatError(error)
    );
    await prisma.dmLog
      .update({
        where: {
          automationId_commentId: { automationId: automation.id, commentId },
        },
        data: { publicReplyError: formatError(error) },
      })
      .catch(() => {});
  }
}

