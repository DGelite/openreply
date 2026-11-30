import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  isWithin24HourWindow,
  isCommentWithin7DayWindow,
  redactSensitiveFinancialData,
  classifyProviderError,
  isOptOutRequest,
} from "@/lib/meta/compliance";
import { isAccountInCooldown, clearAccountCooldown } from "@/lib/meta/circuit-breaker";
import { deliverPrivateReply, deliverPostbackReveal } from "@/lib/queue/handlers/dm-delivery";
import { handlePublicCommentReply } from "@/lib/queue/handlers/public-reply";
import { processIncomingDirectMessage, processResumeFlowNode } from "@/lib/automation/direct-message-processor";
import { BoxApiProvider } from "@/lib/providers/boxapi/boxapi-provider";
import { checkPublicReplyQuota, checkCombinedHourlyDMQuota } from "@/lib/utils/rate-limiter";
import { executeFlowGraph } from "@/lib/flow/flow-engine";
import { generateMessageVariations } from "@/lib/ai/features/message-variations";
import * as aiFactory from "@/lib/ai/factory";
import { providerManager } from "@/lib/providers/manager/provider-manager";
import { prisma } from "@/lib/db/client";

describe("Meta & Instagram Compliance Deep Audit Guard", () => {
  beforeEach(() => {
    vi.restoreAllMocks();
  });

  it("enforces strict 24-hour messaging window and 7-day private-reply comment window", () => {
    const now = Date.now();
    expect(isWithin24HourWindow(new Date(now - 2 * 60 * 60 * 1000), now)).toBe(true);
    expect(isWithin24HourWindow(new Date(now - 25 * 60 * 60 * 1000), now)).toBe(false);
    expect(isWithin24HourWindow(null, now)).toBe(false);

    expect(isCommentWithin7DayWindow(new Date(now - 3 * 24 * 60 * 60 * 1000), now)).toBe(true);
    expect(isCommentWithin7DayWindow(new Date(now - 8 * 24 * 60 * 60 * 1000), now)).toBe(false);
    expect(isCommentWithin7DayWindow(undefined, now)).toBe(true);
  });

  it("redacts 16-digit payment card numbers while preserving mobile phone numbers", () => {
    const validCard = "6037-9971-1234-5674"; // Valid Luhn 16-digit card
    const textWithCardAndPhone = `شماره کارت من ${validCard} و شماره موبایلم 09133702778 است.`;
    const res = redactSensitiveFinancialData(textWithCardAndPhone);

    expect(res.redacted).toBe(true);
    expect(res.sanitized).not.toContain("6037-9971-1234-5674");
    expect(res.sanitized).toContain("09133702778");

    const phoneOnly = "لطفاً با شماره 09133702778 تماس بگیرید";
    expect(redactSensitiveFinancialData(phoneOnly).redacted).toBe(false);
  });

  it("classifies BoxAPI/Meta 368 policy blocks and 429 rate limits and trips cooldown", () => {
    const accId = "ig_box_compliance_test";
    clearAccountCooldown(accId);

    const policyErr = classifyProviderError("Action blocked by Instagram (code 368)", accId);
    expect(policyErr?.name).toBe("PolicyBlockError");
    expect(isAccountInCooldown(accId).inCooldown).toBe(true);
    clearAccountCooldown(accId);

    const windowErr = classifyProviderError("This message is sent outside of allowed window.");
    expect(windowErr?.name).toBe("MessagingWindowExpiredError");
  });

  it("never calls sendTextMessage after privateReply on comment-triggered Flow Graph when 24h window is closed", async () => {
    vi.spyOn(prisma.conversationState, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.conversationState, "upsert").mockResolvedValue({} as any);
    vi.spyOn(prisma.dmLog, "update").mockResolvedValue({} as any);
    vi.spyOn(prisma.leadTag, "findMany").mockResolvedValue([] as any);

    const privateReplySpy = vi.spyOn(providerManager, "privateReply").mockResolvedValue({
      success: true,
      provider: "BOXAPI",
      messageId: "pr_1",
      recipientId: "cmt_1",
      status: "SENT",
      timestamp: new Date(),
    });
    const sendTextSpy = vi.spyOn(providerManager, "sendTextMessage").mockResolvedValue({
      success: true,
      provider: "BOXAPI",
      messageId: "dm_1",
      recipientId: "user_1",
      status: "SENT",
      timestamp: new Date(),
    });

    await deliverPrivateReply({
      automation: {
        id: "auto_flow_qr",
        workspaceId: "ws_1",
        instagramAccountId: "ig_row_1",
        dmMessage: "",
        trackedLinks: [],
        instagramAccount: { id: "ig_row_1", instagramId: "ig_page_1" },
        flowGraph: {
          nodes: [
            {
              id: "trig",
              type: "trigger",
              position: { x: 0, y: 0 },
              data: {
                type: "trigger",
                config: { triggerType: "COMMENT_KEYWORD", keywords: ["122"], matchAnyWord: false },
              },
            },
            {
              id: "qr1",
              type: "quick_reply",
              position: { x: 0, y: 100 },
              data: {
                type: "quick_reply",
                config: {
                  message: "یه گزینه رو انتخاب کن:",
                  chips: [{ id: "c1", title: "گزینه ۱" }],
                },
              },
            },
            {
              id: "dm2",
              type: "send_dm",
              position: { x: 0, y: 200 },
              data: { type: "send_dm", config: { message: "پیام دوم نباید الان بره" } },
            },
          ],
          edges: [
            { id: "e1", sourceNodeId: "trig", targetNodeId: "qr1" },
            { id: "e2", sourceNodeId: "qr1", targetNodeId: "dm2" },
          ],
        },
      } as any,
      accessToken: "",
      commentId: "cmt_1",
      commenterId: "user_1",
      commenterName: "test_user",
      commentText: "122",
    });

    expect(privateReplySpy).toHaveBeenCalledTimes(1);
    expect(sendTextSpy).not.toHaveBeenCalled();
  });

  it("aborts smart_delay flow resumption without sending any DM if 24h window is closed", async () => {
    vi.spyOn(prisma.conversationState, "findUnique").mockResolvedValue({
      lastInteractedAt: new Date(Date.now() - 26 * 60 * 60 * 1000),
      isHumanHandover: false,
    } as any);
    const sendTextSpy = vi.spyOn(providerManager, "sendTextMessage");

    await processResumeFlowNode({
      instagramAccountId: "ig_page_1",
      userId: "user_expired",
      automationId: "auto_1",
      startNodeId: "node_2",
    });

    expect(sendTextSpy).not.toHaveBeenCalled();
  });

  it("detects Persian and English opt-out requests cleanly without false positives", () => {
    expect(isOptOutRequest("لغو")).toBe(true);
    expect(isOptOutRequest("دیگه پیام نده لطفا")).toBe(true);
    expect(isOptOutRequest("مزاحم نشوید")).toBe(true);
    expect(isOptOutRequest("stop")).toBe(true);
    expect(isOptOutRequest("Unsubscribe")).toBe(true);
    // Must not false-positive on normal appointment or inquiry phrases
    expect(isOptOutRequest("لغو نوبت فردا امکانش هست؟")).toBe(false);
    expect(isOptOutRequest("سلام قیمت چنده")).toBe(false);
  });

  it("immediately halts automation and cancels drips when user requests opt-out", async () => {
    vi.spyOn(prisma.instagramAccount, "findUnique").mockResolvedValue({
      id: "ig_row_optout",
      instagramId: "ig_page_optout",
      workspaceId: "ws_optout",
      accessToken: "BOXAPI_STANDALONE",
      orchestrationMode: "BOXAPI_PRIMARY",
      boxApiKey: "key_1",
      workspace: { id: "ws_optout" },
    } as any);
    vi.spyOn(prisma.conversationState, "upsert").mockResolvedValue({
      id: "cs_optout",
      metadata: {},
      step: "AWAITING_NAME",
    } as any);
    const dripCancelSpy = vi.spyOn(prisma.dripEnrollment, "updateMany").mockResolvedValue({ count: 1 } as any);
    const convUpdateSpy = vi.spyOn(prisma.conversationState, "update").mockResolvedValue({} as any);
    vi.spyOn(prisma.operatingSchedule, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.dmLog, "count").mockResolvedValue(0);
    const sendTextSpy = vi.spyOn(providerManager, "sendTextMessage").mockResolvedValue({
      success: true,
      provider: "BOXAPI",
      messageId: "dm_optout",
      recipientId: "user_optout",
      status: "SENT",
      timestamp: new Date(),
    });

    await processIncomingDirectMessage({
      instagramAccountId: "ig_page_optout",
      userId: "user_optout",
      messageText: "دیگه پیام نده",
    });

    expect(dripCancelSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({ status: "CANCELLED" }),
      })
    );
    expect(convUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          step: "COMPLETED",
          isHumanHandover: true,
          conversationStatus: "CLOSED",
          metadata: expect.objectContaining({ optedOut: true }),
        }),
      })
    );
    expect(sendTextSpy).toHaveBeenCalledTimes(1);
    expect(sendTextSpy).toHaveBeenCalledWith(
      "ig_row_optout",
      "user_optout",
      expect.stringContaining("دیگه پیام خودکاری براتون ارسال نمی‌شه")
    );
  });

  it("skips public comment reply when hourly public-reply cap is reached", async () => {
    vi.spyOn(prisma.dmLog, "count").mockResolvedValue(60); // Default PUBLIC_REPLY_HOURLY_LIMIT is 60
    const replyCommentSpy = vi.spyOn(providerManager, "replyComment");

    const quota = await checkPublicReplyQuota("ig_row_1");
    expect(quota.allowed).toBe(false);

    await handlePublicCommentReply({
      automation: {
        id: "auto_pub",
        workspaceId: "ws_1",
        publicReplyEnabled: true,
        publicReplyMessages: ["دایرکت شد 🙏"],
        trackedLinks: [],
        instagramAccount: { id: "ig_row_1", instagramId: "ig_page_1" },
      } as any,
      accessToken: "",
      commentId: "cmt_pub_1",
      commenterName: "user1",
      existingLog: null,
    });

    expect(replyCommentSpy).not.toHaveBeenCalled();
  });

  it("blocks combined hourly DM traffic above 180 across mixed triggers and disables unofficial follow check by default", async () => {
    vi.spyOn(prisma.dmLog, "count").mockResolvedValue(180);
    const combined = await checkCombinedHourlyDMQuota("ig_page_1");
    expect(combined.allowed).toBe(false);

    const provider = new BoxApiProvider();
    delete process.env.ALLOW_UNOFFICIAL_FOLLOW_CHECK;
    const isFollowing = await provider.checkFollowStatus("ig_row_1", "user_1");
    expect(isFollowing).toBe(false);
  });

  it("never invokes providerManager.checkFollowStatus from executeFlowGraph for is_following nodes", async () => {
    const checkFollowSpy = vi.spyOn(providerManager, "checkFollowStatus");
    const results = await executeFlowGraph(
      {
        nodes: [
          {
            id: "trig",
            type: "trigger",
            title: "Trigger",
            position: { x: 0, y: 0 },
            data: { type: "trigger", config: { triggerType: "ALL", matchAnyWord: true, keywords: [] } },
          },
          {
            id: "cond",
            type: "condition",
            title: "Follow Condition",
            position: { x: 100, y: 0 },
            data: { type: "condition", config: { ruleType: "is_following" } },
          },
        ],
        edges: [{ id: "e1", sourceNodeId: "trig", targetNodeId: "cond" }],
      } as any,
      {
        workspaceId: "ws_1",
        instagramAccountId: "ig_page_1",
        accountId: "ig_row_1",
        userId: "user_1",
        userMessage: "hello",
      }
    );

    expect(checkFollowSpy).not.toHaveBeenCalled();
    expect(results.some((r) => r.actionTaken === "EVALUATE_CONDITION_NO")).toBe(true);
  });

  it("generates bounded natural variations preserving {link}/{username} tokens and falls back cleanly when AI fails", async () => {
    vi.spyOn(aiFactory, "getAiEngine").mockResolvedValue({
      generateCompletion: vi.fn().mockResolvedValue({
        text: JSON.stringify([
          "سلام {username}! اینم لینک اختصاصی شما: {link}",
          "بفرمایید {username} عزیز، لینک آماده شد", // Missing {link} on purpose to test preservation
          "عزیزم برات لینک رو فرستادم: {link}",
        ]),
      }),
    } as any);

    const aiRes = await generateMessageVariations({
      workspaceId: "ws_var",
      baseText: "سلام {username}! بفرمایید لینک شما: {link}",
      count: 4,
      channel: "DM",
      maxTotalLength: 1000,
    });

    expect(aiRes.usedBackup).toBe(false);
    expect(aiRes.variations).toHaveLength(4);
    expect(aiRes.variations.every((v) => v.includes("{link}"))).toBe(true);
    expect(aiRes.variations.join("\n---\n").length).toBeLessThanOrEqual(1000);

    // Backup fallback when AI throws 503
    vi.spyOn(aiFactory, "getAiEngine").mockRejectedValue(new Error("503 Unavailable"));
    const backupRes = await generateMessageVariations({
      workspaceId: "ws_var",
      baseText: "دایرکت شد 🙏",
      count: 5,
      channel: "COMMENT",
    });

    expect(backupRes.usedBackup).toBe(true);
    expect(backupRes.variations).toHaveLength(5);
    expect(new Set(backupRes.variations).size).toBe(5);
  });

  it("sets phoneCapturedInCurrentForm on CONFIRM_LEAD_YES when moving to AWAITING_NAME and does not re-trigger confirmBeforeSave on COMPLETED chats", async () => {
    vi.spyOn(prisma.instagramAccount, "findUnique").mockResolvedValue({
      id: "ig_row_conf",
      instagramId: "ig_page_conf",
      workspaceId: "ws_conf",
      accessToken: "BOXAPI_STANDALONE",
      orchestrationMode: "BOXAPI_PRIMARY",
      boxApiKey: "key_1",
      workspace: { id: "ws_conf" },
    } as any);
    vi.spyOn(prisma.operatingSchedule, "findUnique").mockResolvedValue(null);
    vi.spyOn(prisma.dmLog, "count").mockResolvedValue(0);
    vi.spyOn(prisma.dripEnrollment, "updateMany").mockResolvedValue({ count: 0 } as any);
    vi.spyOn(prisma.conversationState, "upsert").mockResolvedValue({
      id: "cs_conf",
      step: "AWAITING_NAME",
      automationId: "auto_conf",
      metadata: {
        pendingConfirmation: { type: "phone", value: "09133702778", automationId: "auto_conf" },
      },
    } as any);
    const convUpdateSpy = vi.spyOn(prisma.conversationState, "update").mockResolvedValue({} as any);
    vi.spyOn(prisma.automation, "findUnique").mockResolvedValue({
      id: "auto_conf",
      name: "تست تایید شماره",
      collectName: true,
      collectPhone: true,
      confirmBeforeSave: true,
      leadPromptName: "اسم اول\n---\nاسم دوم",
      trackedLinks: [],
    } as any);
    vi.spyOn(prisma.lead, "upsert").mockResolvedValue({ id: "lead_1" } as any);
    vi.spyOn(prisma.lead, "findUnique").mockResolvedValue({ id: "lead_1", name: null } as any);
    const sendTextSpy = vi.spyOn(providerManager, "sendTextMessage").mockResolvedValue({
      success: true,
      provider: "BOXAPI",
      messageId: "dm_conf_1",
      recipientId: "user_conf",
      status: "SENT",
      timestamp: new Date(),
    });

    await processIncomingDirectMessage({
      instagramAccountId: "ig_page_conf",
      userId: "user_conf",
      username: "armin",
      messageText: "تایید",
      quickReplyPayload: "CONFIRM_LEAD_YES",
    });

    expect(convUpdateSpy).toHaveBeenCalledWith(
      expect.objectContaining({
        data: expect.objectContaining({
          step: "AWAITING_NAME",
          metadata: expect.objectContaining({ phoneCapturedInCurrentForm: true }),
        }),
      })
    );
    const sentMsg = sendTextSpy.mock.calls[0]?.[2] as string;
    expect(["اسم اول", "اسم دوم"]).toContain(sentMsg);
  });

  it("never double-sends quick_replies on comment flow when 24h window is open and skips opted-out users in deliverPostbackReveal", async () => {
    vi.spyOn(prisma.conversationState, "findUnique").mockResolvedValue({
      lastInteractedAt: new Date(Date.now() - 10 * 60 * 1000),
      isHumanHandover: false,
      metadata: {},
    } as any);
    vi.spyOn(prisma.conversationState, "upsert").mockResolvedValue({} as any);
    vi.spyOn(prisma.leadTag, "findMany").mockResolvedValue([] as any);
    vi.spyOn(prisma.dmLog, "update").mockResolvedValue({} as any);
    const privateReplySpy = vi.spyOn(providerManager, "privateReply");
    const sendTextSpy = vi.spyOn(providerManager, "sendTextMessage").mockResolvedValue({
      success: true,
      provider: "BOXAPI",
      messageId: "qr_once",
      recipientId: "user_qr_open",
      status: "SENT",
      timestamp: new Date(),
    });

    await deliverPrivateReply({
      automation: {
        id: "auto_qr_once",
        workspaceId: "ws_1",
        instagramAccountId: "ig_row_1",
        instagramAccount: { id: "ig_row_1", instagramId: "ig_page_1" },
        trackedLinks: [],
        flowGraph: {
          nodes: [
            {
              id: "trig",
              type: "trigger",
              position: { x: 0, y: 0 },
              data: { type: "trigger", config: { triggerType: "ALL", matchAnyWord: true, keywords: [] } },
            },
            {
              id: "qr1",
              type: "quick_reply",
              position: { x: 0, y: 100 },
              data: {
                type: "quick_reply",
                config: {
                  text: "کدومش رو می‌خوای؟",
                  chips: [{ title: "گزینه ۱", payload: "OPT1" }],
                },
              },
            },
          ],
          edges: [{ id: "e1", sourceNodeId: "trig", targetNodeId: "qr1" }],
        },
      } as any,
      accessToken: "",
      commentId: "cmt_qr_open",
      commenterId: "user_qr_open",
      commenterName: "tester",
      commentText: "سلام",
    });

    expect(privateReplySpy).not.toHaveBeenCalled();
    expect(sendTextSpy).toHaveBeenCalledTimes(1);

    // deliverPostbackReveal must respect optedOut: true
    sendTextSpy.mockClear();
    vi.spyOn(prisma.conversationState, "findUnique").mockResolvedValue({
      lastInteractedAt: new Date(),
      isHumanHandover: false,
      metadata: { optedOut: true },
    } as any);
    await deliverPostbackReveal({
      automation: {
        id: "auto_rev",
        workspaceId: "ws_1",
        instagramAccountId: "ig_row_1",
        instagramAccount: { id: "ig_row_1", instagramId: "ig_page_1" },
        dmMessage: "لینک",
        trackedLinks: [],
      } as any,
      accessToken: "",
      userId: "user_opted_out",
      commenterName: "tester",
      dedupeId: "reveal:user_opted_out",
    });
    expect(sendTextSpy).not.toHaveBeenCalled();
  });
});
