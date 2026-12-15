'use client';

import Image from 'next/image';
import { useEffect, useState } from 'react';
import { ImageOff } from 'lucide-react';

const ANCHOR_HREF_PATTERN = /^#[a-zA-Z0-9_-]*$/;
const HTTP_URL_PATTERN = /^https?:\/\//i;

/**
 * 僅放行站內路徑（不含 //）、頁面錨點與 http(s) 網址，
 * 防止未預期連結協定注入 <a> 元素。
 */
export function toSafeHref(href: string): string {
  const trimmed = href.trim();
  if (ANCHOR_HREF_PATTERN.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/') && !trimmed.startsWith('//')) return trimmed;
  if (HTTP_URL_PATTERN.test(trimmed)) return trimmed;
  return '#';
}

export function formatCurrency(amount: number): string {
  return Number.isInteger(amount) ? `$${amount}` : `$${amount.toFixed(2)}`;
}

export type CountdownSnapshot = {
  readonly ready: boolean;
  readonly isExpired: boolean;
  readonly days: string;
  readonly hours: string;
  readonly minutes: string;
  readonly seconds: string;
};

const INITIAL_COUNTDOWN: CountdownSnapshot = {
  ready: false,
  isExpired: false,
  days: '--',
  hours: '--',
  minutes: '--',
  seconds: '--',
};

function padTwoDigits(value: number): string {
  return String(Math.max(0, value)).padStart(2, '0');
}

function calculateCountdown(endsAt: string): CountdownSnapshot {
  const targetMs = Date.parse(endsAt);
  if (Number.isNaN(targetMs)) {
    return { ready: true, isExpired: true, days: '00', hours: '00', minutes: '00', seconds: '00' };
  }

  const diffSeconds = Math.floor((targetMs - Date.now()) / 1000);
  if (diffSeconds <= 0) {
    return { ready: true, isExpired: true, days: '00', hours: '00', minutes: '00', seconds: '00' };
  }

  const days = Math.floor(diffSeconds / 86_400);
  const hours = Math.floor((diffSeconds % 86_400) / 3_600);
  const minutes = Math.floor((diffSeconds % 3_600) / 60);
  const seconds = diffSeconds % 60;

  return {
    ready: true,
    isExpired: false,
    days: padTwoDigits(days),
    hours: padTwoDigits(hours),
    minutes: padTwoDigits(minutes),
    seconds: padTwoDigits(seconds),
  };
}

/**
 * 供 Banner / FlashSale / CountdownTimer 共用的客戶端倒計時 Hook。
 * 首幀 SSR 與 Hydration 期間維持 `--` 佔位，mount 後立即計算並每秒更新，
 * 徹底避免前後端時間差造成 React Hydration Mismatch。
 */
export function useCountdown(endsAt: string | null): CountdownSnapshot {
  const [snapshot, setSnapshot] = useState<CountdownSnapshot>(INITIAL_COUNTDOWN);

  useEffect(() => {
    if (!endsAt) return;

    const sync = () => {
      setSnapshot(calculateCountdown(endsAt));
    };

    const initialTimer = setTimeout(sync, 0);
    const interval = setInterval(sync, 1000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [endsAt]);

  return endsAt ? snapshot : INITIAL_COUNTDOWN;
}

type SafeImageProps = {
  readonly src: string;
  readonly alt: string;
  readonly className?: string;
  readonly fallbackClassName?: string;
  readonly priority?: boolean;
};

/**
 * 支援任意 http(s) 圖片網址與載入失敗佔位降級的共用圖片組件。
 * 搭配 `unoptimized` 避免 AI 動態網址受限於靜態 domain 白名單。
 */
export function SafeImage({
  src,
  alt,
  className = 'object-cover',
  fallbackClassName = 'bg-zinc-100 text-zinc-400',
  priority = false,
}: SafeImageProps) {
  const [erroredSrc, setErroredSrc] = useState<string | null>(null);
  const validSrc = HTTP_URL_PATTERN.test(src.trim()) ? src.trim() : null;

  if (!validSrc || erroredSrc === validSrc) {
    return (
      <div
        role="img"
        aria-label={alt}
        className={`flex size-full items-center justify-center ${fallbackClassName}`}
      >
        <ImageOff className="size-5 opacity-60" aria-hidden />
      </div>
    );
  }

  return (
    <Image
      unoptimized
      fill
      src={validSrc}
      alt={alt}
      priority={priority}
      sizes="100vw"
      className={className}
      onError={() => setErroredSrc(validSrc)}
    />
  );
}
