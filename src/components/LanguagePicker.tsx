"use client";

import { Check, Globe } from "lucide-react";
import { LANGUAGE_OPTIONS, type LanguageCode } from "@/lib/types";

export interface LanguagePickerProps {
  value: LanguageCode;
  onChange: (lang: LanguageCode) => void;
  disabled?: boolean;
}

export function LanguagePicker({
  value,
  onChange,
  disabled = false,
}: LanguagePickerProps) {
  return (
    <section aria-labelledby="language-picker-heading" className="w-full">
      <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Globe
            className="h-5 w-5 text-emerald-700"
            aria-hidden="true"
          />
          <h2
            id="language-picker-heading"
            className="text-base font-bold text-slate-900 sm:text-lg"
          >
            Spoken Language
          </h2>
        </div>
        {disabled && (
          <span className="text-sm font-medium text-slate-600">
            Stop live session to change language
          </span>
        )}
      </div>

      <div
        role="radiogroup"
        aria-labelledby="language-picker-heading"
        className="grid grid-cols-2 gap-2.5 sm:grid-cols-3 lg:grid-cols-4"
      >
        {LANGUAGE_OPTIONS.map((option) => {
          const isSelected = option.code === value;
          return (
            <button
              key={option.code}
              type="button"
              role="radio"
              aria-checked={isSelected}
              title={option.description}
              disabled={disabled}
              onClick={() => onChange(option.code)}
              className={[
                "group relative flex min-h-[64px] flex-col items-start justify-center rounded-2xl border-2 px-3.5 py-2.5 text-left transition-all",
                "focus-visible:outline-none focus-visible:ring-4 focus-visible:ring-emerald-500/40",
                isSelected
                  ? "border-emerald-800 bg-emerald-700 text-white shadow-sm"
                  : "border-slate-300 bg-white text-slate-900 hover:border-emerald-500 hover:bg-emerald-50/70",
                disabled
                  ? "cursor-not-allowed opacity-65 hover:border-slate-300 hover:bg-white"
                  : "cursor-pointer",
                disabled && isSelected
                  ? "hover:border-emerald-800 hover:bg-emerald-700"
                  : "",
              ].join(" ")}
            >
              <div className="flex w-full items-center justify-between gap-1.5">
                <span className="text-lg font-bold leading-tight">
                  {option.nativeLabel}
                </span>
                {isSelected && (
                  <span
                    className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-white/20"
                    aria-hidden="true"
                  >
                    <Check className="h-3.5 w-3.5 text-white" strokeWidth={3} />
                  </span>
                )}
              </div>
              <span
                className={[
                  "mt-0.5 text-sm font-medium leading-tight",
                  isSelected ? "text-emerald-100" : "text-slate-600",
                ].join(" ")}
              >
                {option.label}
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}
