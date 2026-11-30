import React from "react";
import { Section, Toggle } from "./ui-controls";

interface OpeningDmSectionProps {
  openingDmEnabled: boolean;
  setOpeningDmEnabled: (enabled: boolean) => void;
  openingDmMessage: string;
  setOpeningDmMessage: (val: string) => void;
  openingDmButtonLabel: string;
  setOpeningDmButtonLabel: (val: string) => void;
}

export function OpeningDmSection({
  openingDmEnabled,
  setOpeningDmEnabled,
  openingDmMessage,
  setOpeningDmMessage,
  openingDmButtonLabel,
  setOpeningDmButtonLabel,
}: OpeningDmSectionProps) {
  return (
    <Section title="Opening DM (پیام خوشامدگویی اولیه — شرط فالو غیرفعال)">
      <div className="rounded-lg border border-border p-3">
        <div className="flex items-center justify-between gap-3">
          <div>
            <span className="text-sm font-medium text-foreground">
              ارسال پیام اولیه دکمه‌دار قبل از لینک (اختیاری)
            </span>
            <p className="text-xs text-muted mt-0.5">
              به جای ارسال مستقیم لینک، ابتدا یک پیام خوشامدگویی با دکمه ارسال می‌شود. شرط بررسی فالو برای ایمنی اکانت و رعایت قوانین متا غیرفعال شده است.
            </p>
          </div>
          <Toggle
            on={openingDmEnabled}
            onToggle={() => setOpeningDmEnabled(!openingDmEnabled)}
          />
        </div>
        {openingDmEnabled && (
          <div className="mt-3 space-y-2">
            <textarea
              value={openingDmMessage}
              onChange={(e) => setOpeningDmMessage(e.target.value)}
              placeholder="سلام! برای دریافت فایل یا لینک، روی دکمه زیر کلیک کنید 👇"
              rows={3}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none resize-none"
              maxLength={1000}
            />
            <input
              value={openingDmButtonLabel}
              onChange={(e) => setOpeningDmButtonLabel(e.target.value)}
              placeholder="دریافت لینک (Get Link)"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
              maxLength={64}
            />
          </div>
        )}
      </div>
    </Section>
  );
}
