type BrandLogoSize = 'sm' | 'md' | 'lg';

const MARK_SIZE_CLASS: Record<BrandLogoSize, string> = {
  sm: 'size-7',
  md: 'size-10',
  lg: 'size-12',
};

export type BrandLogoMarkProps = {
  readonly size?: BrandLogoSize;
  readonly className?: string;
};

/**
 * Spencer × SchemaCraft 極簡品牌識別徽章：
 * 幾何化「S」單線輪廓結合右上角節點圓點，呼應 Spencer 與確定性 Schema 結構。
 */
export function BrandLogoMark({ size = 'md', className = '' }: BrandLogoMarkProps) {
  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 32 32"
      fill="none"
      aria-hidden
      className={`${MARK_SIZE_CLASS[size]} shrink-0 ${className}`.trim()}
    >
      <rect width="32" height="32" rx="8" fill="#09090B" />
      <path
        d="M18.25 8.75H12.75C10.6789 8.75 9 10.4289 9 12.5C9 14.5711 10.6789 16.25 12.75 16.25H18.25C20.3211 16.25 22 17.9289 22 20C22 22.0711 20.3211 23.75 18.25 23.75H10.25"
        stroke="#FFFFFF"
        strokeWidth="3"
        strokeLinecap="round"
      />
      <circle cx="23.25" cy="8.75" r="1.75" fill="#6366F1" />
    </svg>
  );
}

export type BrandLogoProps = {
  readonly size?: BrandLogoSize;
  readonly subtitle?: string;
  readonly showAuthor?: boolean;
};

export function BrandLogo({
  size = 'md',
  subtitle = 'AI-driven e-commerce component schema studio',
  showAuthor = true,
}: BrandLogoProps) {
  return (
    <div className="flex items-center gap-3">
      <BrandLogoMark size={size} />
      <div>
        <div className="flex items-center gap-2">
          <span className="text-lg font-semibold tracking-tight text-zinc-900">SchemaCraft</span>
          {showAuthor ? (
            <span className="rounded-full border border-zinc-200 bg-zinc-50 px-2 py-0.5 text-[11px] font-medium text-zinc-500">
              by Spencer
            </span>
          ) : null}
        </div>
        {subtitle ? <p className="text-sm text-zinc-500">{subtitle}</p> : null}
      </div>
    </div>
  );
}
