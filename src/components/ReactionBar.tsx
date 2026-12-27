import React, { useState } from 'react';
import { Plus, Reply, X } from 'lucide-react';

export const QUICK_REACTION_EMOJIS = ['👍', '❤️', '😂', '😮', '😢', '🙏', '🔥', '🎉'];

export const ALL_REACTION_EMOJIS = [
  '👍', '👎', '❤️', '🧡', '💛', '💚', '💙', '💜',
  '🖤', '🤍', '💔', '❤️‍🔥', '💖', '💕', '😍', '🥰',
  '😘', '😂', '🤣', '😊', '😁', '😆', '🥹', '😭',
  '😢', '😮', '😲', '🤯', '😱', '🤔', '🤨', '😎',
  '🥳', '🤩', '😇', '😴', '🙏', '👏', '🙌', '🤝',
  '💪', '✌️', '👌', '🫡', '🫶', '🔥', '💯', '⭐',
  '✨', '🎉', '🎊', '🎯', '🚀', '👀', '💀', '✅',
];

interface ReactionPickerPopupProps {
  onSelect: (emoji: string) => void;
  onReply?: () => void;
  activeEmojis?: Set<string>;
  extraEmojis?: string[];
  positionClass?: string;
  alignClass?: string;
  /** Render inline inside a modal/sheet without absolute positioning */
  inline?: boolean;
}

export const ReactionPickerPopup: React.FC<ReactionPickerPopupProps> = ({
  onSelect,
  onReply,
  activeEmojis,
  extraEmojis = [],
  positionClass = 'bottom-full mb-2 origin-bottom',
  alignClass = 'left-0',
  inline = false,
}) => {
  const [expanded, setExpanded] = useState(false);

  const uniqueExtra = extraEmojis.filter((e) => e && !ALL_REACTION_EMOJIS.includes(e));
  const quickPool = uniqueExtra.length > 0
    ? [...uniqueExtra.slice(0, 2), ...QUICK_REACTION_EMOJIS].slice(0, 6)
    : QUICK_REACTION_EMOJIS.slice(0, 6);

  const shellClass = inline
    ? 'liquid-glass-menu rounded-3xl p-2 shadow-[0_18px_46px_rgba(0,0,0,0.75)] border border-white/[0.14]'
    : `anim-pop-in liquid-glass-menu absolute z-[70] ${positionClass} ${alignClass} ${
        expanded ? 'rounded-3xl p-2 w-[276px]' : 'rounded-full px-2 py-1.5'
      } shadow-[0_18px_46px_rgba(0,0,0,0.75)] border border-white/[0.14]`;

  return (
    <div
      data-chat-popup="true"
      onClick={(e) => e.stopPropagation()}
      className={shellClass}
    >
      <div className="flex items-center justify-between gap-1">
        <div className="flex items-center gap-0.5">
          {quickPool.map((em) => {
            const isActive = Boolean(activeEmojis?.has(em));
            const isUnlockedSpecial = uniqueExtra.includes(em);
            return (
              <button
                key={em}
                type="button"
                onClick={() => onSelect(em)}
                aria-label={`React ${em}`}
                className={`w-8 h-8 rounded-full flex items-center justify-center text-[19px] hover:scale-125 active:scale-90 transition-transform ${
                  isActive
                    ? 'bg-[#25d366]/25 ring-1 ring-[#25d366]/60'
                    : isUnlockedSpecial
                    ? 'bg-amber-500/15 ring-1 ring-amber-400/35 hover:bg-amber-500/25'
                    : 'hover:bg-white/[0.08]'
                }`}
              >
                {em}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-1 shrink-0 pl-0.5">
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            aria-label={expanded ? 'Show fewer reactions' : 'All reactions'}
            className={`w-7 h-7 rounded-full flex items-center justify-center transition-colors ${
              expanded
                ? 'bg-white/[0.18] text-white'
                : 'bg-white/[0.1] hover:bg-white/[0.18] text-zinc-200'
            }`}
          >
            {expanded ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5" />}
          </button>

          {onReply && (
            <button
              type="button"
              onClick={onReply}
              aria-label="Reply"
              title="Reply"
              className="w-7 h-7 rounded-full bg-[#25d366]/18 hover:bg-[#25d366]/28 border border-[#25d366]/35 text-[#6ef7a2] flex items-center justify-center transition-colors"
            >
              <Reply className="w-3.5 h-3.5" />
            </button>
          )}
        </div>
      </div>

      {expanded && (
        <div className="mt-2 pt-2 border-t border-white/[0.08] max-h-44 overflow-y-auto no-scrollbar space-y-2">
          {extraEmojis.length > 0 && (
            <div>
              <p className="text-[10px] font-semibold uppercase tracking-wider text-amber-300 px-1 mb-1">
                Animated & Store Reactions
              </p>
              <div className="grid grid-cols-7 gap-1">
                {extraEmojis.map((em) => {
                  const isActive = Boolean(activeEmojis?.has(em));
                  return (
                    <button
                      key={`extra-${em}`}
                      type="button"
                      onClick={() => onSelect(em)}
                      aria-label={`React ${em}`}
                      className={`h-8 rounded-xl flex items-center justify-center text-[19px] hover:scale-125 active:scale-90 transition-transform animate-pulse ${
                        isActive
                          ? 'bg-[#25d366]/25 ring-1 ring-[#25d366]/60'
                          : 'bg-amber-500/12 border border-amber-400/25 hover:bg-amber-500/20'
                      }`}
                    >
                      {em}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
          <div className="grid grid-cols-7 gap-1">
            {ALL_REACTION_EMOJIS.map((em) => {
              const isActive = Boolean(activeEmojis?.has(em));
              return (
                <button
                  key={em}
                  type="button"
                  onClick={() => onSelect(em)}
                  aria-label={`React ${em}`}
                  className={`h-8 rounded-xl flex items-center justify-center text-[19px] hover:scale-125 active:scale-90 transition-transform ${
                    isActive
                      ? 'bg-[#25d366]/25 ring-1 ring-[#25d366]/60'
                      : 'hover:bg-white/[0.08]'
                  }`}
                >
                  {em}
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
};
