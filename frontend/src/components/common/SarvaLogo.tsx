interface SarvaLogoProps {
  showTagline?: boolean;
  compact?: boolean;
}

export function SarvaLogo({ showTagline = false, compact = false }: SarvaLogoProps) {
  return (
    <div className="flex items-center gap-2.5">
      <div
        className={`flex shrink-0 items-center justify-center rounded-xl bg-brand-primary text-white shadow-sm ${
          compact ? "h-8 w-8" : "h-9 w-9"
        }`}
        aria-hidden="true"
      >
        <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2">
          <path strokeLinecap="round" strokeLinejoin="round" d="M12 3l2.4 5.6L20 11l-5.6 2.4L12 19l-2.4-5.6L4 11l5.6-2.4L12 3z" />
          <circle cx="19" cy="5" r="1.25" fill="currentColor" stroke="none" />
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
