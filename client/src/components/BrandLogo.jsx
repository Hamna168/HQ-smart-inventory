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
 * Clickable single-row horizontal icon + wordmark lockup.
 */
export function BrandLogo({
  size = 36,
  wordmark = 'HQ Smart Inventory',
  badge = '',
  subtitle = '',
  theme = 'dark', // 'dark' (light text) | 'light' (dark text)
  truncate = false,
  onClick,
}) {
  const titleColor = theme === 'dark' ? '#FFFFFF' : '#0F172A';
  const subColor = theme === 'dark' ? '#94A3B8' : '#64748B';

  return (
    <button
      type="button"
      onClick={onClick}
      title={wordmark}
      aria-label={wordmark}
      style={{
        display: 'inline-flex',
        flexDirection: 'row',
        alignItems: 'center',
        gap: '12px',
        background: 'none',
        border: 'none',
        padding: 0,
        cursor: onClick ? 'pointer' : 'default',
        textAlign: 'left',
        minWidth: 0,
        maxWidth: '100%',
        width: truncate ? '100%' : 'auto',
        overflow: 'hidden',
      }}
    >
      <BrandMark size={size} title={wordmark} />
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0, flex: truncate ? 1 : 'initial', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: 'nowrap', minWidth: 0 }}>
          <strong
            title={wordmark}
            style={{
              fontSize: truncate ? '0.95rem' : '1.05rem',
              fontWeight: 700,
              color: titleColor,
              letterSpacing: '-0.02em',
              whiteSpace: 'nowrap',
              lineHeight: 1.2,
              overflow: 'hidden',
              textOverflow: 'ellipsis',
              display: 'block',
              minWidth: 0,
            }}
          >
            {wordmark}
          </strong>
          {badge ? (
            <span
              style={{
                fontSize: '0.65rem',
                fontWeight: 600,
                color: theme === 'dark' ? '#C7D2FE' : '#4338CA',
                backgroundColor: theme === 'dark' ? 'rgba(99, 102, 241, 0.2)' : '#EEF2FF',
                border: theme === 'dark' ? '1px solid rgba(129, 140, 248, 0.35)' : '1px solid #C7D2FE',
                borderRadius: '9999px',
                padding: '2px 8px',
                whiteSpace: 'nowrap',
                lineHeight: 1.4,
              }}
            >
              {badge}
            </span>
          ) : null}
        </div>
        {subtitle ? (
          <div style={{ fontSize: '0.72rem', fontWeight: 500, color: subColor, marginTop: '2px', whiteSpace: 'nowrap' }}>
            {subtitle}
          </div>
        ) : null}
      </div>
    </button>
  );
}

export default BrandLogo;
