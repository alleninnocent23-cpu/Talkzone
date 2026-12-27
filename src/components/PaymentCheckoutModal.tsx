import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  Building2,
  CheckCircle2,
  CreditCard,
  ExternalLink,
  Loader2,
  Lock,
  RefreshCw,
  ShieldAlert,
  X,
  XCircle,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  formatNgn,
  type PaymentChannel,
  type PaymentProvider,
  type PaymentPurpose,
} from '../lib/monetizationCatalog';

export interface CheckoutOrder {
  purpose: PaymentPurpose;
  targetId: string;
  title: string;
  subtitle?: string;
  amountNgn: number;
}

interface PaymentCheckoutModalProps {
  order: CheckoutOrder | null;
  onClose: () => void;
  onSuccess: () => void | Promise<void>;
}

export const PaymentCheckoutModal: React.FC<PaymentCheckoutModalProps> = ({
  order,
  onClose,
  onSuccess,
}) => {
  const [provider, setProvider] = useState<PaymentProvider>('paystack');
  const [channel, setChannel] = useState<PaymentChannel>('card');
  const [providerConfig, setProviderConfig] = useState<{
    paystack: boolean;
    flutterwave: boolean;
  } | null>(null);
  const [configLoading, setConfigLoading] = useState(false);
  const [initializing, setInitializing] = useState(false);
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [session, setSession] = useState<{
    reference: string;
    authorizationUrl: string;
    provider: PaymentProvider;
  } | null>(null);
  const [paymentResult, setPaymentResult] = useState<'idle' | 'success' | 'failed'>('idle');

  const onSuccessRef = useRef(onSuccess);
  onSuccessRef.current = onSuccess;
  const verifyingRef = useRef(false);

  const orderKey = order ? `${order.purpose}:${order.targetId}:${order.amountNgn}` : null;

  useEffect(() => {
    setSession(null);
    setError(null);
    setPaymentResult('idle');
    setInitializing(false);
    setVerifying(false);
    verifyingRef.current = false;

    if (!orderKey) return;

    let active = true;
    setConfigLoading(true);
    api
      .getMonetizationConfig()
      .then((cfg) => {
        if (!active) return;
        const psOk = cfg.providers.paystack.configured;
        const flwOk = cfg.providers.flutterwave.configured;
        setProviderConfig({ paystack: psOk, flutterwave: flwOk });
        if (!psOk && flwOk) setProvider('flutterwave');
        else if (psOk) setProvider('paystack');
      })
      .catch(() => {
        if (active) setProviderConfig(null);
      })
      .finally(() => {
        if (active) setConfigLoading(false);
      });

    return () => {
      active = false;
    };
  }, [orderKey]);

  const handleVerify = useCallback(
    async (silentIfPending = false) => {
      if (!session || verifyingRef.current || paymentResult === 'success') return;
      verifyingRef.current = true;
      setVerifying(true);
      if (!silentIfPending) setError(null);
      try {
        const res = await api.verifyPayment(session.reference);
        if (res.status === 'success') {
          setPaymentResult('success');
          setError(null);
          await onSuccessRef.current();
        } else if (res.status === 'failed') {
          setPaymentResult('failed');
          setError(res.error || 'Payment failed or was cancelled.');
        } else if (!silentIfPending) {
          setError(
            'Payment is still pending confirmation from the gateway. Finish payment in the checkout tab and tap Verify again.'
          );
        }
      } catch (err) {
        if (!silentIfPending) {
          setError(err instanceof Error ? err.message : 'Verification failed');
        }
      } finally {
        verifyingRef.current = false;
        setVerifying(false);
      }
    },
    [session, paymentResult]
  );

  // Auto-verify when user returns from completing payment in the external gateway tab
  useEffect(() => {
    if (!session || paymentResult !== 'idle') return;
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        void handleVerify(true);
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);
    return () => {
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [session, paymentResult, handleVerify]);

  if (!order) return null;

  const selectedProviderReady =
    providerConfig === null
      ? !configLoading
      : provider === 'paystack'
      ? providerConfig.paystack
      : providerConfig.flutterwave;

  const handleInitialize = async () => {
    if (!selectedProviderReady || initializing) return;
    setInitializing(true);
    setError(null);
    setPaymentResult('idle');
    try {
      const callbackUrl = `${window.location.origin}${window.location.pathname}`;
      const res = await api.initializePayment({
        provider,
        channel,
        purpose: order.purpose,
        targetId: order.targetId,
        callbackUrl,
      });
      setSession({
        reference: res.reference,
        authorizationUrl: res.authorizationUrl,
        provider: res.provider,
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to start checkout';
      setError(msg);
    } finally {
      setInitializing(false);
    }
  };

  const resetSession = () => {
    setSession(null);
    setPaymentResult('idle');
    setError(null);
  };

  const handleBackdropClose = () => {
    if (initializing || verifying) return;
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-[95] flex items-end sm:items-center justify-center bg-black/75 backdrop-blur-sm p-0 sm:p-4"
      onClick={handleBackdropClose}
    >
      <div
        className="w-full sm:max-w-md bg-[#111312] border border-white/10 rounded-t-3xl sm:rounded-2xl shadow-2xl overflow-hidden text-white"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-white/10">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-[#25d366]/15 border border-[#25d366]/30 flex items-center justify-center text-[#25d366]">
              <Lock className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-[15px] font-semibold truncate">Secure Checkout</h3>
              <p className="text-[11px] text-white/55">Server-verified NGN payment</p>
            </div>
          </div>
          <button
            type="button"
            disabled={initializing || verifying}
            onClick={onClose}
            className="p-2 rounded-full hover:bg-white/10 text-white/70 hover:text-white transition disabled:opacity-40"
            aria-label="Close checkout"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4 max-h-[82vh] overflow-y-auto">
          {/* Order summary */}
          <div className="rounded-xl bg-white/[0.04] border border-white/10 p-4 flex items-center justify-between gap-4">
            <div className="min-w-0">
              <p className="text-[11px] uppercase tracking-wider text-white/50 font-medium">
                {order.purpose === 'subscription'
                  ? 'Monthly Subscription'
                  : order.purpose === 'business_plan'
                  ? 'VibeChat Business Plan'
                  : 'Digital Store Item'}
              </p>
              <p className="text-[15px] font-semibold text-white truncate mt-0.5">{order.title}</p>
              {order.subtitle && (
                <p className="text-[12px] text-white/60 truncate mt-0.5">{order.subtitle}</p>
              )}
            </div>
            <div className="text-right shrink-0">
              <span className="text-[20px] font-bold text-[#25d366] tabular-nums">
                {formatNgn(order.amountNgn)}
              </span>
              {order.purpose !== 'store_item' && (
                <span className="block text-[11px] text-white/50">/month</span>
              )}
            </div>
          </div>

          {paymentResult === 'success' ? (
            <div className="rounded-xl bg-[#25d366]/10 border border-[#25d366]/30 p-5 text-center space-y-3">
              <CheckCircle2 className="w-10 h-10 text-[#25d366] mx-auto" />
              <div>
                <h4 className="text-[15px] font-semibold text-white">Payment Verified</h4>
                <p className="text-[13px] text-white/70 mt-1">
                  Your purchase has been unlocked and delivered to your account.
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="w-full py-2.5 rounded-xl bg-[#25d366] hover:bg-[#22c55e] text-[#071a0c] font-semibold text-[13px] whitespace-nowrap transition"
              >
                Done
              </button>
            </div>
          ) : session ? (
            <div className="space-y-3">
              <div className="rounded-xl bg-white/[0.04] border border-white/10 p-4 space-y-2">
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-white/55">Reference</span>
                  <span className="font-mono text-white/90 truncate">{session.reference}</span>
                </div>
                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <span className="text-white/55">Gateway</span>
                  <span className="capitalize font-medium text-white">
                    {session.provider} ({channel === 'bank_transfer' ? 'Bank Transfer' : 'Card'} · NGN)
                  </span>
                </div>
              </div>

              {paymentResult !== 'failed' && (
                <a
                  href={session.authorizationUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full py-3 px-4 rounded-xl bg-[#25d366] hover:bg-[#22c55e] text-[#06180b] font-semibold text-[13px] flex items-center justify-center gap-2 transition whitespace-nowrap"
                >
                  <span>
                    Open {session.provider === 'paystack' ? 'Paystack' : 'Flutterwave'} Checkout
                  </span>
                  <ExternalLink className="w-4 h-4" />
                </a>
              )}

              <button
                type="button"
                onClick={() => void handleVerify(false)}
                disabled={verifying}
                className="w-full py-2.5 px-4 rounded-xl bg-white/10 hover:bg-white/15 border border-white/15 text-white font-medium text-[13px] flex items-center justify-center gap-2 transition whitespace-nowrap disabled:opacity-60"
              >
                {verifying ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <RefreshCw className="w-4 h-4" />
                )}
                <span>{verifying ? 'Verifying with Gateway...' : 'Verify Payment Status'}</span>
              </button>

              {error && (
                <div className="flex items-start gap-2 rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-[12px] text-red-300">
                  <XCircle className="w-4 h-4 shrink-0 mt-0.5" />
                  <span>{error}</span>
                </div>
              )}

              <button
                type="button"
                onClick={resetSession}
                disabled={verifying}
                className="w-full py-2 px-3 rounded-xl text-white/65 hover:text-white hover:bg-white/[0.06] text-[12px] font-medium flex items-center justify-center gap-1.5 transition whitespace-nowrap disabled:opacity-50"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                <span>
                  {paymentResult === 'failed'
                    ? 'Try Again or Switch Payment Method'
                    : 'Change Provider / Method'}
                </span>
              </button>
            </div>
          ) : (
            <>
              {/* Payment Provider */}
              <div className="space-y-2">
                <label className="block text-[12px] font-medium text-white/70">
                  Select Nigerian Payment Provider
                </label>
                <div className="grid grid-cols-2 gap-2.5">
                  {(['paystack', 'flutterwave'] as const).map((p) => {
                    const active = provider === p;
                    const configured =
                      p === 'paystack' ? providerConfig?.paystack : providerConfig?.flutterwave;
                    return (
                      <button
                        key={p}
                        type="button"
                        onClick={() => {
                          setProvider(p);
                          setError(null);
                        }}
                        className={`p-3 rounded-xl border text-left transition ${
                          active
                            ? 'bg-[#25d366]/15 border-[#25d366] text-white'
                            : 'bg-white/[0.03] border-white/10 text-white/75 hover:bg-white/[0.06]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1">
                          <span className="text-[13px] font-semibold capitalize">{p}</span>
                          {configured === false && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-amber-500/20 text-amber-300">
                              Key Needed
                            </span>
                          )}
                        </div>
                        <p className="text-[11px] text-white/55 mt-0.5">
                          {p === 'paystack' ? 'Cards, Transfer, USSD' : 'Naira Cards & Bank'}
                        </p>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Payment Method */}
              <div className="space-y-2">
                <label className="block text-[12px] font-medium text-white/70">Payment Method</label>
                <div className="grid grid-cols-2 gap-2.5">
                  <button
                    type="button"
                    onClick={() => setChannel('card')}
                    className={`flex items-center gap-2 p-2.5 rounded-xl border text-[12.5px] font-medium transition whitespace-nowrap ${
                      channel === 'card'
                        ? 'bg-white/15 border-white/40 text-white'
                        : 'bg-white/[0.03] border-white/10 text-white/70 hover:bg-white/[0.06]'
                    }`}
                  >
                    <CreditCard className="w-4 h-4 shrink-0 text-[#25d366]" />
                    <span>Debit / Credit Card</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setChannel('bank_transfer')}
                    className={`flex items-center gap-2 p-2.5 rounded-xl border text-[12.5px] font-medium transition whitespace-nowrap ${
                      channel === 'bank_transfer'
                        ? 'bg-white/15 border-white/40 text-white'
                        : 'bg-white/[0.03] border-white/10 text-white/70 hover:bg-white/[0.06]'
                    }`}
                  >
                    <Building2 className="w-4 h-4 shrink-0 text-[#25d366]" />
                    <span>Bank Transfer</span>
                  </button>
                </div>
              </div>

              {providerConfig !== null && !selectedProviderReady && (
                <div className="rounded-xl bg-amber-500/10 border border-amber-500/30 p-3 flex items-start gap-2.5 text-[12px] text-amber-200">
                  <ShieldAlert className="w-4 h-4 shrink-0 mt-0.5 text-amber-400" />
                  <span>
                    {provider === 'paystack'
                      ? 'PAYSTACK_SECRET_KEY is not configured in server secrets yet. Add your sandbox or live secret key to process real NGN charges.'
                      : 'FLUTTERWAVE_SECRET_KEY is not configured in server secrets yet. Add your sandbox or live secret key to process real NGN charges.'}
                  </span>
                </div>
              )}

              {error && (
                <div className="rounded-xl bg-red-500/10 border border-red-500/30 p-3 text-[12px] text-red-300">
                  {error}
                </div>
              )}

              <button
                type="button"
                onClick={handleInitialize}
                disabled={initializing || configLoading || !selectedProviderReady}
                className="w-full py-3 rounded-xl bg-[#25d366] hover:bg-[#22c55e] text-[#06180b] font-semibold text-[13.5px] flex items-center justify-center gap-2 transition whitespace-nowrap disabled:opacity-50 disabled:cursor-not-allowed"
              >
                {(initializing || configLoading) && <Loader2 className="w-4 h-4 animate-spin" />}
                <span>
                  {configLoading
                    ? 'Checking Gateway...'
                    : initializing
                    ? 'Connecting to Gateway...'
                    : !selectedProviderReady
                    ? `${provider === 'paystack' ? 'Paystack' : 'Flutterwave'} Key Required`
                    : `Pay ${formatNgn(order.amountNgn)} via ${provider === 'paystack' ? 'Paystack' : 'Flutterwave'}`}
                </span>
              </button>
            </>
          )}

          <p className="text-[11px] text-center text-white/45">
            Payments are verified server-side via signed webhooks before unlocking entitlements.
          </p>
        </div>
      </div>
    </div>
  );
};
