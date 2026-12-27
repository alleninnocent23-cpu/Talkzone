import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  BadgeCheck,
  BarChart2,
  Briefcase,
  Check,
  Loader2,
  Megaphone,
  MessageSquareText,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { BUSINESS_PLANS, formatNgn } from '../lib/monetizationCatalog';
import type { BusinessProfileEntry, BusinessQuickReply, DbUser } from '../types';
import type { CheckoutOrder } from './PaymentCheckoutModal';

interface BusinessCenterModalProps {
  open: boolean;
  me: DbUser;
  refreshToken?: number;
  onClose: () => void;
  onStartCheckout: (order: CheckoutOrder) => void;
}

export const BusinessCenterModal: React.FC<BusinessCenterModalProps> = ({
  open,
  me,
  refreshToken = 0,
  onClose,
  onStartCheckout,
}) => {
  const [biz, setBiz] = useState<BusinessProfileEntry | null>(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  const [businessName, setBusinessName] = useState('');
  const [category, setCategory] = useState('Retail & Commerce');
  const [description, setDescription] = useState('');
  const [address, setAddress] = useState('');
  const [website, setWebsite] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [phone, setPhone] = useState('');
  const [businessHours, setBusinessHours] = useState('Mon–Sat · 9:00 AM – 6:00 PM');
  const [greetingMessage, setGreetingMessage] = useState('');
  const [awayMessage, setAwayMessage] = useState('');
  const [announcementText, setAnnouncementText] = useState('');
  const [accentColor, setAccentColor] = useState('#25d366');
  const [quickReplies, setQuickReplies] = useState<BusinessQuickReply[]>([]);

  const [newShortcut, setNewShortcut] = useState('');
  const [newReplyText, setNewReplyText] = useState('');

  const meDefaultsRef = useRef({
    displayName: me.displayName,
    email: me.email,
    phone: me.phone || '',
  });
  meDefaultsRef.current = {
    displayName: me.displayName,
    email: me.email,
    phone: me.phone || '',
  };
  const hasLoadedRef = useRef(false);

  const loadBusiness = useCallback(async (background = false) => {
    if (!background || !hasLoadedRef.current) {
      setLoading(true);
    }
    setFeedback(null);
    try {
      const { business } = await api.getMyBusiness();
      setBiz(business);
      if (business && !background) {
        setBusinessName(business.businessName);
        setCategory(business.category);
        setDescription(business.description);
        setAddress(business.address);
        setWebsite(business.website);
        setSupportEmail(business.supportEmail);
        setPhone(business.phone);
        setBusinessHours(business.businessHours);
        setGreetingMessage(business.greetingMessage);
        setAwayMessage(business.awayMessage);
        setAnnouncementText(business.announcementText);
        setAccentColor(business.accentColor || '#25d366');
        setQuickReplies(business.quickReplies || []);
      } else if (!business && !background) {
        setBusinessName(meDefaultsRef.current.displayName);
        setSupportEmail(meDefaultsRef.current.email);
        setPhone(meDefaultsRef.current.phone);
      }
      hasLoadedRef.current = true;
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Unable to load business center');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) {
      hasLoadedRef.current = false;
      return;
    }
    if (!hasLoadedRef.current) {
      void loadBusiness(false);
    } else if (refreshToken > 0) {
      void loadBusiness(true);
    }
  }, [open, refreshToken, loadBusiness]);

  if (!open) return null;

  const isActivePlan = biz?.planStatus === 'active' && biz?.planTier !== 'none';
  const isGrowth = biz?.planTier === 'growth' && biz?.planStatus === 'active';

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await api.updateMyBusiness({
        businessName,
        category,
        description,
        address,
        website,
        supportEmail,
        phone,
        businessHours,
        greetingMessage,
        awayMessage,
        quickReplies,
        announcementText,
        accentColor,
      });
      setBiz(updated);
      setFeedback('Business profile & customer messaging tools saved.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  const handleVerifyRequest = async () => {
    setSaving(true);
    setFeedback(null);
    try {
      const updated = await api.requestBusinessVerification();
      setBiz(updated);
      setFeedback('Verification request submitted for administrator review.');
    } catch (err) {
      setFeedback(err instanceof Error ? err.message : 'Verification request failed');
    } finally {
      setSaving(false);
    }
  };

  const addQuickReply = () => {
    const shortcut = newShortcut.trim().replace(/^\/+/, '');
    const text = newReplyText.trim();
    if (!shortcut || !text) return;
    setQuickReplies((prev) => [
      ...prev,
      { id: `qr-${Date.now()}`, shortcut, text },
    ]);
    setNewShortcut('');
    setNewReplyText('');
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
    >
      <div
        className="w-full sm:max-w-4xl bg-[#0e100f] border border-white/10 rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden text-white flex flex-col max-h-[92vh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400">
              <Briefcase className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <h2 className="text-[16px] font-semibold truncate">VibeChat Business</h2>
                {biz?.verificationStatus === 'verified' && isActivePlan && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#25d366]/15 text-[#25d366] text-[10.5px] font-semibold">
                    <BadgeCheck className="w-3 h-3" />
                    Verified
                  </span>
                )}
              </div>
              <p className="text-[12px] text-white/55 truncate">
                Optional business storefront, verification, customer messaging & announcements
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-full hover:bg-white/10 text-white/70 hover:text-white"
            aria-label="Close business center"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 overflow-y-auto space-y-5">
          {loading ? (
            <div className="py-12 flex items-center justify-center gap-2 text-white/60 text-[13px]">
              <Loader2 className="w-4 h-4 animate-spin text-sky-400" />
              <span>Loading Business Center...</span>
            </div>
          ) : (
            <>
              {feedback && (
                <div className="rounded-xl bg-white/[0.06] border border-white/15 px-4 py-2.5 text-[12.5px] text-white">
                  {feedback}
                </div>
              )}

              {/* Business Plan Selector */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                {BUSINESS_PLANS.map((plan) => {
                  const isCurrent = isActivePlan && biz?.planTier === plan.id;
                  return (
                    <div
                      key={plan.id}
                      className={`rounded-2xl p-4 border flex flex-col justify-between gap-3 ${
                        isCurrent
                          ? 'bg-sky-500/[0.1] border-sky-400/50'
                          : 'bg-white/[0.03] border-white/10'
                      }`}
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <h3 className="text-[14.5px] font-bold">{plan.name}</h3>
                          <span className="text-[15px] font-bold text-[#25d366] tabular-nums">
                            {formatNgn(plan.priceNgn)}
                            <span className="text-[11px] font-normal text-white/55">/mo</span>
                          </span>
                        </div>
                        <p className="text-[12px] text-white/60 mt-1">{plan.description}</p>
                        <ul className="mt-3 space-y-1.5">
                          {plan.features.map((f) => (
                            <li key={f} className="flex items-start gap-2 text-[12px] text-white/80">
                              <Check className="w-3.5 h-3.5 text-sky-400 shrink-0 mt-0.5" />
                              <span>{f}</span>
                            </li>
                          ))}
                        </ul>
                      </div>
                      <button
                        type="button"
                        onClick={() =>
                          onStartCheckout({
                            purpose: 'business_plan',
                            targetId: plan.id,
                            title: plan.name,
                            subtitle: '30-day VibeChat Business account',
                            amountNgn: plan.priceNgn,
                          })
                        }
                        className={`w-full py-2 rounded-xl text-[12.5px] font-semibold transition whitespace-nowrap ${
                          isCurrent
                            ? 'bg-white/10 hover:bg-white/15 text-white'
                            : 'bg-sky-400 hover:bg-sky-300 text-black'
                        }`}
                      >
                        {isCurrent ? 'Renew 30 Days' : `Activate ${plan.name}`}
                      </button>
                    </div>
                  );
                })}
              </div>

              {isActivePlan ? (
                <>
                  {/* Analytics + Verification Bar */}
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                      <span className="text-[11px] text-white/55 flex items-center gap-1.5">
                        <BarChart2 className="w-3.5 h-3.5 text-sky-400" />
                        Profile Views
                      </span>
                      <p className="text-[22px] font-bold mt-1 tabular-nums">{biz?.profileViews ?? 0}</p>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5">
                      <span className="text-[11px] text-white/55 flex items-center gap-1.5">
                        <MessageSquareText className="w-3.5 h-3.5 text-[#25d366]" />
                        Customer Inquiries
                      </span>
                      <p className="text-[22px] font-bold mt-1 tabular-nums">{biz?.inquiriesCount ?? 0}</p>
                    </div>
                    <div className="rounded-xl bg-white/[0.04] border border-white/10 p-3.5 flex flex-col justify-between">
                      <div className="flex items-center justify-between text-[11px] text-white/55">
                        <span className="flex items-center gap-1.5">
                          <ShieldCheck className="w-3.5 h-3.5 text-[#25d366]" />
                          Verification
                        </span>
                        <span className="capitalize font-semibold text-white">
                          {biz?.verificationStatus}
                        </span>
                      </div>
                      {biz?.verificationStatus !== 'verified' && isGrowth && (
                        <button
                          type="button"
                          disabled={saving || biz?.verificationStatus === 'pending'}
                          onClick={handleVerifyRequest}
                          className="mt-2 py-1.5 px-3 rounded-lg bg-[#25d366] text-[#06180b] text-[12px] font-semibold whitespace-nowrap disabled:opacity-60"
                        >
                          {biz?.verificationStatus === 'pending'
                            ? 'Pending Admin Review'
                            : 'Request Verified Badge'}
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Business Profile Form */}
                  <form onSubmit={handleSave} className="space-y-4">
                    <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                      <h4 className="text-[14px] font-semibold">Business Profile</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <input
                          required
                          value={businessName}
                          onChange={(e) => setBusinessName(e.target.value)}
                          placeholder="Business Name"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                        <input
                          required
                          value={category}
                          onChange={(e) => setCategory(e.target.value)}
                          placeholder="Category (e.g. Fashion, Logistics, Food)"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                        <input
                          value={businessHours}
                          onChange={(e) => setBusinessHours(e.target.value)}
                          placeholder="Opening Hours"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                        <input
                          value={website}
                          onChange={(e) => setWebsite(e.target.value)}
                          placeholder="Website (https://...)"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                        <input
                          value={phone}
                          onChange={(e) => setPhone(e.target.value)}
                          placeholder="Business Phone"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                        <input
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          placeholder="Street Address / City"
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                      </div>
                      <textarea
                        rows={2}
                        value={description}
                        onChange={(e) => setDescription(e.target.value)}
                        placeholder="About your business, products, and delivery coverage..."
                        className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                      />
                    </div>

                    {/* Customer Messaging & Quick Replies */}
                    <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-3">
                      <h4 className="text-[14px] font-semibold">Customer Messaging Tools</h4>
                      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                        <textarea
                          rows={2}
                          value={greetingMessage}
                          onChange={(e) => setGreetingMessage(e.target.value)}
                          placeholder="Greeting message shown on customer profile..."
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                        <textarea
                          rows={2}
                          value={awayMessage}
                          onChange={(e) => setAwayMessage(e.target.value)}
                          placeholder="Away / after-hours message..."
                          className="px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                      </div>

                      <div className="space-y-2">
                        <p className="text-[12px] font-medium text-white/70">
                          Chat Quick Replies (usable inside chats)
                        </p>
                        <div className="flex flex-col sm:flex-row gap-2">
                          <input
                            value={newShortcut}
                            onChange={(e) => setNewShortcut(e.target.value)}
                            placeholder="/shortcut"
                            className="sm:w-36 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[12.5px]"
                          />
                          <input
                            value={newReplyText}
                            onChange={(e) => setNewReplyText(e.target.value)}
                            placeholder="Full quick reply message..."
                            className="flex-1 px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[12.5px]"
                          />
                          <button
                            type="button"
                            onClick={addQuickReply}
                            className="px-3.5 py-2 rounded-xl bg-white/10 hover:bg-white/15 text-[12.5px] font-medium flex items-center gap-1 whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Add</span>
                          </button>
                        </div>
                        {quickReplies.length > 0 && (
                          <div className="space-y-1.5 pt-1">
                            {quickReplies.map((qr) => (
                              <div
                                key={qr.id}
                                className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-black/30 border border-white/10 text-[12.5px]"
                              >
                                <div className="min-w-0">
                                  <span className="font-mono text-[#25d366] mr-2">/{qr.shortcut}</span>
                                  <span className="text-white/80 truncate">{qr.text}</span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setQuickReplies((prev) => prev.filter((item) => item.id !== qr.id))
                                  }
                                  className="text-white/50 hover:text-red-400"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    </div>

                    {/* Business Announcements (Growth) */}
                    {isGrowth && (
                      <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-4 space-y-2">
                        <div className="flex items-center gap-2">
                          <Megaphone className="w-4 h-4 text-[#25d366]" />
                          <h4 className="text-[14px] font-semibold">Public Business Announcement</h4>
                        </div>
                        <textarea
                          rows={2}
                          value={announcementText}
                          onChange={(e) => setAnnouncementText(e.target.value)}
                          placeholder="Publish a promo or store update to the Discover announcements spotlight..."
                          className="w-full px-3 py-2 rounded-xl bg-black/40 border border-white/10 text-[13px]"
                        />
                      </div>
                    )}

                    <button
                      type="submit"
                      disabled={saving}
                      className="w-full py-3 rounded-xl bg-[#25d366] hover:bg-[#22c55e] text-[#06180b] font-semibold text-[13.5px] flex items-center justify-center gap-2 whitespace-nowrap disabled:opacity-60"
                    >
                      {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                      <span>Save Business Settings</span>
                    </button>
                  </form>
                </>
              ) : (
                <div className="rounded-2xl bg-white/[0.03] border border-white/10 p-6 text-center text-[13px] text-white/65">
                  Activate Business Starter or Business Verified Growth above to unlock storefront tools,
                  quick replies, verified seal review, and customer analytics.
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>
  );
};
