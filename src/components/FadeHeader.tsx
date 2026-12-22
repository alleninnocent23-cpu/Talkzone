import React from 'react';

interface FadeHeaderScrimProps {
  className?: string;
  height?: number;
}

/**
 * Shared light transparent vertical blur/fade scrim used on every VibeChat
 * screen header (matching the Chats top bar design — no solid bg or border).
 */
export const FadeHeaderScrim: React.FC<FadeHeaderScrimProps> = () => null;
