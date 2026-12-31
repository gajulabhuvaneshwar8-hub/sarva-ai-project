interface SarvaLogoProps {
  showTagline?: boolean;
  compact?: boolean;
}

export function SarvaLogo({ showTagline = false, compact = false }: SarvaLogoProps) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`flex shrink-0 items-center justify-center rounded-xl border border-zinc-900/10 bg-[#111111] text-white shadow-sm dark:border-zinc-200/20 dark:bg-white dark:text-[#09090B] ${
          compact ? "h-8 w-8" : "h-9 w-9"
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 32 32" className="h-full w-full" fill="none">
          {/* Crisp monochrome dual-wave S monogram */}
          <path
            d="M21.2 10.6c-1.5-1.5-3.8-2.1-6.1-1.6-2.4.5-4 2.1-3.9 3.9.1 1.7 1.8 2.6 4.7 3.1 2.9.5 4.9 1.4 5 3.3.1 2-1.7 3.6-4.4 4-2.5.4-4.9-.3-6.5-1.9"
            stroke="currentColor"
            strokeWidth="2.5"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="22.4" cy="9.4" r="1.5" fill="currentColor" />
          <circle cx="9.6" cy="22.6" r="1.35" fill="currentColor" opacity="0.72" />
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
