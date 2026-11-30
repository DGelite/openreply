import { getAiEngine } from "../factory";

export type VariationChannel = "DM" | "COMMENT" | "LEAD_PROMPT";

export interface GenerateVariationsInput {
  workspaceId: string;
  baseText: string;
  count: number;
  channel: VariationChannel;
  maxTotalLength?: number;
  separator?: string;
}

export interface GenerateVariationsResult {
  variations: string[];
  usedBackup: boolean;
  truncatedByLengthLimit: boolean;
}

const MIN_VARIATIONS = 2;
const MAX_VARIATIONS = 10;
const DEFAULT_SEPARATOR = "\n---\n";

function clampCount(count: number): number {
  if (!Number.isFinite(count)) return 5;
  return Math.max(MIN_VARIATIONS, Math.min(MAX_VARIATIONS, Math.floor(count)));
}

function extractPlaceholders(text: string): string[] {
  const matches = text.match(/\{[a-zA-Z0-9_]+\}/g) ?? [];
  return Array.from(new Set(matches));
}

function ensurePlaceholders(candidate: string, requiredTokens: string[]): string {
  let out = candidate.trim();
  for (const token of requiredTokens) {
    if (!out.includes(token)) {
      out = `${out} ${token}`.trim();
    }
  }
  return out;
}

function parseJsonArrayFromCompletion(raw: string): string[] {
  const cleaned = raw
    .replace(/```json\s*/gi, "")
    .replace(/```\s*/g, "")
    .trim();

  const start = cleaned.indexOf("[");
  const end = cleaned.lastIndexOf("]");
  if (start !== -1 && end > start) {
    try {
      const parsed = JSON.parse(cleaned.slice(start, end + 1));
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => (typeof item === "string" ? item.trim() : ""))
          .filter(Boolean);
      }
    } catch {
      // Fall through to line-based parsing
    }
  }

  return cleaned
    .split(/\r?\n/)
    .map((line) => line.replace(/^\s*(?:\d+[.)\-]|[-*•])\s*/, "").trim())
    .filter((line) => line.length >= 2);
}

/**
 * Deterministic Persian variation generator used automatically when the workspace
 * AI provider is unavailable or unconfigured. Keeps meaning and placeholders intact.
 */
export function buildBackupVariations(
  baseText: string,
  count: number,
  channel: VariationChannel
): string[] {
  const cleanBase = baseText.trim();
  const target = clampCount(count);
  const tokens = extractPlaceholders(cleanBase);

  const commentSwaps: Array<[RegExp, string[]]> = [
    [
      /دایرکت شد/g,
      ["براتون فرستادم", "ارسال شد دایرکتتون", "توی دایرکت براتون اومد", "دایرکت رو چک کنید"],
    ],
    [
      /فرستادم/g,
      ["ارسال شد", "براتون فرستادم", "توی دایرکت گذاشتم", "بفرمایید دایرکتتون"],
    ],
  ];

  const prefixes =
    channel === "COMMENT"
      ? ["", "سلام! ", "بفرمایید؛ ", "دوست عزیز، ", "سپاس از کامنتتون؛ ", "عزیزم، "]
      : ["", "سلام وقت بخیر؛ ", "سلام دوست عزیز، ", "درود؛ ", "ممنون از پیام‌تون؛ ", "با کمال میل؛ "];

  const suffixes =
    channel === "COMMENT"
      ? ["", " 📩", " 🙏", " ✨", " ✅", " 👇"]
      : ["", " 🙏", " ✨", " 📩", " 😊", " 👇"];

  const results: string[] = [cleanBase];
  const seen = new Set<string>([cleanBase]);

  // First try natural synonym substitutions for comment replies
  if (channel === "COMMENT") {
    for (const [pattern, replacements] of commentSwaps) {
      if (!pattern.test(cleanBase)) continue;
      for (const rep of replacements) {
        const variant = ensurePlaceholders(cleanBase.replace(pattern, rep), tokens);
        if (!seen.has(variant)) {
          seen.add(variant);
          results.push(variant);
          if (results.length >= target) return results;
        }
      }
    }
  }

  const strippedGreeting = cleanBase.replace(/^(?:سلام[!،.\s]*|درود[!،.\s]*)/, "").trim();

  for (let p = 0; p < prefixes.length && results.length < target; p++) {
    for (let s = 0; s < suffixes.length && results.length < target; s++) {
      const core = p > 0 && strippedGreeting.length > 4 ? strippedGreeting : cleanBase;
      const candidate = ensurePlaceholders(`${prefixes[p]}${core}${suffixes[s]}`, tokens);
      if (!seen.has(candidate)) {
        seen.add(candidate);
        results.push(candidate);
      }
    }
  }

  return results.slice(0, target);
}

function fitWithinTotalLength(
  variations: string[],
  maxTotalLength: number | undefined,
  separator: string
): { fitted: string[]; truncatedByLengthLimit: boolean } {
  if (!maxTotalLength || maxTotalLength <= 0) {
    return { fitted: variations, truncatedByLengthLimit: false };
  }

  const fitted: string[] = [];
  let currentLength = 0;

  for (const item of variations) {
    const addition = fitted.length === 0 ? item.length : separator.length + item.length;
    if (currentLength + addition > maxTotalLength) {
      return {
        fitted: fitted.length > 0 ? fitted : [variations[0].slice(0, maxTotalLength)],
        truncatedByLengthLimit: true,
      };
    }
    fitted.push(item);
    currentLength += addition;
  }

  return { fitted, truncatedByLengthLimit: false };
}

/**
 * Generates 2..10 natural Persian variations of a base campaign text to avoid
 * identical-message spam fingerprints while preserving exact intent & placeholders.
 */
export async function generateMessageVariations(
  input: GenerateVariationsInput
): Promise<GenerateVariationsResult> {
  const cleanBase = input.baseText.trim();
  const targetCount = clampCount(input.count);
  const separator = input.separator ?? DEFAULT_SEPARATOR;
  const requiredTokens = extractPlaceholders(cleanBase);

  if (!cleanBase) {
    return { variations: [], usedBackup: false, truncatedByLengthLimit: false };
  }

  const channelLabel =
    input.channel === "COMMENT"
      ? "پاسخ کوتاه عمومی زیر پست اینستاگرام (کامنت)"
      : input.channel === "LEAD_PROMPT"
      ? "پیام درخواست نام یا شماره تماس در دایرکت اینستاگرام"
      : "پیام دایرکت اینستاگرام";

  const systemPrompt = `تو متخصص نگارش پیام‌های طبیعی و محاوره‌ای فارسی در اینستاگرام هستی.
وظیفه: دقیقاً ${targetCount - 1} متن جایگزین متفاوت اما هم‌معنی برای متن پایه بساز تا پیام‌ها تکراری و شبیه ربات نباشند.
قوانین قطعی:
1. نوع پیام: ${channelLabel}.
2. لحن: فارسی امروزی، صمیمی، محترمانه و طبیعی (مثل یک ادمین واقعی، بدون کلمات کتابی یا اغراق تبلیغاتی).
3. طول هر متن جایگزین باید تقریباً هم‌اندازه یا کوتاه‌تر از متن پایه باشد.
4. اگر در متن پایه متغیرهایی مثل ${requiredTokens.join("، ") || "{username} یا {link}"} وجود دارد، حتماً عیناً بدون تغییر در همه مدل‌ها حفظ شوند.
5. هرگز درخواست رمز، کد تایید، OTP، شماره کارت یا لحن فیشینگ اضافه نکن.
6. خروجی فقط و فقط یک آرایه JSON معتبر از رشته‌ها باشد، بدون هیچ متن اضافه‌ای. مثال: ["متن ۱", "متن ۲"]`;

  let candidates: string[] = [];
  let usedBackup = false;

  try {
    const aiEngine = await getAiEngine(input.workspaceId);
    const completion = await aiEngine.generateCompletion({
      systemPrompt,
      messages: [{ role: "user", content: cleanBase }],
      temperature: 0.75,
      maxTokens: 900,
    });

    const parsed = parseJsonArrayFromCompletion(completion.text);
    const unique = new Set<string>([cleanBase]);
    candidates = [cleanBase];

    for (const rawItem of parsed) {
      const normalized = ensurePlaceholders(rawItem, requiredTokens);
      if (normalized.length >= 2 && !unique.has(normalized)) {
        unique.add(normalized);
        candidates.push(normalized);
        if (candidates.length >= targetCount) break;
      }
    }

    if (candidates.length < Math.min(2, targetCount)) {
      throw new Error("AI returned insufficient unique variations");
    }

    if (candidates.length < targetCount) {
      const padded = buildBackupVariations(cleanBase, targetCount, input.channel);
      for (const item of padded) {
        if (!unique.has(item)) {
          unique.add(item);
          candidates.push(item);
          if (candidates.length >= targetCount) break;
        }
      }
    }
  } catch (err) {
    console.warn("[MessageVariations] Switching to deterministic backup:", (err as Error)?.message);
    usedBackup = true;
    candidates = buildBackupVariations(cleanBase, targetCount, input.channel);
  }

  const { fitted, truncatedByLengthLimit } = fitWithinTotalLength(
    candidates.slice(0, targetCount),
    input.maxTotalLength,
    separator
  );

  return {
    variations: fitted,
    usedBackup,
    truncatedByLengthLimit,
  };
}
