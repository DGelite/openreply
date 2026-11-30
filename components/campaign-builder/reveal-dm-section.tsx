import React from "react";
import { Section } from "./ui-controls";
import { VariationGeneratorBar } from "./variation-generator-bar";

interface RevealDmSectionProps {
  dmMessage: string;
  setDmMessage: (val: string) => void;
  linkOpen: boolean;
  setLinkOpen: (open: boolean) => void;
  trackedDestinationUrl: string;
  setTrackedDestinationUrl: (url: string) => void;
  linkButtonLabel: string;
  setLinkButtonLabel: (label: string) => void;
  ensureLinkToken: () => void;
}

export function RevealDmSection({
  dmMessage,
  setDmMessage,
  linkOpen,
  setLinkOpen,
  trackedDestinationUrl,
  setTrackedDestinationUrl,
  linkButtonLabel,
  setLinkButtonLabel,
  ensureLinkToken,
}: RevealDmSectionProps) {
  const VARIATION_SEP = "\n---\n";
  const MAX_DM_LENGTH = 1000;
  const variations = dmMessage.includes(VARIATION_SEP)
    ? dmMessage.split(VARIATION_SEP)
    : [dmMessage];

  const updateVariation = (index: number, value: string) => {
    const next = variations.map((v, i) => (i === index ? value : v));
    const joined = next.join(VARIATION_SEP);
    if (joined.length <= MAX_DM_LENGTH) {
      setDmMessage(joined);
    }
  };

  const addVariation = () => {
    if (variations.length >= 10) return;
    const candidate = [...variations, ""].join(VARIATION_SEP);
    if (candidate.length <= MAX_DM_LENGTH) {
      setDmMessage(candidate);
    }
  };

  const removeVariation = (index: number) => {
    if (variations.length <= 1) return;
    setDmMessage(variations.filter((_, i) => i !== index).join(VARIATION_SEP));
  };

  return (
    <Section title="And then, they will get">
      <div className="rounded-lg border border-border p-3 space-y-2">
        <div className="flex items-center justify-between">
          <span className="text-sm text-foreground">a DM with a link</span>
          <span className="text-[11px] text-muted">
            {dmMessage.length}/{MAX_DM_LENGTH}
          </span>
        </div>

        <div className="space-y-2">
          {variations.map((variant, i) => (
            <div key={i} className="space-y-1">
              {variations.length > 1 && (
                <div className="flex items-center justify-between text-[11px] text-muted">
                  <span>متن شماره {i + 1}</span>
                  <button
                    type="button"
                    onClick={() => removeVariation(i)}
                    className="text-muted hover:text-error"
                    aria-label="حذف این مدل متن"
                  >
                    حذف ✕
                  </button>
                </div>
              )}
              <textarea
                value={variant}
                onChange={(e) => updateVariation(i, e.target.value)}
                placeholder={
                  i === 0
                    ? "متن دایرکت را بنویسید (مثلاً: سلام {username}! این هم لینک شما 👇)"
                    : "یک مدل متن متفاوت دیگر بنویسید تا پیام‌ها تکراری نشوند..."
                }
                rows={3}
                className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none resize-none"
                maxLength={MAX_DM_LENGTH}
              />
            </div>
          ))}
        </div>

        {variations.length < 10 && dmMessage.length + VARIATION_SEP.length < MAX_DM_LENGTH && (
          <button
            type="button"
            onClick={addVariation}
            className="text-xs font-medium text-accent hover:underline"
          >
            + افزودن متن جایگزین (جلوگیری از اسپم تکراری)
          </button>
        )}

        <VariationGeneratorBar
          baseText={variations[0] || dmMessage}
          channel="DM"
          maxTotalLength={MAX_DM_LENGTH}
          onGenerated={(generated) => setDmMessage(generated.join(VARIATION_SEP))}
        />

        {linkOpen ? (
          <div className="space-y-2">
            <input
              value={trackedDestinationUrl}
              onChange={(e) => setTrackedDestinationUrl(e.target.value)}
              onBlur={ensureLinkToken}
              placeholder="https://yourlink.com/offer"
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
            />
            <input
              value={linkButtonLabel}
              onChange={(e) => setLinkButtonLabel(e.target.value)}
              placeholder="Button label (e.g. Open link)"
              maxLength={20}
              className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-foreground placeholder:text-zinc-500 focus:border-accent/40 focus:outline-none"
            />
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setLinkOpen(true)}
            className="w-full rounded-lg border border-border py-2 text-sm text-muted hover:text-foreground"
          >
            + Add A Link
          </button>
        )}
        <p className="text-xs text-muted">
          {"{link}"} لینک ردیابی را می‌گذارد و {"{username}"} نام کاربر را؛ اگر چند متن اضافه کنید هر بار یکی به‌صورت تصادفی ارسال می‌شود.
        </p>
      </div>
    </Section>
  );
}
