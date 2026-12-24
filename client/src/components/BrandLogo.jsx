/**
 * Crisp HQ isometric cube brand mark loaded from /hq-logo.png.
 * Scales cleanly across login, sidebar, favicon & loading states without stretching.
 */
export function BrandMark({ size = 36, title = 'HQ Smart Inventory' }) {
  return (
    <img
      src="/hq-logo.png"
      alt={title}
      width={size}
      height={size}
      style={{
        display: 'block',
        width: `${size}px`,
        height: `${size}px`,
        objectFit: 'contain',
        flexShrink: 0,
      }}
    />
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
  wrap = false,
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
        width: (truncate || wrap) ? '100%' : 'auto',
        overflow: 'hidden',
      }}
    >
      <BrandMark size={size} title={wordmark} />
      <div style={{ display: 'flex', flexDirection: 'column', justifyContent: 'center', minWidth: 0, flex: (truncate || wrap) ? 1 : 'initial', overflow: 'hidden' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: '8px', flexWrap: wrap ? 'wrap' : 'nowrap', minWidth: 0 }}>
          <strong
            title={wordmark}
            style={{
              fontSize: (truncate || wrap) ? '0.94rem' : '1.05rem',
              fontWeight: 700,
              color: titleColor,
              letterSpacing: '-0.02em',
              whiteSpace: wrap ? 'normal' : 'nowrap',
              wordBreak: wrap ? 'break-word' : 'normal',
              lineHeight: wrap ? 1.25 : 1.2,
              overflow: 'hidden',
              textOverflow: wrap ? 'clip' : 'ellipsis',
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
