/**
 * Crisp, minimalist geometric SVG brand mark (interlocking cubes / ledger nodes)
 * designed for B2B enterprise SaaS — scalable across login, sidebar, favicon & loading states.
 */
export function BrandMark({ size = 36, title = 'HQ Smart Inventory' }) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={size}
      height={size}
      viewBox="0 0 48 48"
      fill="none"
      role="img"
      aria-label={title}
      style={{ display: 'block', flexShrink: 0 }}
    >
      <rect width="48" height="48" rx="12" fill="#0F172A" />
      <path
        d="M24 7L39 15.6V32.4L24 41L9 32.4V15.6L24 7Z"
        stroke="#6366F1"
        strokeWidth="2.2"
        strokeLinejoin="round"
      />
      <path
        d="M24 7L39 15.6L24 24.2L9 15.6L24 7Z"
        fill="#4F46E5"
        fillOpacity="0.35"
      />
      <path
        d="M24 24.2V41"
        stroke="#818CF8"
        strokeWidth="2"
        strokeLinecap="round"
      />
      <path
        d="M9 15.6L24 24.2L39 15.6"
        stroke="#818CF8"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <path
        d="M24 14.5L31.5 18.8V27.4L24 31.7L16.5 27.4V18.8L24 14.5Z"
        fill="#6366F1"
        fillOpacity="0.92"
        stroke="#E0E7FF"
        strokeWidth="1.3"
        strokeLinejoin="round"
      />
      <circle
        cx="24"
        cy="23.1"
        r="2.6"
        fill="#0F172A"
        stroke="#FFFFFF"
        strokeWidth="1.4"
      />
    </svg>
  );
}

/**
 * Clickable icon + wordmark lockup.
 * Pass `wordmark` to display a white-label tenant name or default platform wordmark on public screens.
 */
export function BrandLogo({
  size = 36,
  wordmark = 'HQ Smart Inventory',
  subtitle = 'Enterprise Operations',
  theme = 'dark', // 'dark' (light text) | 'light' (dark text)
  onClick,
}) {
  const titleColor = theme === 'dark' ? '#FFFFFF' : '#0F172A';
  const subColor = theme === 'dark' ? '#94A3B8' : '#64748B';

  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={wordmark}
      style={{
        display: 'inline-flex',
        alignItems: 'center',
        gap: '10px',
        background: 'none',
        border: 'none',
        padding: 0,
        cursor: onClick ? 'pointer' : 'default',
        textAlign: 'left',
      }}
    >
      <BrandMark size={size} title={wordmark} />
      <span style={{ display: 'flex', flexDirection: 'column', lineHeight: 1.15 }}>
        <strong style={{ fontSize: '1rem', fontWeight: 700, color: titleColor, letterSpacing: '-0.02em' }}>
          {wordmark}
        </strong>
        {subtitle ? (
          <span style={{ fontSize: '0.72rem', fontWeight: 500, color: subColor, marginTop: '2px' }}>
            {subtitle}
          </span>
        ) : null}
      </span>
    </button>
  );
}

export default BrandLogo;
