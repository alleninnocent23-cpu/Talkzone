import React, { useEffect, useState } from 'react';
import {
  BarChart3,
  Crown,
  Loader2,
  Lock,
  MessageSquare,
  PhoneCall,
  Star,
  Users,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { isTierAtLeast } from '../lib/monetizationCatalog';
import type { AccountInsightsData, DbUser } from '../types';

interface ProInsightsModalProps {
  open: boolean;
  me: DbUser;
  refreshToken?: number;
  onClose: () => void;
  onOpenSubscriptions: () => void;
}

export const ProInsightsModal: React.FC<ProInsightsModalProps> = ({
  open,
  me,
  refreshToken = 0,
  onClose,
  onOpenSubscriptions,
}) => {
  const [data, setData] = useState<AccountInsightsData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const isPro = isTierAtLeast(me.subscriptionTier, 'pro');

  useEffect(() => {
    if (!open || !isPro) {
      setData(null);
      return;
    }
    setLoading(true);
    setError(null);
    api
      .getAccountInsights()
      .then((res) => setData(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Unable to load insights'))
      .finally(() => setLoading(false));
  }, [open, isPro, refreshToken]);

  if (!open) return null;

  const maxDaily = Math.max(1, ...(data?.dailyActivity.map((d) => d.count) ?? [1]));

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-2xl bg-[#0e100f] border border-white/10 rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[90vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400">
              <BarChart3 className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-[16px] font-semibold">Pro Account Insights</h2>
              <p className="text-[12px] text-white/55">14-day messaging cadence & community engagement</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-white/10 text-white/70 hover:text-white"
            aria-label="Close insights"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {!isPro ? (
            <div className="rounded-2xl bg-amber-500/[0.08] border border-amber-500/30 p-6 text-center space-y-4">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/20 flex items-center justify-center mx-auto text-amber-400">
                <Lock className="w-6 h-6" />
              </div>
              <div>
                <h3 className="text-[16px] font-bold text-white">VibeChat Pro Exclusive</h3>
                <p className="text-[13px] text-white/70 mt-1 max-w-md mx-auto">
                  Upgrade to VibeChat Pro (₦1,000/month) to unlock deep messaging metrics, top chat
                  breakdowns, and group engagement tools.
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenSubscriptions();
                }}
                className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-amber-400 text-black font-semibold text-[13px] whitespace-nowrap"
              >
                <Crown className="w-4 h-4" />
                <span>Upgrade to VibeChat Pro</span>
              </button>
            </div>
          ) : loading ? (
            <div className="py-14 flex items-center justify-center gap-2 text-white/60 text-[13px]">
              <Loader2 className="w-4 h-4 animate-spin text-amber-400" />
              <span>Computing account analytics...</span>
            </div>
          ) : error ? (
            <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-4 text-[13px] text-red-200">
              {error}
            </div>
          ) : data ? (
            <>
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-white/55">
                    <MessageSquare className="w-3.5 h-3.5 text-[#25d366]" />
                    <span>Messages (30d)</span>
                  </div>
                  <p className="text-[22px] font-bold mt-1 tabular-nums">{data.messagesLast30Days}</p>
                  <p className="text-[11px] text-white/45 tabular-nums">{data.totalMessagesSent} total</p>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-white/55">
                    <Users className="w-3.5 h-3.5 text-sky-400" />
                    <span>Active Chats</span>
                  </div>
                  <p className="text-[22px] font-bold mt-1 tabular-nums">{data.totalConversations}</p>
                  <p className="text-[11px] text-white/45 tabular-nums">{data.groupCount} groups</p>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-white/55">
                    <PhoneCall className="w-3.5 h-3.5 text-amber-400" />
                    <span>Call Minutes</span>
                  </div>
                  <p className="text-[22px] font-bold mt-1 tabular-nums">{data.totalCallMinutes}</p>
                  <p className="text-[11px] text-white/45 tabular-nums">{data.callsCount} calls</p>
                </div>
                <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                  <div className="flex items-center gap-1.5 text-[11px] text-white/55">
                    <Star className="w-3.5 h-3.5 text-purple-400" />
                    <span>Saved & Status</span>
                  </div>
                  <p className="text-[22px] font-bold mt-1 tabular-nums">{data.starredCount}</p>
                  <p className="text-[11px] text-white/45 tabular-nums">{data.statusesPosted} statuses</p>
                </div>
              </div>

              {/* 14-day activity bar chart */}
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-[13px] font-semibold">14-Day Activity Trend</h4>
                  <span className="text-[11px] text-white/50">Messages sent per day</span>
                </div>
                <div className="h-32 flex items-end gap-1.5 pt-2">
                  {data.dailyActivity.map((d) => {
                    const pct = Math.max(8, Math.round((d.count / maxDaily) * 100));
                    return (
                      <div key={d.date} className="flex-1 flex flex-col items-center gap-1 group">
                        <div className="w-full flex items-end justify-center h-24">
                          <div
                            className="w-full max-w-[20px] rounded-t-md bg-gradient-to-t from-amber-500/70 to-[#25d366] transition-all"
                            style={{ height: `${pct}%` }}
                            title={`${d.date}: ${d.count} messages`}
                          />
                        </div>
                        <span className="text-[9px] text-white/45 tabular-nums">
                          {d.date.slice(8)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>

              {/* Top conversations */}
              {data.topConversations.length > 0 && (
                <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2.5">
                  <h4 className="text-[13px] font-semibold">Most Active Conversations (14d)</h4>
                  <div className="space-y-2">
                    {data.topConversations.map((c) => (
                      <div key={c.id} className="flex items-center justify-between text-[12.5px]">
                        <span className="text-white/85 truncate">{c.name}</span>
                        <span className="text-white/60 tabular-nums shrink-0">{c.count} msgs</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </>
          ) : null}
        </div>
      </div>
    </div>
  );
};
