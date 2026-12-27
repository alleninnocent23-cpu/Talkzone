import crypto from 'node:crypto';
import { and, desc, eq, isNull } from 'drizzle-orm';
import { db } from '../db/index.ts';
import {
  auditLogs,
  businessProfiles,
  paymentTransactions,
  storeItems,
  subscriptions,
  userEntitlements,
  users,
} from '../db/schema.ts';
import {
  BUSINESS_PLANS,
  DEFAULT_STORE_ITEMS,
  SUBSCRIPTION_PLANS,
  getStoreItemById,
  isTierAtLeast,
  type BusinessPlanTier,
  type PaymentChannel,
  type PaymentProvider,
  type PaymentPurpose,
  type SubscriptionTier,
} from './monetizationCatalog.ts';

export function getProviderConfigStatus() {
  const paystackConfigured = Boolean(process.env['PAYSTACK_SECRET_KEY']?.trim());
  const flutterwaveConfigured = Boolean(process.env['FLUTTERWAVE_SECRET_KEY']?.trim());
  return {
    currency: 'NGN',
    providers: {
      paystack: {
        configured: paystackConfigured,
        publicKey: process.env['PAYSTACK_PUBLIC_KEY']?.trim() || null,
        channels: ['card', 'bank_transfer'],
      },
      flutterwave: {
        configured: flutterwaveConfigured,
        publicKey: process.env['FLUTTERWAVE_PUBLIC_KEY']?.trim() || null,
        channels: ['card', 'bank_transfer'],
      },
    },
  };
}

export function isSafeExternalUrl(raw: string | null | undefined): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'https:' || parsed.protocol === 'http:';
  } catch {
    return false;
  }
}

export function getClientIp(req: { ip?: string; headers?: Record<string, string | string[] | undefined> }): string {
  const fwd = req.headers?.['x-forwarded-for'];
  if (typeof fwd === 'string' && fwd.trim()) {
    return fwd.split(',')[0].trim().slice(0, 64);
  }
  return (req.ip || 'unknown').slice(0, 64);
}

export async function writeAuditLog(params: {
  actorUserId?: number | null;
  action: string;
  targetType: string;
  targetId: string;
  metadata?: Record<string, unknown> | null;
  ipAddress?: string | null;
}): Promise<void> {
  try {
    await db.insert(auditLogs).values({
      actorUserId: params.actorUserId ?? null,
      action: params.action,
      targetType: params.targetType,
      targetId: params.targetId,
      metadata: params.metadata ?? null,
      ipAddress: params.ipAddress ?? null,
    });
  } catch (err) {
    console.error('writeAuditLog failed:', err);
  }
}

export async function seedDefaultStoreItems(): Promise<void> {
  for (const item of DEFAULT_STORE_ITEMS) {
    await db
      .insert(storeItems)
      .values({
        id: item.id,
        category: item.category,
        title: item.title,
        description: item.description,
        priceNgn: item.priceNgn,
        includedInTier: item.includedInTier,
        previewConfig: item.previewConfig,
        active: true,
        sortOrder: item.sortOrder,
      })
      .onConflictDoUpdate({
        target: storeItems.id,
        set: {
          category: item.category,
          title: item.title,
          description: item.description,
          priceNgn: item.priceNgn,
          includedInTier: item.includedInTier,
          previewConfig: item.previewConfig,
          sortOrder: item.sortOrder,
        },
      });
  }
}

export async function syncUserMonetizationState(userId: number) {
  const now = new Date();
  const [userRow] = await db.select().from(users).where(eq(users.id, userId)).limit(1);
  if (!userRow) return null;

  let currentUser = userRow;

  // Enforce automatic downgrade when subscription period expires
  if (
    currentUser.subscriptionTier !== 'free' &&
    currentUser.subscriptionExpiresAt &&
    currentUser.subscriptionExpiresAt.getTime() <= now.getTime()
  ) {
    const ownedRows = await db
      .select({ itemId: userEntitlements.itemId })
      .from(userEntitlements)
      .where(eq(userEntitlements.userId, userId));
    const ownedIds = new Set(ownedRows.map((r) => r.itemId));

    const clearIfUnowned = (id: string | null) => (id && ownedIds.has(id) ? id : null);

    const [downgraded] = await db
      .update(users)
      .set({
        subscriptionTier: 'free',
        subscriptionStatus: 'expired',
        subscriptionCancelAtPeriodEnd: false,
        equippedBadgeId: clearIfUnowned(currentUser.equippedBadgeId),
        equippedFrameId: clearIfUnowned(currentUser.equippedFrameId),
        equippedEffectId: clearIfUnowned(currentUser.equippedEffectId),
        equippedThemeId: clearIfUnowned(currentUser.equippedThemeId),
        updatedAt: now,
      })
      .where(eq(users.id, userId))
      .returning();

    if (downgraded) currentUser = downgraded;

    await db
      .update(subscriptions)
      .set({
        tier: 'free',
        status: 'expired',
        cancelAtPeriodEnd: false,
        updatedAt: now,
      })
      .where(eq(subscriptions.userId, userId));

    await writeAuditLog({
      actorUserId: userId,
      action: 'subscription.expired',
      targetType: 'user',
      targetId: String(userId),
      metadata: { previousTier: userRow.subscriptionTier },
    });
  }

  // Enforce business plan expiry if applicable
  const [bizRow] = await db
    .select()
    .from(businessProfiles)
    .where(eq(businessProfiles.userId, userId))
    .limit(1);

  let activeBiz = bizRow ?? null;
  if (
    activeBiz &&
    activeBiz.planStatus === 'active' &&
    activeBiz.planExpiresAt &&
    activeBiz.planExpiresAt.getTime() <= now.getTime()
  ) {
    const [expiredBiz] = await db
      .update(businessProfiles)
      .set({ planStatus: 'expired', updatedAt: now })
      .where(eq(businessProfiles.id, activeBiz.id))
      .returning();
    if (expiredBiz) activeBiz = expiredBiz;
  }

  return {
    user: currentUser,
    businessProfile: activeBiz,
    businessVerified: Boolean(
      activeBiz && activeBiz.verificationStatus === 'verified' && activeBiz.planStatus === 'active'
    ),
    businessName: activeBiz?.businessName ?? null,
  };
}

export async function getUserOwnedItemIds(userId: number): Promise<Set<string>> {
  const rows = await db
    .select({ itemId: userEntitlements.itemId })
    .from(userEntitlements)
    .where(eq(userEntitlements.userId, userId));
  return new Set(rows.map((r) => r.itemId));
}

export function canUserAccessStoreItem(params: {
  tier: SubscriptionTier;
  ownedIds: Set<string>;
  itemId: string;
  includedInTier: string | null;
}): boolean {
  if (params.ownedIds.has(params.itemId)) return true;
  if (params.includedInTier === 'plus' || params.includedInTier === 'pro') {
    return isTierAtLeast(params.tier, params.includedInTier);
  }
  return false;
}

export function resolveAuthoritativeOrder(
  purpose: PaymentPurpose,
  targetId: string
): { amountNgn: number; title: string } | null {
  if (purpose === 'subscription') {
    const plan = SUBSCRIPTION_PLANS.find((p) => p.id === targetId && p.priceNgn > 0);
    if (!plan) return null;
    return { amountNgn: plan.priceNgn, title: plan.name };
  }
  if (purpose === 'store_item') {
    const item = getStoreItemById(targetId);
    if (!item || item.priceNgn <= 0) return null;
    return { amountNgn: item.priceNgn, title: item.title };
  }
  if (purpose === 'business_plan') {
    const plan = BUSINESS_PLANS.find((p) => p.id === targetId);
    if (!plan) return null;
    return { amountNgn: plan.priceNgn, title: plan.name };
  }
  return null;
}

// ============================================================
// PAYSTACK & FLUTTERWAVE ADAPTERS (NGN)
// ============================================================

export async function initializePaystackPayment(params: {
  email: string;
  amountNgn: number;
  reference: string;
  callbackUrl: string;
  channel: PaymentChannel;
  metadata: Record<string, unknown>;
}): Promise<{ authorizationUrl: string; accessCode?: string }> {
  const secret = process.env['PAYSTACK_SECRET_KEY']?.trim();
  if (!secret) {
    throw Object.assign(new Error('PAYSTACK_NOT_CONFIGURED'), { code: 'PROVIDER_NOT_CONFIGURED' });
  }

  const channels =
    params.channel === 'bank_transfer' ? ['bank_transfer', 'bank', 'ussd'] : ['card'];

  const resp = await fetch('https://api.paystack.co/transaction/initialize', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      email: params.email,
      amount: Math.round(params.amountNgn * 100), // kobo
      currency: 'NGN',
      reference: params.reference,
      callback_url: params.callbackUrl,
      channels,
      metadata: params.metadata,
    }),
  });

  const json = (await resp.json().catch(() => ({}))) as {
    status?: boolean;
    message?: string;
    data?: { authorization_url?: string; access_code?: string };
  };

  if (!resp.ok || !json.status || !json.data?.authorization_url) {
    throw new Error(json.message || `Paystack initialization failed (${resp.status})`);
  }

  return {
    authorizationUrl: json.data.authorization_url,
    accessCode: json.data.access_code,
  };
}

export async function verifyPaystackPayment(reference: string): Promise<{
  status: 'success' | 'failed' | 'pending';
  amountNgn: number;
  currency: string;
  channel: string;
  providerTxId: string | null;
  failureReason: string | null;
  raw: Record<string, unknown>;
}> {
  const secret = process.env['PAYSTACK_SECRET_KEY']?.trim();
  if (!secret) {
    throw Object.assign(new Error('PAYSTACK_NOT_CONFIGURED'), { code: 'PROVIDER_NOT_CONFIGURED' });
  }

  const resp = await fetch(
    `https://api.paystack.co/transaction/verify/${encodeURIComponent(reference)}`,
    {
      headers: { Authorization: `Bearer ${secret}` },
    }
  );
  const json = (await resp.json().catch(() => ({}))) as {
    status?: boolean;
    message?: string;
    data?: {
      id?: number | string;
      status?: string;
      amount?: number;
      currency?: string;
      channel?: string;
      gateway_response?: string;
    };
  };

  if (!resp.ok || !json.data) {
    throw new Error(json.message || `Paystack verification failed (${resp.status})`);
  }

  const psStatus = String(json.data.status || '').toLowerCase();
  const mappedStatus =
    psStatus === 'success' ? 'success' : psStatus === 'failed' || psStatus === 'abandoned' || psStatus === 'reversed' ? 'failed' : 'pending';

  return {
    status: mappedStatus,
    amountNgn: Math.round(Number(json.data.amount || 0) / 100),
    currency: String(json.data.currency || 'NGN').toUpperCase(),
    channel: String(json.data.channel || 'card'),
    providerTxId: json.data.id != null ? String(json.data.id) : null,
    failureReason:
      mappedStatus === 'failed' ? json.data.gateway_response || `Paystack status: ${psStatus}` : null,
    raw: json.data as unknown as Record<string, unknown>,
  };
}

export function verifyPaystackSignature(rawBody: Buffer, signatureHeader: string | undefined): boolean {
  const secret = process.env['PAYSTACK_SECRET_KEY']?.trim();
  if (!secret || !signatureHeader || !rawBody || rawBody.length === 0) return false;
  const computed = crypto.createHmac('sha512', secret).update(rawBody).digest('hex');
  try {
    const a = Buffer.from(computed, 'hex');
    const b = Buffer.from(signatureHeader.trim(), 'hex');
    return a.length === b.length && crypto.timingSafeEqual(a, b);
  } catch {
    return false;
  }
}

export async function refundPaystackTransaction(referenceOrId: string, amountNgn?: number): Promise<boolean> {
  const secret = process.env['PAYSTACK_SECRET_KEY']?.trim();
  if (!secret) return false;
  const resp = await fetch('https://api.paystack.co/refund', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      transaction: referenceOrId,
      ...(amountNgn ? { amount: Math.round(amountNgn * 100) } : {}),
      currency: 'NGN',
    }),
  });
  const json = (await resp.json().catch(() => ({}))) as { status?: boolean };
  return Boolean(resp.ok && json.status);
}

export async function initializeFlutterwavePayment(params: {
  email: string;
  name: string;
  amountNgn: number;
  reference: string;
  redirectUrl: string;
  channel: PaymentChannel;
  title: string;
  metadata: Record<string, unknown>;
}): Promise<{ authorizationUrl: string }> {
  const secret = process.env['FLUTTERWAVE_SECRET_KEY']?.trim();
  if (!secret) {
    throw Object.assign(new Error('FLUTTERWAVE_NOT_CONFIGURED'), { code: 'PROVIDER_NOT_CONFIGURED' });
  }

  const paymentOptions =
    params.channel === 'bank_transfer' ? 'banktransfer,ussd,account' : 'card';

  const resp = await fetch('https://api.flutterwave.com/v3/payments', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${secret}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      tx_ref: params.reference,
      amount: params.amountNgn,
      currency: 'NGN',
      redirect_url: params.redirectUrl,
      payment_options: paymentOptions,
      customer: {
        email: params.email,
        name: params.name,
      },
      customizations: {
        title: 'VibeChat Checkout',
        description: params.title,
      },
      meta: params.metadata,
    }),
  });

  const json = (await resp.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    data?: { link?: string };
  };

  if (!resp.ok || json.status !== 'success' || !json.data?.link) {
    throw new Error(json.message || `Flutterwave initialization failed (${resp.status})`);
  }

  return { authorizationUrl: json.data.link };
}

export async function verifyFlutterwavePayment(reference: string): Promise<{
  status: 'success' | 'failed' | 'pending';
  amountNgn: number;
  currency: string;
  channel: string;
  providerTxId: string | null;
  failureReason: string | null;
  raw: Record<string, unknown>;
}> {
  const secret = process.env['FLUTTERWAVE_SECRET_KEY']?.trim();
  if (!secret) {
    throw Object.assign(new Error('FLUTTERWAVE_NOT_CONFIGURED'), { code: 'PROVIDER_NOT_CONFIGURED' });
  }

  const resp = await fetch(
    `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(reference)}`,
    {
      headers: { Authorization: `Bearer ${secret}` },
    }
  );
  const json = (await resp.json().catch(() => ({}))) as {
    status?: string;
    message?: string;
    data?: {
      id?: number | string;
      status?: string;
      amount?: number;
      currency?: string;
      payment_type?: string;
      processor_response?: string;
    };
  };

  if (!resp.ok || !json.data) {
    throw new Error(json.message || `Flutterwave verification failed (${resp.status})`);
  }

  const fwStatus = String(json.data.status || '').toLowerCase();
  const mappedStatus =
    fwStatus === 'successful'
      ? 'success'
      : fwStatus === 'failed' || fwStatus === 'cancelled'
      ? 'failed'
      : 'pending';

  return {
    status: mappedStatus,
    amountNgn: Math.round(Number(json.data.amount || 0)),
    currency: String(json.data.currency || 'NGN').toUpperCase(),
    channel: String(json.data.payment_type || 'card'),
    providerTxId: json.data.id != null ? String(json.data.id) : null,
    failureReason:
      mappedStatus === 'failed'
        ? json.data.processor_response || `Flutterwave status: ${fwStatus}`
        : null,
    raw: json.data as unknown as Record<string, unknown>,
  };
}

export function verifyFlutterwaveWebhookHash(headerHash: string | undefined): boolean {
  const expected = process.env['FLUTTERWAVE_SECRET_HASH']?.trim();
  if (!expected || !headerHash) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(headerHash.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function refundFlutterwaveTransaction(providerTxId: string, amountNgn?: number): Promise<boolean> {
  const secret = process.env['FLUTTERWAVE_SECRET_KEY']?.trim();
  if (!secret || !providerTxId) return false;
  const resp = await fetch(
    `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(providerTxId)}/refund`,
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${secret}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(amountNgn ? { amount: amountNgn } : {}),
    }
  );
  const json = (await resp.json().catch(() => ({}))) as { status?: string };
  return Boolean(resp.ok && json.status === 'success');
}

// ============================================================
// IDEMPOTENT TRANSACTION FULFILLMENT & REFUND REVOCATION
// ============================================================

export async function fulfillVerifiedTransaction(params: {
  reference: string;
  verifiedAmountNgn: number;
  verifiedCurrency: string;
  providerTxId: string | null;
  channel: string;
  providerPayload: Record<string, unknown>;
  ipAddress?: string;
}) {
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.reference, params.reference))
      .limit(1);

    if (!existing) {
      return { ok: false as const, error: 'Transaction not found', statusCode: 404 };
    }

    if (existing.status === 'refunded') {
      return { ok: false as const, error: 'Transaction was refunded', statusCode: 409, transaction: existing };
    }

    // Strict server amount & currency check (protect against amount tampering)
    if (
      params.verifiedCurrency !== existing.currency ||
      params.verifiedAmountNgn < existing.amountNgn
    ) {
      const [failedTx] = await tx
        .update(paymentTransactions)
        .set({
          status: 'failed',
          failureReason: `Amount/currency mismatch (expected ${existing.amountNgn} ${existing.currency}, got ${params.verifiedAmountNgn} ${params.verifiedCurrency})`,
          providerPayload: params.providerPayload,
          updatedAt: new Date(),
        })
        .where(eq(paymentTransactions.id, existing.id))
        .returning();

      return { ok: false as const, error: 'Amount mismatch rejected', statusCode: 400, transaction: failedTx };
    }

    // Atomic claim: only fulfill if fulfilledAt IS NULL (duplicate webhook / replay defense)
    const now = new Date();
    const [claimed] = await tx
      .update(paymentTransactions)
      .set({
        status: 'success',
        providerTxId: params.providerTxId || existing.providerTxId,
        channel: params.channel || existing.channel,
        providerPayload: params.providerPayload,
        verifiedAt: existing.verifiedAt ?? now,
        fulfilledAt: existing.fulfilledAt ?? now,
        failureReason: null,
        updatedAt: now,
      })
      .where(and(eq(paymentTransactions.id, existing.id), isNull(paymentTransactions.fulfilledAt)))
      .returning();

    if (!claimed) {
      // Already fulfilled earlier — idempotent return
      return { ok: true as const, alreadyFulfilled: true, transaction: existing };
    }

    if (claimed.purpose === 'subscription') {
      const tier = (claimed.targetId === 'pro' ? 'pro' : 'plus') as SubscriptionTier;
      const [existingSub] = await tx
        .select()
        .from(subscriptions)
        .where(eq(subscriptions.userId, claimed.userId))
        .limit(1);
      const [existingUser] = await tx
        .select({
          subscriptionTier: users.subscriptionTier,
          subscriptionExpiresAt: users.subscriptionExpiresAt,
        })
        .from(users)
        .where(eq(users.id, claimed.userId))
        .limit(1);

      const candidateEndMs = Math.max(
        existingSub?.tier === tier && existingSub.currentPeriodEnd
          ? existingSub.currentPeriodEnd.getTime()
          : 0,
        existingUser?.subscriptionTier === tier && existingUser.subscriptionExpiresAt
          ? existingUser.subscriptionExpiresAt.getTime()
          : 0
      );
      const baseDate = candidateEndMs > now.getTime() ? new Date(candidateEndMs) : now;
      const nextPeriodEnd = new Date(baseDate.getTime() + 30 * 24 * 60 * 60 * 1000);

      await tx
        .insert(subscriptions)
        .values({
          userId: claimed.userId,
          tier,
          status: 'active',
          provider: claimed.provider,
          amountNgn: claimed.amountNgn,
          currentPeriodStart: now,
          currentPeriodEnd: nextPeriodEnd,
          cancelAtPeriodEnd: false,
          cancelledAt: null,
          lastTransactionId: claimed.id,
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: subscriptions.userId,
          set: {
            tier,
            status: 'active',
            provider: claimed.provider,
            amountNgn: claimed.amountNgn,
            currentPeriodStart: now,
            currentPeriodEnd: nextPeriodEnd,
            cancelAtPeriodEnd: false,
            cancelledAt: null,
            lastTransactionId: claimed.id,
            updatedAt: now,
          },
        });

      await tx
        .update(users)
        .set({
          subscriptionTier: tier,
          subscriptionStatus: 'active',
          subscriptionExpiresAt: nextPeriodEnd,
          subscriptionCancelAtPeriodEnd: false,
          updatedAt: now,
        })
        .where(eq(users.id, claimed.userId));
    } else if (claimed.purpose === 'store_item') {
      await tx
        .insert(userEntitlements)
        .values({
          userId: claimed.userId,
          itemId: claimed.targetId,
          source: 'purchase',
          transactionId: claimed.id,
          grantedAt: now,
        })
        .onConflictDoNothing();
    } else if (claimed.purpose === 'business_plan') {
      const planTier = (claimed.targetId === 'growth' ? 'growth' : 'starter') as Exclude<BusinessPlanTier, 'none'>;
      const [userRow] = await tx
        .select()
        .from(users)
        .where(eq(users.id, claimed.userId))
        .limit(1);

      const [existingBiz] = await tx
        .select()
        .from(businessProfiles)
        .where(eq(businessProfiles.userId, claimed.userId))
        .limit(1);

      const baseDate =
        existingBiz?.planExpiresAt &&
        existingBiz.planExpiresAt.getTime() > now.getTime() &&
        existingBiz.planTier === planTier
          ? existingBiz.planExpiresAt
          : now;
      const expiresAt = new Date(baseDate.getTime() + 30 * 24 * 60 * 60 * 1000);

      await tx
        .insert(businessProfiles)
        .values({
          userId: claimed.userId,
          businessName: userRow?.displayName || 'My VibeChat Business',
          category: 'Retail & Commerce',
          planTier,
          planStatus: 'active',
          planExpiresAt: expiresAt,
          supportEmail: userRow?.email || '',
          phone: userRow?.phone || '',
          updatedAt: now,
        })
        .onConflictDoUpdate({
          target: businessProfiles.userId,
          set: {
            planTier,
            planStatus: 'active',
            planExpiresAt: expiresAt,
            updatedAt: now,
          },
        });
    }

    await tx.insert(auditLogs).values({
      actorUserId: claimed.userId,
      action: `payment.fulfilled.${claimed.purpose}`,
      targetType: 'payment_transaction',
      targetId: String(claimed.id),
      metadata: {
        reference: claimed.reference,
        provider: claimed.provider,
        amountNgn: claimed.amountNgn,
        targetId: claimed.targetId,
      },
      ipAddress: params.ipAddress ?? null,
    });

    return { ok: true as const, alreadyFulfilled: false, transaction: claimed };
  });
}

export async function recordFailedTransaction(params: {
  reference: string;
  failureReason: string;
  providerPayload?: Record<string, unknown>;
  ipAddress?: string;
}) {
  const now = new Date();
  const safeReason = (params.failureReason || 'Payment failed').slice(0, 300);
  const [updated] = await db
    .update(paymentTransactions)
    .set({
      status: 'failed',
      failureReason: safeReason,
      providerPayload: params.providerPayload ?? null,
      updatedAt: now,
    })
    .where(
      and(
        eq(paymentTransactions.reference, params.reference),
        isNull(paymentTransactions.fulfilledAt)
      )
    )
    .returning();

  if (updated) {
    await writeAuditLog({
      actorUserId: updated.userId,
      action: 'payment.failed',
      targetType: 'payment_transaction',
      targetId: String(updated.id),
      metadata: { reference: updated.reference, reason: params.failureReason },
      ipAddress: params.ipAddress,
    });
  }
  return updated ?? null;
}

export async function revokeRefundedTransaction(params: {
  transactionId: number;
  actorUserId: number;
  reason?: string;
  ipAddress?: string;
}) {
  const now = new Date();
  return await db.transaction(async (tx) => {
    const [existing] = await tx
      .select()
      .from(paymentTransactions)
      .where(eq(paymentTransactions.id, params.transactionId))
      .limit(1);

    if (!existing) {
      return { ok: false as const, error: 'Transaction not found', statusCode: 404 };
    }
    if (existing.status !== 'success') {
      return { ok: false as const, error: 'Only successful transactions can be refunded', statusCode: 400 };
    }

    const [refunded] = await tx
      .update(paymentTransactions)
      .set({
        status: 'refunded',
        refundedAt: now,
        failureReason: params.reason || 'Refunded by administrator',
        updatedAt: now,
      })
      .where(eq(paymentTransactions.id, existing.id))
      .returning();

    if (existing.purpose === 'store_item') {
      await tx
        .delete(userEntitlements)
        .where(
          and(
            eq(userEntitlements.userId, existing.userId),
            eq(userEntitlements.itemId, existing.targetId),
            eq(userEntitlements.transactionId, existing.id)
          )
        );
      const [txUser] = await tx
        .select({
          equippedBadgeId: users.equippedBadgeId,
          equippedFrameId: users.equippedFrameId,
          equippedEffectId: users.equippedEffectId,
          equippedThemeId: users.equippedThemeId,
        })
        .from(users)
        .where(eq(users.id, existing.userId))
        .limit(1);
      if (txUser) {
        await tx
          .update(users)
          .set({
            equippedBadgeId: txUser.equippedBadgeId === existing.targetId ? null : txUser.equippedBadgeId,
            equippedFrameId: txUser.equippedFrameId === existing.targetId ? null : txUser.equippedFrameId,
            equippedEffectId: txUser.equippedEffectId === existing.targetId ? null : txUser.equippedEffectId,
            equippedThemeId: txUser.equippedThemeId === existing.targetId ? null : txUser.equippedThemeId,
            updatedAt: now,
          })
          .where(eq(users.id, existing.userId));
      }
    } else if (existing.purpose === 'subscription') {
      await tx
        .update(subscriptions)
        .set({
          tier: 'free',
          status: 'cancelled',
          cancelAtPeriodEnd: false,
          cancelledAt: now,
          updatedAt: now,
        })
        .where(eq(subscriptions.userId, existing.userId));

      await tx
        .update(users)
        .set({
          subscriptionTier: 'free',
          subscriptionStatus: 'cancelled',
          subscriptionExpiresAt: now,
          subscriptionCancelAtPeriodEnd: false,
          updatedAt: now,
        })
        .where(eq(users.id, existing.userId));
    } else if (existing.purpose === 'business_plan') {
      await tx
        .update(businessProfiles)
        .set({
          planTier: 'none',
          planStatus: 'cancelled',
          verificationStatus: 'unverified',
          updatedAt: now,
        })
        .where(eq(businessProfiles.userId, existing.userId));
    }

    await tx.insert(auditLogs).values({
      actorUserId: params.actorUserId,
      action: 'admin.payment.refunded',
      targetType: 'payment_transaction',
      targetId: String(existing.id),
      metadata: {
        reference: existing.reference,
        amountNgn: existing.amountNgn,
        targetUserId: existing.userId,
        reason: params.reason || 'Admin refund',
      },
      ipAddress: params.ipAddress ?? null,
    });

    return { ok: true as const, transaction: refunded };
  });
}

export async function getSubscriptionSummaryForUser(userId: number) {
  const synced = await syncUserMonetizationState(userId);
  if (!synced) return null;
  const [sub] = await db
    .select()
    .from(subscriptions)
    .where(eq(subscriptions.userId, userId))
    .limit(1);

  const tier = synced.user.subscriptionTier as SubscriptionTier;
  return {
    tier,
    status: (synced.user.subscriptionStatus || sub?.status || 'active') as
      | 'active'
      | 'cancelled'
      | 'expired',
    provider: sub?.provider ?? null,
    amountNgn: sub?.amountNgn ?? 0,
    currentPeriodStart: sub?.currentPeriodStart?.toISOString() ?? null,
    currentPeriodEnd:
      synced.user.subscriptionExpiresAt?.toISOString() ??
      sub?.currentPeriodEnd?.toISOString() ??
      null,
    cancelAtPeriodEnd: Boolean(synced.user.subscriptionCancelAtPeriodEnd),
    cancelledAt: sub?.cancelledAt?.toISOString() ?? null,
    isAdFree: tier === 'plus' || tier === 'pro',
  };
}

export async function getRecentTransactionsForUser(userId: number) {
  const rows = await db
    .select()
    .from(paymentTransactions)
    .where(eq(paymentTransactions.userId, userId))
    .orderBy(desc(paymentTransactions.createdAt))
    .limit(60);

  return rows.map((r) => ({
    id: r.id,
    reference: r.reference,
    provider: r.provider as PaymentProvider,
    providerTxId: r.providerTxId,
    userId: r.userId,
    purpose: r.purpose as PaymentPurpose,
    targetId: r.targetId,
    amountNgn: r.amountNgn,
    currency: r.currency,
    channel: r.channel,
    status: r.status as 'pending' | 'success' | 'failed' | 'refunded',
    failureReason: r.failureReason,
    verifiedAt: r.verifiedAt?.toISOString() ?? null,
    refundedAt: r.refundedAt?.toISOString() ?? null,
    createdAt: r.createdAt.toISOString(),
  }));
}
