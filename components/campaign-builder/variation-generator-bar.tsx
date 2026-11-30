"use client";

import React, { useState } from "react";

interface VariationGeneratorBarProps {
  baseText: string;
  channel: "DM" | "COMMENT" | "LEAD_PROMPT";
  maxTotalLength?: number;
  defaultCount?: number;
  onGenerated: (variations: string[]) => void;
}

export function VariationGeneratorBar({
  baseText,
  channel,
  maxTotalLength,
  defaultCount = 5,
  onGenerated,
}: VariationGeneratorBarProps) {
  const [count, setCount] = useState<number>(defaultCount);
  const [loading, setLoading] = useState(false);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);

  const handleGenerate = async () => {
    const trimmed = baseText.trim();
    if (trimmed.length < 2) {
      setStatusMsg("ابتدا متن پایه را بنویسید، بعد تعداد مدل‌ها را تولید کنید.");
      return;
    }

    const clamped = Math.max(2, Math.min(10, Number(count) || 5));
    setCount(clamped);
    setLoading(true);
    setStatusMsg(null);

    try {
      const res = await fetch("/api/ai/variations", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          baseText: trimmed,
          count: clamped,
          channel,
          maxTotalLength,
        }),
      });
      const data = await res.json();

      if (!res.ok || !data.success || !Array.isArray(data.variations)) {
        setStatusMsg(data.error || "خطا در تولید متن جایگزین.");
        return;
      }

      onGenerated(data.variations);
      if (data.truncatedByLengthLimit) {
        setStatusMsg(
          `${data.variations.length} مدل جایگزین در سقف ۱۰۰۰ کاراکتر ساخته شد.`
        );
      } else if (data.usedBackup) {
        setStatusMsg(
          `${data.variations.length} مدل با موتور پشتیبان ساخته شد (AI اصلی در دسترس نبود).`
        );
      } else {
        setStatusMsg(`${data.variations.length} مدل متن طبیعی با موفقیت ساخته شد ✅`);
      }
    } catch {
      setStatusMsg("خطای ارتباط با سرور هنگام تولید متن.");
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="rounded-lg border border-border/80 bg-background/60 p-2.5 space-y-1.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <label className="text-[11px] text-muted">تعداد مدل (۲ تا ۱۰):</label>
          <input
            type="number"
            min={2}
            max={10}
            value={count}
            onChange={(e) => setCount(Math.max(2, Math.min(10, Number(e.target.value) || 2)))}
            className="w-14 rounded border border-border bg-surface px-2 py-1 text-center text-xs text-foreground outline-none focus:border-accent"
          />
        </div>
        <button
          type="button"
          disabled={loading}
          onClick={handleGenerate}
          className="rounded-md bg-accent/15 border border-accent/30 px-3 py-1 text-xs font-medium text-accent hover:bg-accent/25 disabled:opacity-50 transition-colors"
        >
          {loading ? "در حال تولید..." : "✨ تولید خودکار متن جایگزین (اختیاری)"}
        </button>
      </div>
      {statusMsg && <p className="text-[11px] text-muted">{statusMsg}</p>}
    </div>
  );
}
