/**
 * The app's mark: a register sheet (ruled lines, folded corner) on the app's teal, with a tick badge for a
 * claimed invoice. The same drawing is app/icon.svg (browser tab) and public/logo.svg.
 */
export default function Logo({ size = 36, className }: { size?: number; className?: string }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 64 64"
      className={className}
      role="img"
      aria-label="VAT Input Claims Register"
      xmlns="http://www.w3.org/2000/svg"
    >
      <rect width="64" height="64" rx="14" fill="#0e6b74" />
      <path d="M17 12h22l9 9v31a3 3 0 0 1-3 3H17a3 3 0 0 1-3-3V15a3 3 0 0 1 3-3z" fill="#ffffff" />
      <path d="M39 12v6a3 3 0 0 0 3 3h6z" fill="#bfe1e4" />
      <rect x="20" y="25" width="16" height="3.5" rx="1.75" fill="#0e6b74" />
      <rect x="20" y="32" width="22" height="3.5" rx="1.75" fill="#7fb9be" />
      <rect x="20" y="39" width="12" height="3.5" rx="1.75" fill="#7fb9be" />
      <circle cx="45" cy="45" r="12" fill="#1f9d55" stroke="#0e6b74" strokeWidth="3" />
      <path d="M39.5 45.2l3.8 3.8 7.2-7.6" fill="none" stroke="#ffffff" strokeWidth="3.4" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}
