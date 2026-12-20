import React from 'react';

interface FadeHeaderScrimProps {
  className?: string;
  height?: number;
}

/**
 * Shared light transparent vertical blur/fade scrim used on every ChatHub
 * screen header (matching the Chats top bar design — no solid bg or border).
 */
export const FadeHeaderScrim: React.FC<FadeHeaderScrimProps> = ({
  className = '',
  height = 96,
}) => (
  <div
    aria-hidden="true"
    className={`pointer-events-none absolute top-0 left-0 right-0 z-10 liquid-glass-scrim ${className}`}
    style={{ height: `${height}px` }}
  />
);
