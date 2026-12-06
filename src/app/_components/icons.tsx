/**
 * Every glyph in the interface is drawn here rather than typed as a character.
 *
 * That is not decoration: characters like ▶ and ✕ fall back to the emoji font
 * on Windows and render as coloured boxes, which is exactly the kind of defect
 * that only shows up on someone else's machine.
 */

type IconProps = { className?: string };

const stroke = {
  fill: "none",
  stroke: "currentColor",
  strokeWidth: 1.6,
  strokeLinecap: "round" as const,
  strokeLinejoin: "round" as const,
};

export function MarkIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path
        d="M6 4.5h7.5L18 9v10.5H6z"
        fill="none"
        stroke="currentColor"
        strokeWidth={1.8}
        strokeLinejoin="round"
      />
      <path d="M13 4.5V9h5" {...stroke} strokeWidth={1.8} />
      <path d="M9 12.5h6M9 15.5h4" {...stroke} strokeWidth={1.8} />
    </svg>
  );
}

export function SunIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="12" cy="12" r="4" {...stroke} />
      <path d="M12 2.5v2M12 19.5v2M2.5 12h2M19.5 12h2M5.2 5.2l1.4 1.4M17.4 17.4l1.4 1.4M18.8 5.2l-1.4 1.4M6.6 17.4l-1.4 1.4" {...stroke} />
    </svg>
  );
}

export function MoonIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M20 14.2A8 8 0 1 1 9.8 4a6.6 6.6 0 0 0 10.2 10.2z" {...stroke} />
    </svg>
  );
}

export function SendIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M12 19V5M6 11l6-6 6 6" {...stroke} strokeWidth={2} />
    </svg>
  );
}

export function PlusIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M12 5v14M5 12h14" {...stroke} strokeWidth={2} />
    </svg>
  );
}

export function CloseIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M6 6l12 12M18 6L6 18" {...stroke} strokeWidth={1.8} />
    </svg>
  );
}

export function UploadIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M12 16V4.5M7.5 9L12 4.5 16.5 9" {...stroke} />
      <path d="M4.5 15.5v2a2 2 0 0 0 2 2h11a2 2 0 0 0 2-2v-2" {...stroke} />
    </svg>
  );
}

export function SearchIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <circle cx="11" cy="11" r="6.5" {...stroke} />
      <path d="M15.8 15.8L20 20" {...stroke} />
    </svg>
  );
}

export function QuoteIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M9.5 6.5c-2.6 1-4 3-4 6v5h5v-5h-2.6c.1-2 .9-3.3 2.4-4zM19 6.5c-2.6 1-4 3-4 6v5h5v-5h-2.6c.1-2 .9-3.3 2.4-4z" fill="currentColor" />
    </svg>
  );
}

export function ShieldIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 24 24" className={className} aria-hidden>
      <path d="M12 3.5l7 2.5v5.5c0 4.2-2.8 7.4-7 9-4.2-1.6-7-4.8-7-9V6z" {...stroke} />
      <path d="M9 12l2.2 2.2L15.5 10" {...stroke} />
    </svg>
  );
}

export function ChevronIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 10 10" className={className} aria-hidden>
      <path d="M3 1L7 5L3 9" {...stroke} strokeWidth={1.5} />
    </svg>
  );
}

export function CheckIcon({ className }: IconProps) {
  return (
    <svg viewBox="0 0 12 12" className={className} aria-hidden>
      <path d="M2.5 6.2L4.8 8.5L9.5 3.5" {...stroke} strokeWidth={1.8} />
    </svg>
  );
}
