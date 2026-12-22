import React, { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Film,
  HardDrive,
  Image as ImageIcon,
  Loader2,
  Mic,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ConversationSummary } from '../types';
import {
  clearDeviceMedia,
  deleteDeviceMediaBatch,
  extractLocalMediaId,
  formatBytes,
  isLocalMediaRef,
  listAllDeviceMedia,
  pruneExpiredDeviceMedia,
} from '../lib/deviceMedia';
import { loadCachedMessagesAsync } from '../lib/offlineCache';
import { Avatar } from './Avatar';

interface StorageManagerModalProps {
  uid: string;
  conversations: ConversationSummary[];
  onChanged: () => void;
  onClose: () => void;
  onNotify: (msg: string) => void;
}

interface ChatStorageRow {
  conv: ConversationSummary;
  mediaIds: string[];
  totalBytes: number;
  itemCount: number;
}

export const StorageManagerModal: React.FC<StorageManagerModalProps> = ({
  uid,
  conversations,
  onChanged,
  onClose,
  onNotify,
}) => {
  const [loading, setLoading] = useState(true);
  const [clearingId, setClearingId] = useState<string | null>(null);
  const [totalBytes, setTotalBytes] = useState(0);
  const [breakdown, setBreakdown] = useState({
    photos: 0,
    videos: 0,
    audio: 0,
    statuses: 0,
    stickers: 0,
    other: 0,
  });
  const [chatRows, setChatRows] = useState<ChatStorageRow[]>([]);

  const scan = useCallback(async () => {
    setLoading(true);
    try {
      const items = await listAllDeviceMedia();
      const byId = new Map(items.map((it) => [it.mediaId, it]));
      let photos = 0;
      let videos = 0;
      let audio = 0;
      let statuses = 0;
      let stickers = 0;
      let other = 0;
      let total = 0;

      for (const it of items) {
        total += it.size;
        if (it.mediaId.startsWith('sts-')) statuses += it.size;
        else if (it.mediaId.startsWith('stk-')) stickers += it.size;
        else if (it.mime.startsWith('video/')) videos += it.size;
        else if (it.mime.startsWith('audio/')) audio += it.size;
        else if (it.mime.startsWith('image/')) photos += it.size;
        else other += it.size;
      }

      const rows: ChatStorageRow[] = [];
      for (const conv of conversations) {
        const msgs = await loadCachedMessagesAsync(uid, conv.id);
        const ids = new Set<string>();
        let bytes = 0;
        for (const m of msgs) {
          if (m.mediaUrl && isLocalMediaRef(m.mediaUrl)) {
            const id = extractLocalMediaId(m.mediaUrl);
            const rec = byId.get(id);
            if (rec && !ids.has(id)) {
              ids.add(id);
              bytes += rec.size;
            }
          }
        }
        if (ids.size > 0) {
          rows.push({
            conv,
            mediaIds: Array.from(ids),
            totalBytes: bytes,
            itemCount: ids.size,
          });
        }
      }
      rows.sort((a, b) => b.totalBytes - a.totalBytes);

      setTotalBytes(total);
      setBreakdown({ photos, videos, audio, statuses, stickers, other });
      setChatRows(rows);
    } finally {
      setLoading(false);
    }
  }, [uid, conversations]);

  useEffect(() => {
    void scan();
  }, [scan]);

  const handleClearChatMedia = async (row: ChatStorageRow) => {
    setClearingId(`chat-${row.conv.id}`);
    try {
      await deleteDeviceMediaBatch(row.mediaIds);
      onNotify(`Cleared ${formatBytes(row.totalBytes)} from ${row.conv.name}`);
      await scan();
      onChanged();
    } finally {
      setClearingId(null);
    }
  };

  const handlePruneStatuses = async () => {
    setClearingId('statuses');
    try {
      const removed = await pruneExpiredDeviceMedia();
      onNotify(
        removed > 0
          ? `Removed ${removed} expired status file${removed === 1 ? '' : 's'}`
          : 'No expired status files found'
      );
      await scan();
      onChanged();
    } finally {
      setClearingId(null);
    }
  };

  const handleClearAll = async () => {
    setClearingId('all');
    try {
      await clearDeviceMedia(false);
      onNotify('Cleared all saved chat & status media on this phone');
      await scan();
      onChanged();
    } finally {
      setClearingId(null);
    }
  };

  const pct = (n: number) => (totalBytes > 0 ? Math.max(2, (n / totalBytes) * 100) : 0);

  return createPortal(
    <div className="fixed inset-0 z-[180] flex items-center justify-center p-4 bg-black/75 backdrop-blur-md">
      <div className="w-full max-w-[400px] max-h-[88vh] flex flex-col rounded-[28px] bg-[#161817] border border-white/[0.1] shadow-2xl text-white overflow-hidden">
        <div className="flex items-center justify-between px-5 pt-5 pb-3 border-b border-white/[0.06]">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 text-[#25d366] flex items-center justify-center">
              <HardDrive className="w-4.5 h-4.5" />
            </div>
            <div>
              <h3 className="text-[16px] font-bold">Storage Manager</h3>
              <p className="text-[11.5px] text-zinc-400">
                {loading ? 'Scanning phone storage…' : `${formatBytes(totalBytes)} saved on this device`}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-zinc-300"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {loading ? (
            <div className="flex flex-col items-center justify-center py-12 gap-2 text-zinc-400 text-[13px]">
              <Loader2 className="w-6 h-6 animate-spin text-[#25d366]" />
              Calculating device media usage…
            </div>
          ) : (
            <>
              {/* Visual breakdown bar */}
              <div className="rounded-2xl bg-white/[0.04] border border-white/[0.07] p-4 space-y-3">
                <div className="flex items-baseline justify-between">
                  <span className="text-[22px] font-bold">{formatBytes(totalBytes)}</span>
                  <span className="text-[11.5px] text-zinc-400">On-device only</span>
                </div>
                <div className="w-full h-3 rounded-full bg-white/[0.08] overflow-hidden flex gap-[2px]">
                  {breakdown.photos > 0 && (
                    <div className="h-full bg-[#25d366]" style={{ width: `${pct(breakdown.photos)}%` }} />
                  )}
                  {breakdown.videos > 0 && (
                    <div className="h-full bg-sky-400" style={{ width: `${pct(breakdown.videos)}%` }} />
                  )}
                  {breakdown.audio > 0 && (
                    <div className="h-full bg-amber-400" style={{ width: `${pct(breakdown.audio)}%` }} />
                  )}
                  {breakdown.statuses > 0 && (
                    <div className="h-full bg-purple-400" style={{ width: `${pct(breakdown.statuses)}%` }} />
                  )}
                  {breakdown.stickers > 0 && (
                    <div className="h-full bg-pink-400" style={{ width: `${pct(breakdown.stickers)}%` }} />
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2 text-[11.5px] text-zinc-300">
                  <span className="inline-flex items-center gap-1.5">
                    <ImageIcon className="w-3.5 h-3.5 text-[#25d366]" /> Photos: {formatBytes(breakdown.photos)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Film className="w-3.5 h-3.5 text-sky-400" /> Videos: {formatBytes(breakdown.videos)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Mic className="w-3.5 h-3.5 text-amber-400" /> Voice: {formatBytes(breakdown.audio)}
                  </span>
                  <span className="inline-flex items-center gap-1.5">
                    <Sparkles className="w-3.5 h-3.5 text-purple-400" /> Statuses: {formatBytes(breakdown.statuses)}
                  </span>
                </div>
              </div>

              {/* Per-chat breakdown */}
              <div className="space-y-2">
                <p className="text-[11px] uppercase tracking-wider font-semibold text-zinc-400 px-1">
                  Largest Chats
                </p>
                {chatRows.length === 0 ? (
                  <p className="text-[12.5px] text-zinc-500 px-1 py-4 text-center">
                    No chat media saved on this device yet.
                  </p>
                ) : (
                  chatRows.map((row) => (
                    <div
                      key={row.conv.id}
                      className="flex items-center gap-3 rounded-2xl bg-white/[0.04] border border-white/[0.06] px-3 py-2.5"
                    >
                      <Avatar name={row.conv.name} src={row.conv.avatarUrl || undefined} size="sm" />
                      <div className="flex-1 min-w-0">
                        <p className="text-[13.5px] font-medium truncate">{row.conv.name}</p>
                        <p className="text-[11px] text-zinc-400">
                          {row.itemCount} file{row.itemCount === 1 ? '' : 's'} · {formatBytes(row.totalBytes)}
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={clearingId === `chat-${row.conv.id}`}
                        onClick={() => void handleClearChatMedia(row)}
                        className="px-3 h-8 rounded-full bg-red-500/15 hover:bg-red-500/25 text-red-300 text-[11.5px] font-medium flex items-center gap-1 disabled:opacity-45"
                      >
                        {clearingId === `chat-${row.conv.id}` ? (
                          <Loader2 className="w-3 h-3 animate-spin" />
                        ) : (
                          <Trash2 className="w-3 h-3" />
                        )}
                        Clear
                      </button>
                    </div>
                  ))
                )}
              </div>
            </>
          )}
        </div>

        <div className="p-4 border-t border-white/[0.06] grid grid-cols-2 gap-2">
          <button
            type="button"
            disabled={clearingId !== null}
            onClick={() => void handlePruneStatuses()}
            className="h-10 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-semibold disabled:opacity-45"
          >
            Prune statuses
          </button>
          <button
            type="button"
            disabled={clearingId !== null || totalBytes === 0}
            onClick={() => void handleClearAll()}
            className="h-10 rounded-full bg-red-500/20 hover:bg-red-500/30 text-red-200 text-[12px] font-semibold disabled:opacity-45"
          >
            Clear all media
          </button>
        </div>
      </div>
    </div>,
    document.body
  );
};
