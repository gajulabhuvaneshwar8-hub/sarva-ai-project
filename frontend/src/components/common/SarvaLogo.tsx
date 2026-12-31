import { useId } from "react";

interface SarvaLogoProps {
  showTagline?: boolean;
  compact?: boolean;
}

export function SarvaLogo({ showTagline = false, compact = false }: SarvaLogoProps) {
  const uid = useId().replace(/:/g, "");
  const gradId = `sarva-grad-${uid}`;
  const glowId = `sarva-sheen-${uid}`;

  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`flex shrink-0 items-center justify-center rounded-xl shadow-sm ring-1 ring-white/20 ${
          compact ? "h-8 w-8" : "h-9 w-9"
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" className="h-full w-full" fill="none">
          <defs>
            <linearGradient id={gradId} x1="0" y1="0" x2="32" y2="32" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#3B82F6" />
              <stop offset="52%" stopColor="#6366F1" />
              <stop offset="100%" stopColor="#06B6D4" />
            </linearGradient>
            <linearGradient id={glowId} x1="16" y1="0" x2="16" y2="18" gradientUnits="userSpaceOnUse">
              <stop offset="0%" stopColor="#FFFFFF" stopOpacity="0.28" />
              <stop offset="100%" stopColor="#FFFFFF" stopOpacity="0" />
            </linearGradient>
          </defs>
          <rect width="32" height="32" rx="8" fill={`url(#${gradId})`} />
          <rect x="0.75" y="0.75" width="30.5" height="30.5" rx="7.25" stroke="white" strokeOpacity="0.22" strokeWidth="1" />
          <path d="M8 0.75h16a7.25 7.25 0 0 1 7.25 7.25v4c-4.5 2.5-9.8 3.5-15.25 3.5S5.25 14.5 0.75 12V8A7.25 7.25 0 0 1 8 0.75z" fill={`url(#${glowId})`} />
          {/* Dual-wave S monogram symbolizing multilingual AI */}
          <path
            d="M21.2 10.6c-1.5-1.5-3.8-2.1-6.1-1.6-2.4.5-4 2.1-3.9 3.9.1 1.7 1.8 2.6 4.7 3.1 2.9.5 4.9 1.4 5 3.3.1 2-1.7 3.6-4.4 4-2.5.4-4.9-.3-6.5-1.9"
            stroke="#FFFFFF"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="22.4" cy="9.4" r="1.6" fill="#E0F2FE" />
          <circle cx="9.6" cy="22.6" r="1.35" fill="#A5F3FC" fillOpacity="0.92" />
        </svg>
      </div>
      <div className="min-w-0 leading-tight">
        <span className="block truncate text-base font-bold tracking-tight text-ink-primary">
          Sarva<span className="text-brand-primary">AI</span>
        </span>
        {showTagline && (
          <span className="block truncate text-[11px] font-medium text-ink-secondary">
            Every Question. Every Language.
          </span>
        )}
      </div>
    </div>
  );
}
