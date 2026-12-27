import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Crown,
  Loader2,
  Receipt,
  RefreshCw,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { SUBSCRIPTION_PLANS, formatNgn, isTierAtLeast } from '../lib/monetizationCatalog';
import type { DbUser, PaymentTransactionEntry, SubscriptionSummary } from '../types';
import type { CheckoutOrder } from './PaymentCheckoutModal';

interface SubscriptionModalProps {
  open: boolean;
  me: DbUser;
  refreshToken?: number;
  onClose: () => void;
  onUserUpdated: (user: DbUser) => void;
  onStartCheckout: (order: CheckoutOrder) => void;
}

export const SubscriptionModal: React.FC<SubscriptionModalProps> = ({
  open,
  me,
  refreshToken = 0,
  onClose,
  onUserUpdated,
  onStartCheckout,
}) => {
  const [sub, setSub] = useState<SubscriptionSummary | null>(null);
  const [history, setHistory] = useState<PaymentTransactionEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [actionBusy, setActionBusy] = useState(false);
  const [confirmDowngradeTier, setConfirmDowngradeTier] = useState<'free' | 'plus' | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [tab, setTab] = useState<'plans' | 'history'>('plans');

  const onUserUpdatedRef = useRef(onUserUpdated);
  onUserUpdatedRef.current = onUserUpdated;
  const hasLoadedRef = useRef(false);

  const loadData = useCallback(async (background = false) => {
    if (background && hasLoadedRef.current) {
      setRefreshing(true);
    } else {
      setLoading(true);
    }
    try {
      const [subData, txList, freshMe] = await Promise.all([
        api.getMySubscription(),
        api.getPaymentHistory(),
        api.getMe(),
      ]);
      setSub(subData);
      setHistory(txList);
      hasLoadedRef.current = true;
      onUserUpdatedRef.current(freshMe);
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Unable to load subscription details',
      });
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      hasLoadedRef.current = false;
      setConfirmDowngradeTier(null);
      return;
    }
    if (!hasLoadedRef.current) {
      setFeedback(null);
      void loadData(false);
    } else if (refreshToken > 0) {
      void loadData(true);
    }
  }, [open, refreshToken, loadData]);

  if (!open) return null;

  const currentTier = sub?.tier ?? me.subscriptionTier ?? 'free';
  const expiresLabel = sub?.currentPeriodEnd
    ? new Date(sub.currentPeriodEnd).toLocaleDateString('en-NG', {
        year: 'numeric',
        month: 'short',
        day: 'numeric',
      })
    : null;

  const handleCancel = async () => {
    setActionBusy(true);
    setFeedback(null);
    setConfirmDowngradeTier(null);
    try {
      const next = await api.cancelSubscription();
      setSub(next);
      onUserUpdatedRef.current(await api.getMe());
      setFeedback({
        type: 'success',
        text: 'Auto-renewal paused. Your benefits remain active until your expiration date.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Cancellation failed',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleResume = async () => {
    setActionBusy(true);
    setFeedback(null);
    setConfirmDowngradeTier(null);
    try {
      const next = await api.resumeSubscription();
      setSub(next);
      onUserUpdatedRef.current(await api.getMe());
      setFeedback({
        type: 'success',
        text: 'Subscription restored to active status.',
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Resume failed',
      });
    } finally {
      setActionBusy(false);
    }
  };

  const handleDowngrade = async (targetTier: 'free' | 'plus') => {
    setActionBusy(true);
    setFeedback(null);
    try {
      const next = await api.downgradeSubscription(targetTier);
      setSub(next);
      setConfirmDowngradeTier(null);
      onUserUpdatedRef.current(await api.getMe());
      setFeedback({
        type: 'success',
        text: `Plan switched to ${targetTier === 'free' ? 'Free' : 'VibeChat Plus'}.`,
      });
    } catch (err) {
      setFeedback({
        type: 'error',
        text: err instanceof Error ? err.message : 'Downgrade failed',
      });
    } finally {
      setActionBusy(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-3xl bg-[#0c0d0c] border border-white/[0.08] rounded-t-[32px] sm:rounded-[28px] shadow-2xl overflow-hidden text-white flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Profile-View Style Header */}
        <div className="relative px-6 pt-6 pb-5 border-b border-white/[0.06] bg-gradient-to-b from-white/[0.04] to-transparent shrink-0">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-3.5 min-w-0">
              <div className="w-12 h-12 rounded-2xl bg-amber-500/15 border border-amber-400/30 flex items-center justify-center text-amber-400 shrink-0 shadow-lg">
                <Crown className="w-6 h-6" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <h2 className="text-[18px] font-semibold tracking-tight text-white truncate">
                    VibeChat Membership
                  </h2>
                  <span className="text-amber-300 text-[11px] font-semibold uppercase">
                    {currentTier}
                  </span>
                </div>
                <p className="text-[12.5px] text-zinc-400 truncate mt-0.5">
                  Unlock ad-free messaging, exclusive themes, and creator insights
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                disabled={loading || refreshing}
                onClick={() => void loadData(true)}
                className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-zinc-300 hover:text-white flex items-center justify-center transition disabled:opacity-50"
                aria-label="Refresh status"
                title="Refresh"
              >
                <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              </button>
              <button
                type="button"
                onClick={onClose}
                className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-zinc-300 hover:text-white flex items-center justify-center transition"
                aria-label="Close subscriptions"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {/* Navigation Tabs */}
          <div className="flex items-center gap-6 mt-5 border-t border-white/[0.06] pt-3">
            <button
              type="button"
              onClick={() => setTab('plans')}
              className={`text-[13.5px] font-semibold transition-colors pb-1 border-b-2 ${
                tab === 'plans'
                  ? 'border-[#25d366] text-[#25d366]'
                  : 'border-transparent text-zinc-400 hover:text-white'
              }`}
            >
              Subscription Tiers
            </button>
            <button
              type="button"
              onClick={() => setTab('history')}
              className={`text-[13.5px] font-semibold transition-colors pb-1 border-b-2 flex items-center gap-1.5 ${
                tab === 'history'
                  ? 'border-[#25d366] text-[#25d366]'
                  : 'border-transparent text-zinc-400 hover:text-white'
              }`}
            >
              <Receipt className="w-3.5 h-3.5" />
              <span>Payment History ({history.length})</span>
            </button>
          </div>
        </div>

        {/* Body */}
        <div className="p-6 overflow-y-auto space-y-5">
          {loading ? (
            <div className="py-14 flex items-center justify-center gap-2 text-zinc-400 text-[13.5px]">
              <Loader2 className="w-4 h-4 animate-spin text-[#25d366]" />
              <span>Loading subscription details...</span>
            </div>
          ) : tab === 'plans' ? (
            <>
              {/* Current Plan Card */}
              <div className="rounded-[24px] bg-[#181918] border border-white/[0.08] p-4.5 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[11px] uppercase tracking-wider text-zinc-400 font-semibold">
                      Active Subscription
                    </span>
                    <span
                      className={`text-[11px] px-2 py-0.5 rounded-full font-semibold uppercase ${
                        currentTier === 'pro'
                          ? 'bg-amber-500/20 text-amber-300 border border-amber-400/35'
                          : currentTier === 'plus'
                          ? 'bg-[#25d366]/20 text-[#4ade80] border border-[#25d366]/35'
                          : 'bg-white/10 text-zinc-300'
                      }`}
                    >
                      {currentTier === 'pro'
                        ? 'VibeChat Pro'
                        : currentTier === 'plus'
                        ? 'VibeChat Plus'
                        : 'Free Tier'}
                    </span>
                    {sub?.cancelAtPeriodEnd && (
                      <span className="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/15 text-amber-300">
                        Cancels at period end
                      </span>
                    )}
                  </div>
                  {expiresLabel ? (
                    <p className="text-[12.5px] text-zinc-300 flex items-center gap-1.5 pt-0.5">
                      <Calendar className="w-3.5 h-3.5 text-zinc-500" />
                      <span>
                        {sub?.cancelAtPeriodEnd ? 'Access ends on ' : 'Renewal date: '}
                        <strong className="text-white">{expiresLabel}</strong>
                      </span>
                    </p>
                  ) : (
                    <p className="text-[12.5px] text-zinc-400">
                      You are on the free plan. Upgrade anytime with Paystack or Flutterwave.
                    </p>
                  )}
                </div>

                {currentTier !== 'free' && (
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      type="button"
                      disabled={actionBusy}
                      onClick={() =>
                        onStartCheckout({
                          purpose: 'subscription',
                          targetId: currentTier,
                          title: `Renew VibeChat ${currentTier === 'pro' ? 'Pro' : 'Plus'}`,
                          subtitle: 'Extends subscription by 30 days',
                          amountNgn: currentTier === 'pro' ? 1000 : 500,
                        })
                      }
                      className="px-4 py-2 rounded-full bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b] font-semibold text-[12.5px] flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60 transition"
                    >
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Renew 30 Days</span>
                    </button>
                    {sub?.cancelAtPeriodEnd ? (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleResume}
                        className="px-4 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-white text-[12.5px] font-medium whitespace-nowrap disabled:opacity-60 transition"
                      >
                        Resume Plan
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={actionBusy}
                        onClick={handleCancel}
                        className="px-4 py-2 rounded-full bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-200 text-[12.5px] font-medium whitespace-nowrap disabled:opacity-60 transition"
                      >
                        Cancel Plan
                      </button>
                    )}
                  </div>
                )}
              </div>

              {feedback && (
                <div
                  className={`rounded-2xl border px-4 py-3 text-[13px] flex items-center justify-between gap-2 ${
                    feedback.type === 'success'
                      ? 'bg-[#25d366]/15 border-[#25d366]/35 text-[#bbf7d0]'
                      : 'bg-red-500/12 border-red-500/30 text-red-200'
                  }`}
                >
                  <div className="flex items-center gap-2 min-w-0">
                    {feedback.type === 'success' ? (
                      <CheckCircle2 className="w-4 h-4 text-[#25d366] shrink-0" />
                    ) : (
                      <AlertTriangle className="w-4 h-4 text-red-400 shrink-0" />
                    )}
                    <span>{feedback.text}</span>
                  </div>
                  <button
                    type="button"
                    onClick={() => setFeedback(null)}
                    className="text-white/60 hover:text-white shrink-0"
                    aria-label="Dismiss message"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}

              {/* 3 Subscription Tiers Grid */}
              <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
                {SUBSCRIPTION_PLANS.map((plan) => {
                  const isCurrent = currentTier === plan.id;
                  const canUpgradeTo =
                    plan.priceNgn > 0 &&
                    !isCurrent &&
                    (currentTier === 'free' || (currentTier === 'plus' && plan.id === 'pro'));
                  const isDowngrade =
                    (currentTier === 'pro' && (plan.id === 'plus' || plan.id === 'free')) ||
                    (currentTier === 'plus' && plan.id === 'free');
                  const needsConfirmation = confirmDowngradeTier === plan.id;

                  return (
                    <div
                      key={plan.id}
                      className={`rounded-[26px] p-5 border flex flex-col justify-between transition ${
                        plan.id === 'pro'
                          ? 'bg-gradient-to-b from-amber-500/[0.1] to-[#181918] border-amber-500/35'
                          : plan.highlighted
                          ? 'bg-gradient-to-b from-[#25d366]/[0.1] to-[#181918] border-[#25d366]/40'
                          : 'bg-[#181918] border-white/[0.07]'
                      }`}
                    >
                      <div className="space-y-4">
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="flex items-center gap-2">
                              {plan.id === 'pro' && <Crown className="w-4 h-4 text-amber-400" />}
                              {plan.id === 'plus' && <Sparkles className="w-4 h-4 text-[#25d366]" />}
                              <h3 className="text-[16px] font-bold text-white">{plan.name}</h3>
                            </div>
                            <p className="text-[12px] text-zinc-400 mt-1">{plan.tagline}</p>
                          </div>
                          {isCurrent && (
                            <span className="text-[10.5px] px-2.5 py-0.5 rounded-full bg-white/[0.12] text-white font-semibold shrink-0">
                              Active
                            </span>
                          )}
                        </div>

                        <div className="flex items-baseline gap-1">
                          <span className="text-[26px] font-bold text-white tabular-nums">
                            {formatNgn(plan.priceNgn)}
                          </span>
                          <span className="text-[12px] text-zinc-400">
                            {plan.priceNgn === 0 ? 'forever' : '/month'}
                          </span>
                        </div>

                        <ul className="space-y-2 pt-1 border-t border-white/[0.06]">
                          {plan.features.map((feat) => (
                            <li key={feat} className="flex items-start gap-2 text-[12.5px] text-zinc-300 pt-1">
                              <Check
                                className={`w-4 h-4 shrink-0 mt-0.5 ${
                                  plan.id === 'pro'
                                    ? 'text-amber-400'
                                    : plan.id === 'plus'
                                    ? 'text-[#4ade80]'
                                    : 'text-zinc-500'
                                }`}
                              />
                              <span>{feat}</span>
                            </li>
                          ))}
                        </ul>
                      </div>

                      <div className="pt-6">
                        {isCurrent ? (
                          <button
                            type="button"
                            disabled
                            className="w-full py-3 rounded-full bg-white/[0.06] text-zinc-400 font-medium text-[13px] cursor-default whitespace-nowrap"
                          >
                            Current Plan
                          </button>
                        ) : canUpgradeTo ? (
                          <button
                            type="button"
                            disabled={actionBusy}
                            onClick={() =>
                              onStartCheckout({
                                purpose: 'subscription',
                                targetId: plan.id,
                                title: plan.name,
                                subtitle: '30-day verified NGN membership',
                                amountNgn: plan.priceNgn,
                              })
                            }
                            className={`w-full py-3 rounded-full font-semibold text-[13px] transition whitespace-nowrap disabled:opacity-60 shadow-lg ${
                              plan.id === 'pro'
                                ? 'bg-amber-400 hover:bg-amber-300 text-black'
                                : 'bg-[#25d366] hover:bg-[#1fc35c] text-[#09120b]'
                            }`}
                          >
                            {isTierAtLeast(currentTier, 'plus')
                              ? `Upgrade to ${plan.name}`
                              : `Subscribe · ${formatNgn(plan.priceNgn)}`}
                          </button>
                        ) : isDowngrade ? (
                          needsConfirmation ? (
                            <div className="space-y-2 rounded-2xl bg-red-500/10 border border-red-500/30 p-3">
                              <p className="text-[11.5px] text-zinc-200 text-center font-medium">
                                {plan.id === 'free'
                                  ? 'Switch to Free now? Paid perks stop immediately.'
                                  : 'Downgrade from Pro to Plus immediately?'}
                              </p>
                              <div className="flex gap-2">
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => setConfirmDowngradeTier(null)}
                                  className="flex-1 py-2 rounded-full bg-white/[0.08] hover:bg-white/[0.14] text-[12px] font-medium whitespace-nowrap"
                                >
                                  Keep Plan
                                </button>
                                <button
                                  type="button"
                                  disabled={actionBusy}
                                  onClick={() => void handleDowngrade(plan.id as 'free' | 'plus')}
                                  className="flex-1 py-2 rounded-full bg-red-500 hover:bg-red-400 text-white text-[12px] font-semibold whitespace-nowrap disabled:opacity-60"
                                >
                                  Confirm
                                </button>
                              </div>
                            </div>
                          ) : (
                            <button
                              type="button"
                              disabled={actionBusy}
                              onClick={() => setConfirmDowngradeTier(plan.id as 'free' | 'plus')}
                              className="w-full py-3 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.12] text-zinc-200 font-medium text-[13px] transition whitespace-nowrap disabled:opacity-60"
                            >
                              Switch to {plan.name}
                            </button>
                          )
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </>
          ) : (
            <div className="space-y-3">
              {history.length === 0 ? (
                <div className="rounded-[24px] bg-[#181918] border border-white/[0.08] p-10 text-center text-zinc-400 text-[13.5px]">
                  No payment transactions recorded yet.
                </div>
              ) : (
                <div className="rounded-[24px] border border-white/[0.08] overflow-hidden bg-[#181918]">
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-[12.5px]">
                      <thead className="bg-white/[0.04] text-zinc-400 border-b border-white/[0.06]">
                        <tr>
                          <th className="py-3 px-4 font-medium">Reference</th>
                          <th className="py-3 px-4 font-medium">Item</th>
                          <th className="py-3 px-4 font-medium">Provider</th>
                          <th className="py-3 px-4 font-medium">Amount</th>
                          <th className="py-3 px-4 font-medium">Status</th>
                          <th className="py-3 px-4 font-medium">Date</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-white/[0.06]">
                        {history.map((tx) => (
                          <tr key={tx.id} className="hover:bg-white/[0.02]">
                            <td className="py-3 px-4 font-mono text-[11.5px] text-zinc-300 whitespace-nowrap">
                              {tx.reference}
                            </td>
                            <td className="py-3 px-4 capitalize text-white">
                              <span>{tx.purpose.replace('_', ' ')} · {tx.targetId}</span>
                              {tx.failureReason && tx.status === 'failed' && (
                                <span className="block text-[11px] text-red-300/80 normal-case">
                                  {tx.failureReason}
                                </span>
                              )}
                            </td>
                            <td className="py-3 px-4 capitalize text-zinc-400 whitespace-nowrap">
                              {tx.provider} ({tx.channel.replace('_', ' ')})
                            </td>
                            <td className="py-3 px-4 font-semibold tabular-nums text-white whitespace-nowrap">
                              {formatNgn(tx.amountNgn)}
                            </td>
                            <td className="py-3 px-4">
                              <span
                                className={`px-2.5 py-0.5 rounded-full text-[11px] font-medium capitalize ${
                                  tx.status === 'success'
                                    ? 'bg-[#25d366]/15 text-[#4ade80]'
                                    : tx.status === 'failed'
                                    ? 'bg-red-500/15 text-red-300'
                                    : tx.status === 'refunded'
                                    ? 'bg-purple-500/20 text-purple-200'
                                    : 'bg-amber-500/15 text-amber-300'
                                }`}
                              >
                                {tx.status}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-zinc-500 whitespace-nowrap">
                              {new Date(tx.createdAt).toLocaleDateString('en-NG')}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
