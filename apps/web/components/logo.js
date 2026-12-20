export function Logo({ className = '' }) {
  return (
    <div className={`flex items-center gap-2 ${className}`}>
      <div className="grid size-7 place-items-center rounded-lg bg-primary text-primary-foreground">
        <svg viewBox="0 0 24 24" className="size-4" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" aria-hidden>
          <path d="M5 19V5l14 14V5" />
        </svg>
      </div>
      <span className="text-sm font-semibold tracking-tight">NEXORA <span className="text-muted-foreground">AI</span></span>
    </div>
  );
}
