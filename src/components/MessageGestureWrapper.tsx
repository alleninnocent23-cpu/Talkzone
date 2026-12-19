import React, { useRef, useState } from 'react';
import { Reply } from 'lucide-react';

interface MessageGestureWrapperProps {
  mine: boolean;
  disabled?: boolean;
  onTapMenu: () => void;
  onLongPressEmoji: () => void;
  onSwipeReply: () => void;
  children: React.ReactNode;
}

const LONG_PRESS_MS = 420;
const DRAG_CANCEL_PX = 10;
const SWIPE_REPLY_PX = 52;
const MAX_DRAG_PX = 82;

/**
 * Adds three intuitive message gestures without conflicting with inner buttons:
 * - Tap anywhere on bubble -> toggle mini action menu
 * - Hold / long-press -> open emoji reaction popup
 * - Pull / swipe horizontally -> auto-reply to this message
 */
export const MessageGestureWrapper: React.FC<MessageGestureWrapperProps> = ({
  mine,
  disabled = false,
  onTapMenu,
  onLongPressEmoji,
  onSwipeReply,
  children,
}) => {
  const [offsetX, setOffsetX] = useState(0);
  const [dragging, setDragging] = useState(false);

  const startRef = useRef<{ x: number; y: number; active: boolean; moved: boolean } | null>(null);
  const longPressTimerRef = useRef<number | null>(null);
  const longPressFiredRef = useRef(false);
  const ignoreInteractiveRef = useRef(false);

  const clearTimer = () => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current);
      longPressTimerRef.current = null;
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (disabled || e.button !== 0) return;
    const target = e.target as HTMLElement | null;
    const isInteractive = Boolean(target?.closest('button, a, audio, input, select, textarea'));
    ignoreInteractiveRef.current = isInteractive;
    longPressFiredRef.current = false;

    startRef.current = { x: e.clientX, y: e.clientY, active: true, moved: false };

    if (!isInteractive) {
      clearTimer();
      longPressTimerRef.current = window.setTimeout(() => {
        if (startRef.current?.active && !startRef.current.moved) {
          longPressFiredRef.current = true;
          try {
            navigator.vibrate?.(16);
          } catch {
            // ignore vibration API errors
          }
          onLongPressEmoji();
        }
      }, LONG_PRESS_MS);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const st = startRef.current;
    if (!st?.active) return;

    const dx = e.clientX - st.x;
    const dy = e.clientY - st.y;

    if (!st.moved && (Math.abs(dx) > DRAG_CANCEL_PX || Math.abs(dy) > DRAG_CANCEL_PX)) {
      st.moved = true;
      clearTimer();
    }

    // Only activate horizontal pull when horizontal drag dominates vertical scroll
    if (Math.abs(dx) > 12 && Math.abs(dx) > Math.abs(dy) * 1.25) {
      // Allow pulling right on incoming or left on outgoing (or gentle either way)
      const clamped = Math.max(-MAX_DRAG_PX, Math.min(MAX_DRAG_PX, dx));
      setDragging(true);
      setOffsetX(clamped);
    }
  };

  const finishGesture = () => {
    clearTimer();
    const st = startRef.current;
    startRef.current = null;
    if (!st) return;

    const finalOffset = offsetX;
    setDragging(false);
    setOffsetX(0);

    if (Math.abs(finalOffset) >= SWIPE_REPLY_PX) {
      try {
        navigator.vibrate?.(12);
      } catch {
        // ignore
      }
      onSwipeReply();
      return;
    }

    if (!st.moved && !longPressFiredRef.current && !ignoreInteractiveRef.current) {
      onTapMenu();
    }
  };

  const progress = Math.min(1, Math.abs(offsetX) / SWIPE_REPLY_PX);

  return (
    <div
      className={`relative flex items-center w-full ${mine ? 'justify-end' : 'justify-start'}`}
      style={{ touchAction: 'pan-y' }}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={finishGesture}
      onPointerCancel={finishGesture}
      onPointerLeave={finishGesture}
      onContextMenu={(e) => {
        if (!disabled) {
          e.preventDefault();
          onLongPressEmoji();
        }
      }}
    >
      {/* Reply indicator badge revealed while pulling sideways */}
      {Math.abs(offsetX) > 6 && (
        <div
          className={`pointer-events-none absolute top-1/2 -translate-y-1/2 w-8 h-8 rounded-full flex items-center justify-center border border-white/20 backdrop-blur-md transition-colors ${
            offsetX > 0 ? 'left-2' : 'right-2'
          } ${progress >= 1 ? 'bg-[#25d366] text-[#08120a]' : 'bg-black/45 text-white'}`}
          style={{
            opacity: progress,
            transform: `translateY(-50%) scale(${0.65 + 0.35 * progress})`,
          }}
        >
          <Reply className="w-4 h-4" />
        </div>
      )}

      <div
        className={`flex flex-col ${mine ? 'items-end' : 'items-start'} max-w-[84%] will-change-transform`}
        style={{
          transform: offsetX !== 0 ? `translate3d(${offsetX}px, 0, 0)` : undefined,
          transition: dragging ? 'none' : 'transform 220ms cubic-bezier(0.22, 1, 0.36, 1)',
        }}
      >
        {children}
      </div>
    </div>
  );
};
