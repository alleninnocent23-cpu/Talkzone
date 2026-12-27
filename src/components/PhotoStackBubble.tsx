import React, { useMemo, useState } from 'react';
import { Reply, SmilePlus, X } from 'lucide-react';
import type { ChatMessage } from '../types';
import { LocalMedia } from './LocalMedia';
import { ReactionPickerPopup } from './ReactionBar';

interface StackMediaCardProps {
  msg: ChatMessage;
  className?: string;
  style?: React.CSSProperties;
  children?: React.ReactNode;
}

const StackMediaCard: React.FC<StackMediaCardProps> = ({ msg, className = '', style, children }) => {
  return (
    <div
      className={`overflow-hidden bg-[#181a19] border border-white/[0.16] shadow-[0_18px_40px_rgba(0,0,0,0.58)] ${className}`}
      style={style}
    >
      <LocalMedia
        mediaUrl={msg.mediaUrl || ''}
        mediaType={msg.type === 'video' ? 'video' : 'image'}
        fileName={msg.mediaName || msg.body}
        mime={msg.mediaMime}
        bare
      />
      {children}
    </div>
  );
};

interface PhotoStackBubbleProps {
  items: ChatMessage[];
  mine: boolean;
  meId: number;
  isReactionOpen?: boolean;
  onToggleReactionBar?: () => void;
  onCloseReactionBar?: () => void;
  onReact?: (msgId: number, emoji: string) => void;
  onReply?: (msg: ChatMessage) => void;
  onOpenStack: (items: ChatMessage[]) => void;
}

export const PhotoStackBubble: React.FC<PhotoStackBubbleProps> = ({
  items,
  mine,
  meId,
  isReactionOpen = false,
  onToggleReactionBar,
  onCloseReactionBar,
  onReact,
  onReply,
  onOpenStack,
}) => {
  const count = items.length;
  const front = items[0];
  const left = items[1];
  const right = items[2];
  const extraCount = count > 3 ? count - 3 : 0;

  // Aggregate real reaction counts across every photo/video in the stack
  const { reactions, anchorMyEmojis } = useMemo(() => {
    const counts = new Map<string, { total: number; mine: boolean; targetMsgId: number }>();
    const mySet = new Set<string>();
    for (const m of items) {
      if (Array.isArray(m.reactions)) {
        for (const r of m.reactions) {
          const prev = counts.get(r.emoji);
          const reactedByMe = Array.isArray(r.userIds) && r.userIds.includes(meId);
          if (reactedByMe && m.id === front.id) mySet.add(r.emoji);
          counts.set(r.emoji, {
            total: (prev?.total || 0) + (Number(r.count) || r.userIds?.length || 1),
            mine: Boolean(prev?.mine || reactedByMe),
            targetMsgId: prev?.targetMsgId || m.id,
          });
        }
      }
    }
    return {
      reactions: Array.from(counts.entries()),
      anchorMyEmojis: mySet,
    };
  }, [items, meId, front.id]);

  return (
    <div
      className={`relative flex flex-col ${mine ? 'items-end' : 'items-start'} pt-1 pb-2 ${
        isReactionOpen ? 'z-[60]' : ''
      }`}
    >
      {/* Floating full reaction bar popup (long-press or SmilePlus tap) */}
      {isReactionOpen && onReact && (
        <ReactionPickerPopup
          activeEmojis={anchorMyEmojis}
          positionClass="bottom-full mb-2 origin-bottom"
          alignClass={mine ? 'right-0' : 'left-0'}
          onSelect={(em) => {
            onCloseReactionBar?.();
            onReact(front.id, em);
          }}
          onReply={
            onReply
              ? () => {
                  onCloseReactionBar?.();
                  onReply(front);
                }
              : undefined
          }
        />
      )}

      <div className={`relative flex items-center gap-2 ${mine ? 'flex-row-reverse' : 'flex-row'}`}>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            onOpenStack(items);
          }}
          aria-label={`View ${count} photos and videos`}
          className={`relative block cursor-pointer transition-transform duration-200 hover:scale-[1.02] active:scale-[0.98] focus:outline-none ${
            count === 2 ? 'w-[228px] h-[204px]' : 'w-[274px] h-[212px]'
          }`}
        >
          {count === 2 && left ? (
            <>
              <StackMediaCard
                msg={left}
                className="absolute left-2 top-3 w-[138px] h-[182px] rounded-[20px]"
                style={{ transform: 'rotate(-7deg)' }}
              />
              <StackMediaCard
                msg={front}
                className="absolute right-2 top-0.5 z-10 w-[148px] h-[196px] rounded-[22px]"
                style={{ transform: 'rotate(3deg)' }}
              />
            </>
          ) : (
            <>
              {left && (
                <StackMediaCard
                  msg={left}
                  className="absolute left-1 top-4 w-[124px] h-[170px] rounded-[20px] opacity-95"
                  style={{ transform: 'rotate(-8deg)' }}
                />
              )}
              {right && (
                <StackMediaCard
                  msg={right}
                  className="absolute right-1 top-4 w-[124px] h-[170px] rounded-[20px] opacity-95"
                  style={{ transform: 'rotate(8deg)' }}
                />
              )}
              <StackMediaCard
                msg={front}
                className="absolute left-1/2 -translate-x-1/2 top-0 z-10 w-[148px] h-[200px] rounded-[22px]"
              >
                {extraCount > 0 && (
                  <div className="pointer-events-none absolute bottom-3 left-1/2 -translate-x-1/2 px-3.5 py-1 rounded-full bg-black/52 backdrop-blur-md border border-white/18 text-white text-[12.5px] font-semibold whitespace-nowrap shadow-lg">
                    +{extraCount} photo{extraCount === 1 ? '' : 's'}
                  </div>
                )}
              </StackMediaCard>
            </>
          )}
        </button>

        {/* Quick floating React + Reply side buttons */}
        {(onToggleReactionBar || onReply) && front.id > 0 && (
          <div className="flex flex-col gap-1.5 shrink-0">
            {onToggleReactionBar && (
              <button
                type="button"
                data-chat-popup="true"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleReactionBar();
                }}
                aria-label="React to photos"
                className={`w-8 h-8 rounded-full border backdrop-blur-md flex items-center justify-center transition-all active:scale-90 ${
                  isReactionOpen
                    ? 'bg-[#25d366]/25 border-[#25d366]/60 text-[#6ef7a2]'
                    : 'bg-white/[0.08] hover:bg-white/[0.15] border-white/[0.12] text-zinc-200'
                }`}
              >
                <SmilePlus className="w-4 h-4" />
              </button>
            )}
            {onReply && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onReply(front);
                }}
                aria-label="Reply to photos"
                className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.15] border border-white/[0.12] backdrop-blur-md text-zinc-200 flex items-center justify-center transition-all active:scale-90"
              >
                <Reply className="w-4 h-4" />
              </button>
            )}
          </div>
        )}
      </div>

      {/* Interactive Reaction Pills */}
      {reactions.length > 0 && (
        <div
          className={`relative z-20 -mt-4 flex flex-wrap items-center gap-1.5 ${
            mine ? 'mr-12' : 'ml-3'
          }`}
        >
          {reactions.slice(0, 6).map(([emoji, info]) => (
            <button
              key={emoji}
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onReact?.(front.id, emoji);
              }}
              aria-label={`Toggle ${emoji} reaction`}
              className={`anim-reaction-pop inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full backdrop-blur-md border text-[12px] shadow-lg transition-transform active:scale-90 hover:scale-105 ${
                info.mine
                  ? 'tz-reaction-active text-white'
                  : 'bg-[#1a1c1b]/88 border-white/[0.14] text-white'
              }`}
            >
              <span>{emoji}</span>
              <span className="tabular-nums font-medium">{info.total}</span>
            </button>
          ))}
        </div>
      )}
    </div>
  );
};

interface PhotoStackModalProps {
  items: ChatMessage[];
  meId: number;
  onClose: () => void;
  onOpenViewer?: (resolvedUrl: string, type: 'image' | 'video', fileName?: string) => void;
  onOpenItem?: (msg: ChatMessage) => void;
  onReact?: (msgId: number, emoji: string) => void;
  onReply?: (msg: ChatMessage) => void;
}

const StackGridItem: React.FC<{
  msg: ChatMessage;
  meId: number;
  onOpenViewer?: (resolvedUrl: string, type: 'image' | 'video', fileName?: string) => void;
  onOpen?: () => void;
  onOpenReactPicker?: () => void;
  onReact?: (msgId: number, emoji: string) => void;
  onReply?: (msg: ChatMessage) => void;
}> = ({ msg, meId, onOpenViewer, onOpen, onOpenReactPicker, onReact, onReply }) => {
  const caption =
    typeof msg.metadata?.['caption'] === 'string' ? msg.metadata['caption'].trim() : '';

  return (
    <div className="flex flex-col gap-1.5">
      <div
        onClick={!onOpenViewer ? onOpen : undefined}
        className="relative aspect-[3/4] rounded-[20px] overflow-hidden bg-[#181a19] border border-white/[0.12] active:scale-[0.985] transition-transform cursor-pointer"
      >
        <LocalMedia
          mediaUrl={msg.mediaUrl || ''}
          mediaType={msg.type === 'video' ? 'video' : 'image'}
          fileName={msg.mediaName || msg.body}
          mime={msg.mediaMime}
          onOpenViewer={onOpenViewer}
          bare
        />

        {/* Top-right floating React & Reply actions for each item */}
        {(onOpenReactPicker || onReply) && msg.id > 0 && (
          <div className="absolute top-2 right-2 z-10 flex items-center gap-1">
            {onOpenReactPicker && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onOpenReactPicker();
                }}
                aria-label="React"
                className="w-7 h-7 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 backdrop-blur-md text-white flex items-center justify-center active:scale-90 transition-all"
              >
                <SmilePlus className="w-3.5 h-3.5" />
              </button>
            )}
            {onReply && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onReply(msg);
                }}
                aria-label="Reply"
                className="w-7 h-7 rounded-full bg-black/55 hover:bg-black/75 border border-white/20 backdrop-blur-md text-white flex items-center justify-center active:scale-90 transition-all"
              >
                <Reply className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        )}

        {caption && (
          <div className="pointer-events-none absolute inset-x-0 bottom-0 bg-gradient-to-t from-black/80 via-black/45 to-transparent px-2.5 pt-5 pb-2">
            <p className="text-[11.5px] leading-snug text-white line-clamp-2">{caption}</p>
          </div>
        )}
      </div>

      {/* Per-item interactive reaction badges */}
      {msg.reactions && msg.reactions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1 px-0.5">
          {msg.reactions.map((r) => {
            const active = Array.isArray(r.userIds) && r.userIds.includes(meId);
            return (
              <button
                key={r.emoji}
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onReact?.(msg.id, r.emoji);
                }}
                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] border active:scale-90 transition-transform ${
                  active
                    ? 'tz-reaction-active text-white'
                    : 'bg-white/[0.08] border-white/[0.12] text-zinc-200'
                }`}
              >
                <span>{r.emoji}</span>
                <span className="tabular-nums font-medium">{r.count}</span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
};

export const PhotoStackModal: React.FC<PhotoStackModalProps> = ({
  items,
  meId,
  onClose,
  onOpenViewer,
  onOpenItem,
  onReact,
  onReply,
}) => {
  const [reactingItemId, setReactingItemId] = useState<number | null>(null);
  const reactingMsg = useMemo(
    () => (reactingItemId ? items.find((m) => m.id === reactingItemId) || null : null),
    [items, reactingItemId]
  );
  const reactingMyEmojis = useMemo(() => {
    const s = new Set<string>();
    if (reactingMsg?.reactions) {
      for (const r of reactingMsg.reactions) {
        if (Array.isArray(r.userIds) && r.userIds.includes(meId)) s.add(r.emoji);
      }
    }
    return s;
  }, [reactingMsg, meId]);

  return (
    <div
      className="fixed inset-0 z-[95] bg-black/85 backdrop-blur-xl flex flex-col"
      onClick={() => {
        if (reactingItemId !== null) setReactingItemId(null);
        else onClose();
      }}
    >
      <div
        className="flex items-center justify-between px-4 pt-5 pb-3 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        <div>
          <h3 className="text-[17px] font-semibold text-white">
            {items.length} photos & videos
          </h3>
          <p className="text-[11.5px] text-zinc-400">
            Tap to view full screen · react or reply to any item
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Close gallery"
          className="w-9 h-9 rounded-full bg-white/[0.1] hover:bg-white/[0.16] flex items-center justify-center text-white"
        >
          <X className="w-4.5 h-4.5" />
        </button>
      </div>

      <div
        className="flex-1 overflow-y-auto px-4 pb-8 no-scrollbar"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="grid grid-cols-2 gap-3 max-w-[520px] mx-auto">
          {items.map((m) => (
            <StackGridItem
              key={m.id}
              msg={m}
              meId={meId}
              onOpenViewer={onOpenViewer}
              onOpen={onOpenItem ? () => onOpenItem(m) : undefined}
              onOpenReactPicker={
                onReact
                  ? () => setReactingItemId((cur) => (cur === m.id ? null : m.id))
                  : undefined
              }
              onReact={onReact}
              onReply={
                onReply
                  ? (target) => {
                      onClose();
                      onReply(target);
                    }
                  : undefined
              }
            />
          ))}
        </div>
      </div>

      {/* Bottom reaction picker sheet inside gallery for the selected item */}
      {reactingMsg && onReact && (
        <div
          className="shrink-0 px-4 pb-6 pt-2 flex justify-center"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="w-full max-w-[360px]">
            <ReactionPickerPopup
              inline
              activeEmojis={reactingMyEmojis}
              onSelect={(em) => {
                onReact(reactingMsg.id, em);
                setReactingItemId(null);
              }}
              onReply={
                onReply
                  ? () => {
                      const target = reactingMsg;
                      setReactingItemId(null);
                      onClose();
                      onReply(target);
                    }
                  : undefined
              }
            />
          </div>
        </div>
      )}
    </div>
  );
};
