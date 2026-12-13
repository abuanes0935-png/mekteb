import React from 'react';
import { Mail, Phone } from 'lucide-react';

interface BrandIconProps {
  className?: string;
}

export function WhatsAppBrandIcon({ className = 'size-11' }: BrandIconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-[#25D366] text-white shadow-soft ring-1 ring-black/10 ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="size-[60%] fill-current">
        <path d="M16.01 4.5C9.68 4.5 4.53 9.64 4.53 15.97c0 2.02.53 4 1.54 5.74L4.4 27.5l5.95-1.56a11.45 11.45 0 0 0 5.66 1.49h.01c6.33 0 11.48-5.14 11.48-11.47 0-3.06-1.19-5.94-3.36-8.11A11.4 11.4 0 0 0 16.01 4.5Zm6.68 16.29c-.28.79-1.64 1.52-2.26 1.61-.58.09-1.31.12-2.12-.13-.49-.16-1.12-.36-1.92-.71-3.38-1.46-5.58-4.88-5.75-5.1-.17-.23-1.37-1.82-1.37-3.48 0-1.66.87-2.47 1.18-2.81.31-.34.67-.42.9-.42.22 0 .45 0 .64.01.21.01.49-.08.76.58.28.68.95 2.34 1.04 2.51.08.17.14.37.03.59-.11.23-.17.37-.34.56-.17.2-.35.44-.5.59-.17.17-.34.35-.15.69.2.34.87 1.43 1.86 2.32 1.28 1.14 2.36 1.49 2.7 1.66.34.17.53.14.73-.08.2-.23.84-.98 1.07-1.32.22-.34.45-.28.76-.17.31.11 1.97.93 2.3 1.1.34.17.56.25.64.39.09.14.09.82-.19 1.61Z" />
      </svg>
    </span>
  );
}

export function ImoBrandIcon({ className = 'size-11' }: BrandIconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-gradient-to-br from-[#00A8FF] to-[#0078E8] text-white shadow-soft ring-1 ring-black/10 ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="size-[68%]" fill="none">
        <path
          d="M16 4.5C9.65 4.5 4.5 9.2 4.5 15c0 2.52.98 4.83 2.61 6.64-.26 1.79-.9 3.55-1.61 4.86 2.02-.22 4.1-.88 5.71-1.82 1.48.53 3.1.82 4.79.82 6.35 0 11.5-4.7 11.5-10.5S22.35 4.5 16 4.5Z"
          fill="white"
          fillOpacity="0.18"
          stroke="white"
          strokeWidth="1.6"
        />
        <text
          x="16"
          y="18.2"
          textAnchor="middle"
          fill="white"
          fontSize="8.8"
          fontWeight="800"
          fontFamily="ui-sans-serif, system-ui, sans-serif"
          letterSpacing="-0.3"
        >
          imo
        </text>
      </svg>
    </span>
  );
}

export function TelegramBrandIcon({ className = 'size-11' }: BrandIconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-[#229ED9] text-white shadow-soft ring-1 ring-black/10 ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="size-[58%] fill-current">
        <path d="M26.6 6.2 4.9 14.6c-1.48.59-1.47 1.42-.27 1.79l5.56 1.74 12.88-8.13c.61-.37 1.17-.17.71.24l-10.43 9.42-.39 5.75c.57 0 .82-.26 1.14-.57l2.74-2.66 5.69 4.2c1.05.58 1.8.28 2.06-.97l3.73-17.56c.38-1.53-.59-2.23-1.72-1.75Z" />
      </svg>
    </span>
  );
}

export function TikTokBrandIcon({ className = 'size-11' }: BrandIconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-[#0F0F14] text-white shadow-soft ring-1 ring-black/15 ${className}`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="size-[60%]">
        <path
          d="M21.8 10.7a5.9 5.9 0 0 1-3.5-1.15v7.58a5.4 5.4 0 1 1-4.65-5.35v2.92a2.58 2.58 0 1 0 1.82 2.46V5.5h2.83a5.88 5.88 0 0 0 5.38 5.2v2.84a8.6 8.6 0 0 1-1.88-.24Z"
          fill="#25F4EE"
          transform="translate(-1,-0.7)"
        />
        <path
          d="M21.8 10.7a5.9 5.9 0 0 1-3.5-1.15v7.58a5.4 5.4 0 1 1-4.65-5.35v2.92a2.58 2.58 0 1 0 1.82 2.46V5.5h2.83a5.88 5.88 0 0 0 5.38 5.2v2.84a8.6 8.6 0 0 1-1.88-.24Z"
          fill="#FE2C55"
          transform="translate(1,0.7)"
        />
        <path
          d="M21.8 10.7a5.9 5.9 0 0 1-3.5-1.15v7.58a5.4 5.4 0 1 1-4.65-5.35v2.92a2.58 2.58 0 1 0 1.82 2.46V5.5h2.83a5.88 5.88 0 0 0 5.38 5.2v2.84a8.6 8.6 0 0 1-1.88-.24Z"
          fill="#FFFFFF"
        />
      </svg>
    </span>
  );
}

export function PhoneBrandIcon({ className = 'size-11' }: BrandIconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-primary text-primary-foreground shadow-soft ring-1 ring-black/10 ${className}`}
      aria-hidden="true"
    >
      <Phone className="size-[52%]" />
    </span>
  );
}

export function EmailBrandIcon({ className = 'size-11' }: BrandIconProps) {
  return (
    <span
      className={`inline-flex shrink-0 items-center justify-center rounded-2xl bg-amber-600 text-white shadow-soft ring-1 ring-black/10 ${className}`}
      aria-hidden="true"
    >
      <Mail className="size-[52%]" />
    </span>
  );
}
