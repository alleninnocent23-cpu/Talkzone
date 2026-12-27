import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  BadgeCheck,
  BarChart3,
  CheckCircle2,
  CreditCard,
  Loader2,
  Megaphone,
  Pause,
  Play,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import { formatNgn } from '../lib/monetizationCatalog';
import { resolveMediaUrl } from '../lib/endpoints';
import type {
  AdCampaignEntry,
  AdminRevenueOverview,
  BusinessProfileEntry,
  DbUser,
  PaymentTransactionEntry,
} from '../types';

interface AdminRevenueDashboardProps {
  open: boolean;
  me: DbUser;
  onClose: () => void;
}

type AdminTab = 'overview' | 'transactions' | 'ads' | 'businesses' | 'audit';

export const AdminRevenueDashboard: React.FC<AdminRevenueDashboardProps> = ({
  open,
  me,
  onClose,
}) => {
  const [tab, setTab] = useState<AdminTab>('overview');
  const [range, setRange] = useState<'7d' | '30d' | '90d' | 'all'>('30d');
  const [fromDate, setFromDate] = useState('');
  const [toDate, setToDate] = useState('');

  const [overview, setOverview] = useState<AdminRevenueOverview | null>(null);
  const [transactions, setTransactions] = useState<PaymentTransactionEntry[]>([]);
  const [txStatusFilter, setTxStatusFilter] = useState('');
  const [txProviderFilter, setTxProviderFilter] = useState('');
  const [txQuery, setTxQuery] = useState('');

  const [ads, setAds] = useState<AdCampaignEntry[]>([]);
  const [businesses, setBusinesses] = useState<
    Array<BusinessProfileEntry & { ownerEmail: string; ownerName: string }>
  >([]);
  const [usersList, setUsersList] = useState<DbUser[]>([]);
  const [auditLogs, setAuditLogs] = useState<
    Array<{
      id: number;
      actorUserId: number | null;
      actorEmail: string;
      action: string;
      targetType: string;
      targetId: string;
      metadata: Record<string, unknown> | null;
      ipAddress: string | null;
      createdAt: string;
    }>
  >([]);

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<number | null>(null);

  // New Ad form state
  const [adTitle, setAdTitle] = useState('');
  const [adSponsor, setAdSponsor] = useState('');
  const [adHeadline, setAdHeadline] = useState('');
  const [adBody, setAdBody] = useState('');
  const [adDestination, setAdDestination] = useState('');
  const [adCta, setAdCta] = useState('Visit Website');
  const [adBannerUrl, setAdBannerUrl] = useState<string | null>(null);
  const [adStartAt, setAdStartAt] = useState('');
  const [adEndAt, setAdEndAt] = useState('');
  const [adBudget, setAdBudget] = useState('0');
  const [uploadingBanner, setUploadingBanner] = useState(false);

  const isAdmin = me.role === 'admin';

  const loadAll = useCallback(async () => {
    if (!isAdmin) return;
    setLoading(true);
    setError(null);
    try {
      const bounds = {
        range,
        from: fromDate || undefined,
        to: toDate || undefined,
      };
      const [ov, txRows, adRows, bizRows, userRows, logs] = await Promise.all([
        api.getAdminOverview(bounds),
        api.getAdminTransactions({
          ...bounds,
          status: txStatusFilter || undefined,
          provider: txProviderFilter || undefined,
          q: txQuery || undefined,
        }),
        api.getAdminAds(),
        api.getAdminBusinesses(),
        api.getAdminUsers(),
        api.getAdminAuditLogs(),
      ]);
      setOverview(ov);
      setTransactions(txRows);
      setAds(adRows);
      setBusinesses(bizRows);
      setUsersList(userRows);
      setAuditLogs(logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to load admin dashboard');
    } finally {
      setLoading(false);
    }
  }, [isAdmin, range, fromDate, toDate, txStatusFilter, txProviderFilter, txQuery]);

  useEffect(() => {
    if (open && isAdmin) {
      void loadAll();
    }
  }, [open, isAdmin, loadAll]);

  if (!open) return null;

  if (!isAdmin) {
    return (
      <div className="fixed inset-0 z-[85] flex items-center justify-center bg-black/80 p-4">
        <div className="max-w-sm w-full bg-[#111312] border border-red-500/30 rounded-2xl p-6 text-center text-white space-y-3">
          <XCircle className="w-10 h-10 text-red-400 mx-auto" />
          <h3 className="text-[16px] font-bold">Administrator Access Required</h3>
          <p className="text-[13px] text-white/65">
            This revenue & administration portal is restricted to authorized administrators.
          </p>
          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 rounded-xl bg-white/10 hover:bg-white/15 text-[13px] font-semibold"
          >
            Close
          </button>
        </div>
      </div>
    );
  }

  const handleBannerUpload = async (file: File | undefined) => {
    if (!file) return;
    setUploadingBanner(true);
    setError(null);
    try {
      const uploaded = await api.uploadFile(file, file.name, file.type);
      setAdBannerUrl(uploaded.url);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Banner upload failed');
    } finally {
      setUploadingBanner(false);
    }
  };

  const handleCreateAd = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await api.createAdminAd({
        title: adTitle,
        sponsorName: adSponsor,
        headline: adHeadline,
        body: adBody,
        bannerUrl: adBannerUrl,
        destinationUrl: adDestination,
        ctaLabel: adCta,
        status: adStartAt && new Date(adStartAt).getTime() > Date.now() ? 'scheduled' : 'active',
        startAt: adStartAt || undefined,
        endAt: adEndAt || null,
        budgetNgn: Number(adBudget) || 0,
      });
      setAdTitle('');
      setAdSponsor('');
      setAdHeadline('');
      setAdBody('');
      setAdDestination('');
      setAdBannerUrl(null);
      setAdStartAt('');
      setAdEndAt('');
      setAdBudget('0');
      await loadAll();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create ad campaign');
    }
  };

  const maxChartRev = Math.max(100, ...(overview?.revenueSeries.map((r) => r.revenueNgn) ?? [100]));

  return (
    <div className="fixed inset-0 z-[80] bg-black/80 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4">
      <div className="w-full sm:max-w-6xl bg-[#0c0d0c] border border-white/10 rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[94vh]">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-[#25d366]">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-[16px] font-bold">VibeChat Admin Revenue & Operations</h2>
              <p className="text-[11.5px] text-white/55">
                RBAC verified · Signed in as {me.email}
              </p>
            </div>
          </div>

          {/* Date Filters & Close */}
          <div className="flex items-center gap-2 flex-wrap">
            {(['7d', '30d', '90d', 'all'] as const).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => {
                  setFromDate('');
                  setToDate('');
                  setRange(r);
                }}
                className={`px-2.5 py-1 rounded-lg text-[11.5px] font-medium uppercase whitespace-nowrap ${
                  range === r && !fromDate && !toDate
                    ? 'bg-[#25d366] text-[#06180b] font-semibold'
                    : 'bg-white/[0.06] text-white/75 hover:bg-white/10'
                }`}
              >
                {r}
              </button>
            ))}
            <button
              type="button"
              onClick={() => void loadAll()}
              className="p-2 rounded-lg bg-white/[0.06] hover:bg-white/10 text-white/80"
              title="Refresh metrics"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-full hover:bg-white/10 text-white/70 hover:text-white"
              aria-label="Close admin dashboard"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Navigation Tabs */}
        <div className="flex items-center gap-2 px-5 pt-2.5 border-b border-white/10 overflow-x-auto shrink-0">
          {[
            { id: 'overview', label: 'Revenue & Charts', icon: BarChart3 },
            { id: 'transactions', label: `Transactions (${transactions.length})`, icon: CreditCard },
            { id: 'ads', label: `Ad Campaigns (${ads.length})`, icon: Megaphone },
            { id: 'businesses', label: `Business Queue (${businesses.length})`, icon: BadgeCheck },
            { id: 'audit', label: 'Users & Audit Logs', icon: Activity },
          ].map((t) => {
            const Icon = t.icon;
            return (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as AdminTab)}
                className={`px-3.5 py-2 text-[12.5px] font-medium border-b-2 flex items-center gap-1.5 whitespace-nowrap transition ${
                  tab === t.id
                    ? 'border-[#25d366] text-[#25d366]'
                    : 'border-transparent text-white/60 hover:text-white'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{t.label}</span>
              </button>
            );
          })}
        </div>

        {/* Content */}
        <div className="p-5 overflow-y-auto space-y-5 flex-1">
          {error && (
            <div className="rounded-xl bg-red-500/15 border border-red-500/35 px-4 py-2.5 text-[12.5px] text-red-200">
              {error}
            </div>
          )}

          {loading && !overview ? (
            <div className="py-16 flex items-center justify-center gap-2 text-white/60 text-[13px]">
              <Loader2 className="w-5 h-5 animate-spin text-[#25d366]" />
              <span>Loading telemetry...</span>
            </div>
          ) : tab === 'overview' && overview ? (
            <div className="space-y-5">
              {/* Custom Date Filter Bar */}
              <div className="flex flex-wrap items-center gap-3 text-[12px] bg-white/[0.03] border border-white/10 rounded-xl px-4 py-2.5">
                <span className="text-white/60 font-medium">Custom Date Window:</span>
                <input
                  type="date"
                  value={fromDate}
                  onChange={(e) => setFromDate(e.target.value)}
                  className="px-2.5 py-1 rounded-lg bg-black/50 border border-white/10 text-white"
                />
                <span className="text-white/40">to</span>
                <input
                  type="date"
                  value={toDate}
                  onChange={(e) => setToDate(e.target.value)}
                  className="px-2.5 py-1 rounded-lg bg-black/50 border border-white/10 text-white"
                />
              </div>

              {/* KPI Grid */}
              <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 gap-3">
                {[
                  {
                    label: 'Total Revenue (Range)',
                    value: formatNgn(overview.totalRevenueNgn),
                    sub: `${overview.successfulPayments} verified payments`,
                    tone: 'text-[#25d366]',
                  },
                  {
                    label: 'Monthly Revenue',
                    value: formatNgn(overview.monthlyRevenueNgn),
                    sub: 'Current calendar month',
                    tone: 'text-emerald-300',
                  },
                  {
                    label: 'Active Subscribers',
                    value: String(overview.activeSubscribers),
                    sub: `${overview.plusSubscribers} Plus · ${overview.proSubscribers} Pro`,
                    tone: 'text-amber-300',
                  },
                  {
                    label: 'Total Transactions',
                    value: String(overview.totalTransactions),
                    sub: `${overview.failedPayments} failed · ${overview.refundedPayments} refunded`,
                    tone: 'text-white',
                  },
                  {
                    label: 'Cancellations',
                    value: String(overview.cancellationsCount),
                    sub: `${overview.freeUsers} Free users`,
                    tone: 'text-rose-300',
                  },
                  {
                    label: 'Store Purchases',
                    value: String(overview.storePurchasesCount),
                    sub: `${formatNgn(overview.storeRevenueNgn)} store revenue`,
                    tone: 'text-sky-300',
                  },
                  {
                    label: 'Business Revenue',
                    value: formatNgn(overview.businessRevenueNgn),
                    sub: `${overview.activeBusinessAccounts} active storefronts`,
                    tone: 'text-cyan-300',
                  },
                  {
                    label: 'Ad Performance',
                    value: `${overview.totalAdImpressions} views`,
                    sub: `${overview.totalAdClicks} clicks · ${overview.adCtrPercent}% CTR`,
                    tone: 'text-purple-300',
                  },
                ].map((kpi) => (
                  <div
                    key={kpi.label}
                    className="rounded-2xl bg-white/[0.03] border border-white/10 p-4"
                  >
                    <p className="text-[11.5px] text-white/55">{kpi.label}</p>
                    <p className={`text-[22px] font-bold mt-1 tabular-nums ${kpi.tone}`}>
                      {kpi.value}
                    </p>
                    <p className="text-[11px] text-white/50 mt-0.5 tabular-nums">{kpi.sub}</p>
                  </div>
                ))}
              </div>

              {/* Interactive Revenue Trend & Revenue Mix */}
              <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
                <div className="lg:col-span-2 rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                  <div className="flex items-center justify-between">
                    <h3 className="text-[14px] font-semibold">Verified Revenue Trend (NGN)</h3>
                    <span className="text-[11px] text-white/50">
                      {overview.revenueSeries.length} active billing day(s)
                    </span>
                  </div>
                  {overview.revenueSeries.length === 0 ? (
                    <div className="h-44 flex items-center justify-center text-[12.5px] text-white/50">
                      No settled NGN transactions in the selected date range yet.
                    </div>
                  ) : (
                    <div className="h-44 flex items-end gap-2 pt-3 overflow-x-auto">
                      {overview.revenueSeries.map((pt) => {
                        const pct = Math.max(10, Math.round((pt.revenueNgn / maxChartRev) * 100));
                        return (
                          <div key={pt.date} className="flex-1 min-w-[24px] flex flex-col items-center gap-1">
                            <span className="text-[9.5px] text-white/60 tabular-nums">
                              {formatNgn(pt.revenueNgn)}
                            </span>
                            <div className="w-full h-28 flex items-end justify-center">
                              <div
                                className="w-full max-w-[30px] rounded-t-lg bg-gradient-to-t from-[#25d366]/60 to-[#25d366]"
                                style={{ height: `${pct}%` }}
                                title={`${pt.date}: ${formatNgn(pt.revenueNgn)} (${pt.count} tx)`}
                              />
                            </div>
                            <span className="text-[10px] text-white/45 tabular-nums">
                              {pt.date.slice(5)}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                  <h3 className="text-[14px] font-semibold">Revenue Stream Breakdown</h3>
                  <div className="space-y-3 pt-1">
                    {overview.purposeBreakdown.map((item) => {
                      const share =
                        overview.totalRevenueNgn > 0
                          ? Math.round((item.revenueNgn / overview.totalRevenueNgn) * 100)
                          : 0;
                      return (
                        <div key={item.purpose} className="space-y-1">
                          <div className="flex items-center justify-between text-[12.5px]">
                            <span className="text-white/85">{item.purpose}</span>
                            <span className="font-semibold tabular-nums">
                              {formatNgn(item.revenueNgn)} ({item.count})
                            </span>
                          </div>
                          <div className="h-2 rounded-full bg-white/10 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#25d366]"
                              style={{ width: `${share}%` }}
                            />
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          ) : tab === 'transactions' ? (
            <div className="space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <div className="flex items-center gap-2 flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-white/[0.04] border border-white/10">
                  <Search className="w-4 h-4 text-white/50" />
                  <input
                    value={txQuery}
                    onChange={(e) => setTxQuery(e.target.value)}
                    placeholder="Search reference, email, item..."
                    className="bg-transparent text-[13px] w-full focus:outline-none"
                  />
                </div>
                <select
                  value={txStatusFilter}
                  onChange={(e) => setTxStatusFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[#151716] border border-white/10 text-[12.5px]"
                >
                  <option value="">All Statuses</option>
                  <option value="success">Success</option>
                  <option value="pending">Pending</option>
                  <option value="failed">Failed</option>
                  <option value="refunded">Refunded</option>
                </select>
                <select
                  value={txProviderFilter}
                  onChange={(e) => setTxProviderFilter(e.target.value)}
                  className="px-3 py-2 rounded-xl bg-[#151716] border border-white/10 text-[12.5px]"
                >
                  <option value="">All Providers</option>
                  <option value="paystack">Paystack</option>
                  <option value="flutterwave">Flutterwave</option>
                </select>
              </div>

              <div className="rounded-2xl border border-white/10 overflow-x-auto">
                <table className="w-full text-left text-[12.5px]">
                  <thead className="bg-white/[0.04] text-white/60 border-b border-white/10">
                    <tr>
                      <th className="py-2.5 px-3">Reference</th>
                      <th className="py-2.5 px-3">User</th>
                      <th className="py-2.5 px-3">Order</th>
                      <th className="py-2.5 px-3">Gateway</th>
                      <th className="py-2.5 px-3">Amount</th>
                      <th className="py-2.5 px-3">Status</th>
                      <th className="py-2.5 px-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-white/10">
                    {transactions.map((tx) => (
                      <tr key={tx.id} className="hover:bg-white/[0.02]">
                        <td className="py-2.5 px-3 font-mono text-[11px]">{tx.reference}</td>
                        <td className="py-2.5 px-3">
                          <div className="font-medium text-white">{tx.userDisplayName}</div>
                          <div className="text-[11px] text-white/50">{tx.userEmail}</div>
                        </td>
                        <td className="py-2.5 px-3 capitalize">
                          {tx.purpose.replace('_', ' ')} · {tx.targetId}
                        </td>
                        <td className="py-2.5 px-3 capitalize">
                          {tx.provider} ({tx.channel.replace('_', ' ')})
                        </td>
                        <td className="py-2.5 px-3 font-semibold tabular-nums">
                          {formatNgn(tx.amountNgn)}
                        </td>
                        <td className="py-2.5 px-3">
                          <span
                            className={`px-2 py-0.5 rounded-full text-[11px] font-medium capitalize ${
                              tx.status === 'success'
                                ? 'bg-[#25d366]/15 text-[#25d366]'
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
                        <td className="py-2.5 px-3">
                          {tx.status === 'success' && (
                            <button
                              type="button"
                              disabled={busyId === tx.id}
                              onClick={async () => {
                                setBusyId(tx.id);
                                try {
                                  await api.refundAdminTransaction(tx.id, 'Admin dashboard refund');
                                  await loadAll();
                                } finally {
                                  setBusyId(null);
                                }
                              }}
                              className="px-2.5 py-1 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-200 text-[11.5px] font-medium inline-flex items-center gap-1 whitespace-nowrap"
                            >
                              <RotateCcw className="w-3 h-3" />
                              <span>Refund</span>
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                    {transactions.length === 0 && (
                      <tr>
                        <td colSpan={7} className="py-8 text-center text-white/50">
                          No transactions match your filters.
                        </td>
                      </tr>
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : tab === 'ads' ? (
            <div className="space-y-5">
              {/* Create Campaign Form */}
              <form
                onSubmit={handleCreateAd}
                className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3"
              >
                <h3 className="text-[14px] font-semibold flex items-center gap-2">
                  <Plus className="w-4 h-4 text-[#25d366]" />
                  <span>Create Public Discover Ad Campaign</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                  <input
                    required
                    value={adTitle}
                    onChange={(e) => setAdTitle(e.target.value)}
                    placeholder="Internal Campaign Name"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                  />
                  <input
                    required
                    value={adSponsor}
                    onChange={(e) => setAdSponsor(e.target.value)}
                    placeholder="Sponsor Brand Name"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                  />
                  <input
                    required
                    value={adHeadline}
                    onChange={(e) => setAdHeadline(e.target.value)}
                    placeholder="Public Ad Headline"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                  />
                  <input
                    required
                    value={adDestination}
                    onChange={(e) => setAdDestination(e.target.value)}
                    placeholder="Destination URL (https://...)"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                  />
                  <input
                    required
                    value={adCta}
                    onChange={(e) => setAdCta(e.target.value)}
                    placeholder="CTA Label (e.g. Shop Now)"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                  />
                  <input
                    type="number"
                    value={adBudget}
                    onChange={(e) => setAdBudget(e.target.value)}
                    placeholder="Budget (NGN)"
                    className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                  />
                  <label className="text-[11.5px] text-white/60 space-y-1">
                    <span>Start Schedule (optional)</span>
                    <input
                      type="datetime-local"
                      value={adStartAt}
                      onChange={(e) => setAdStartAt(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-[12.5px] text-white"
                    />
                  </label>
                  <label className="text-[11.5px] text-white/60 space-y-1">
                    <span>End Schedule (optional)</span>
                    <input
                      type="datetime-local"
                      value={adEndAt}
                      onChange={(e) => setAdEndAt(e.target.value)}
                      className="w-full px-3 py-1.5 rounded-xl bg-black/40 border border-white/10 text-[12.5px] text-white"
                    />
                  </label>
                  <label className="flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-white/[0.06] hover:bg-white/10 border border-white/10 cursor-pointer text-[12.5px] font-medium">
                    <Upload className="w-4 h-4 text-[#25d366]" />
                    <span>
                      {uploadingBanner ? 'Uploading...' : adBannerUrl ? 'Banner Uploaded' : 'Upload Ad Banner'}
                    </span>
                    <input
                      type="file"
                      accept="image/*"
                      className="hidden"
                      onChange={(e) => void handleBannerUpload(e.target.files?.[0])}
                    />
                  </label>
                </div>
                <textarea
                  required
                  rows={2}
                  value={adBody}
                  onChange={(e) => setAdBody(e.target.value)}
                  placeholder="Sponsored card body copy (appears ONLY in Updates / Discover feed for Free users)..."
                  className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                />
                <button
                  type="submit"
                  className="px-5 py-2.5 rounded-xl bg-[#25d366] text-[#06180b] text-[13px] font-semibold whitespace-nowrap"
                >
                  Publish Discover Campaign
                </button>
              </form>

              {/* Campaign List */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {ads.map((ad) => {
                  const ctr =
                    ad.impressionsCount > 0
                      ? ((ad.clicksCount / ad.impressionsCount) * 100).toFixed(2)
                      : '0.00';
                  return (
                    <div
                      key={ad.id}
                      className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3"
                    >
                      {ad.bannerUrl && (
                        <img
                          src={resolveMediaUrl(ad.bannerUrl)}
                          alt={ad.headline}
                          className="w-full h-32 object-cover rounded-xl border border-white/10"
                        />
                      )}
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <span className="text-[11px] uppercase tracking-wider text-white/50">
                            {ad.sponsorName} · {ad.status}
                          </span>
                          <h4 className="text-[14.5px] font-semibold">{ad.headline}</h4>
                          <p className="text-[12px] text-white/65 mt-0.5">{ad.body}</p>
                        </div>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 text-white/80 shrink-0 tabular-nums">
                          {ctr}% CTR
                        </span>
                      </div>
                      <div className="flex items-center justify-between text-[12px] text-white/65 tabular-nums pt-1 border-t border-white/10">
                        <span>{ad.impressionsCount} impressions</span>
                        <span>{ad.clicksCount} clicks</span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={async () => {
                              await api.updateAdminAd(ad.id, {
                                status: ad.status === 'active' ? 'paused' : 'active',
                              });
                              await loadAll();
                            }}
                            className="p-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white"
                            title={ad.status === 'active' ? 'Pause' : 'Resume'}
                          >
                            {ad.status === 'active' ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5" />
                            )}
                          </button>
                          <button
                            type="button"
                            onClick={async () => {
                              await api.deleteAdminAd(ad.id);
                              await loadAll();
                            }}
                            className="p-1.5 rounded-lg bg-red-500/15 hover:bg-red-500/25 text-red-300"
                            title="Delete campaign"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ) : tab === 'businesses' ? (
            <div className="space-y-3">
              {businesses.length === 0 ? (
                <div className="py-12 text-center text-white/55 text-[13px]">
                  No VibeChat Business accounts registered yet.
                </div>
              ) : (
                businesses.map((b) => (
                  <div
                    key={b.id}
                    className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                  >
                    <div className="space-y-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        <h4 className="text-[14.5px] font-bold">{b.businessName}</h4>
                        <span className="text-[11px] px-2 py-0.5 rounded-full bg-white/10 capitalize">
                          {b.planTier} ({b.planStatus})
                        </span>
                        <span
                          className={`text-[11px] px-2 py-0.5 rounded-full capitalize font-medium ${
                            b.verificationStatus === 'verified'
                              ? 'bg-[#25d366]/15 text-[#25d366]'
                              : b.verificationStatus === 'pending'
                              ? 'bg-amber-500/20 text-amber-300'
                              : 'bg-white/10 text-white/65'
                          }`}
                        >
                          {b.verificationStatus}
                        </span>
                      </div>
                      <p className="text-[12px] text-white/65">
                        Owner: {b.ownerName} ({b.ownerEmail}) · {b.category}
                      </p>
                      <p className="text-[11.5px] text-white/50 tabular-nums">
                        {b.profileViews} profile views · {b.inquiriesCount} customer inquiries
                      </p>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateBusinessVerification(b.userId, 'verified', 'Approved by admin');
                          await loadAll();
                        }}
                        className="px-3 py-1.5 rounded-xl bg-[#25d366] text-[#06180b] text-[12px] font-semibold flex items-center gap-1 whitespace-nowrap"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Approve</span>
                      </button>
                      <button
                        type="button"
                        onClick={async () => {
                          await api.updateBusinessVerification(b.userId, 'rejected', 'Needs more details');
                          await loadAll();
                        }}
                        className="px-3 py-1.5 rounded-xl bg-red-500/15 text-red-200 text-[12px] font-medium whitespace-nowrap"
                      >
                        Reject
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
              {/* Users & Roles */}
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                <h3 className="text-[14px] font-semibold flex items-center gap-2">
                  <Users className="w-4 h-4 text-[#25d366]" />
                  <span>Accounts & Subscriptions ({usersList.length})</span>
                </h3>
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {usersList.map((u) => (
                    <div
                      key={u.id}
                      className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-black/30 border border-white/10 text-[12.5px]"
                    >
                      <div className="min-w-0">
                        <p className="font-medium text-white truncate">{u.displayName}</p>
                        <p className="text-[11px] text-white/55 truncate">
                          {u.email} · Tier: <strong className="uppercase">{u.subscriptionTier || 'free'}</strong>
                        </p>
                      </div>
                      <button
                        type="button"
                        disabled={u.id === me.id}
                        onClick={async () => {
                          await api.updateUserRole(u.id, u.role === 'admin' ? 'user' : 'admin');
                          await loadAll();
                        }}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold whitespace-nowrap ${
                          u.role === 'admin'
                            ? 'bg-emerald-500/20 text-[#25d366]'
                            : 'bg-white/10 text-white/75'
                        } disabled:opacity-50`}
                      >
                        {u.role === 'admin' ? 'Admin' : 'Make Admin'}
                      </button>
                    </div>
                  ))}
                </div>
              </div>

              {/* Audit Logs */}
              <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                <h3 className="text-[14px] font-semibold flex items-center gap-2">
                  <Activity className="w-4 h-4 text-amber-400" />
                  <span>Security & Payment Audit Log</span>
                </h3>
                <div className="space-y-2 max-h-[420px] overflow-y-auto pr-1">
                  {auditLogs.map((log) => (
                    <div
                      key={log.id}
                      className="p-2.5 rounded-xl bg-black/30 border border-white/10 text-[12px] space-y-0.5"
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="font-mono text-[#25d366] text-[11.5px]">{log.action}</span>
                        <span className="text-[10.5px] text-white/45">
                          {new Date(log.createdAt).toLocaleString('en-NG')}
                        </span>
                      </div>
                      <p className="text-white/70 text-[11.5px]">
                        Actor: {log.actorEmail} · {log.targetType} #{log.targetId}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
