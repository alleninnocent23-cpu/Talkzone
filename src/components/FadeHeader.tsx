import React from 'react';

interface FadeHeaderScrimProps {
  className?: string;
  height?: number;
}

/**
 * Shared light transparent vertical blur/fade scrim used on every TalkZone
 * screen header (matching the Chats top bar design — no solid bg or border).
 */
export const FadeHeaderScrim: React.FC<FadeHeaderScrimProps> = ({
  className = '',
  height = 96,
}) => (
  <div
    aria-hidden="true"
    className={`pointer-events-none absolute top-0 left-0 right-0 z-10 ${className}`}
    style={{
      height: `${height}px`,
      background:
        'linear-gradient(180deg, rgba(12,13,12,0.46) 0%, rgba(12,13,12,0.2) 52%, rgba(12,13,12,0) 100%)',
      backdropFilter: 'blur(8px)',
      WebkitBackdropFilter: 'blur(8px)',
      maskImage:
        'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.45) 55%, rgba(0,0,0,0) 100%)',
      WebkitMaskImage:
        'linear-gradient(180deg, rgba(0,0,0,1) 0%, rgba(0,0,0,0.45) 55%, rgba(0,0,0,0) 100%)',
    }}
  />
);
