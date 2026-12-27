export type SubscriptionTier = 'free' | 'plus' | 'pro';
export type SubscriptionStatus = 'active' | 'cancelled' | 'expired';
export type PaymentProvider = 'paystack' | 'flutterwave';
export type PaymentChannel = 'card' | 'bank_transfer';
export type PaymentPurpose = 'subscription' | 'store_item' | 'business_plan';
export type PaymentStatus = 'pending' | 'success' | 'failed' | 'refunded';

export type StoreCategory =
  | 'sticker_pack'
  | 'animated_reaction'
  | 'theme'
  | 'wallpaper'
  | 'profile_frame'
  | 'profile_effect'
  | 'profile_badge';

export type BusinessPlanTier = 'none' | 'starter' | 'growth';

export interface SubscriptionPlanSpec {
  id: SubscriptionTier;
  name: string;
  tagline: string;
  priceNgn: number;
  billingCycleDays: number;
  badgeLabel: string;
  accentColor: string;
  features: string[];
  highlighted?: boolean;
}

export const SUBSCRIPTION_PLANS: SubscriptionPlanSpec[] = [
  {
    id: 'free',
    name: 'Free',
    tagline: 'Essential private & group messaging',
    priceNgn: 0,
    billingCycleDays: 0,
    badgeLabel: 'Starter',
    accentColor: '#9ca3af',
    features: [
      'Basic encrypted messaging',
      'Voice and video calls',
      'Group chats & communities',
      '24-hour status updates',
      'Standard sticker collection',
      'Basic profile customization',
    ],
  },
  {
    id: 'plus',
    name: 'VibeChat Plus',
    tagline: 'Ad-free expression & custom themes',
    priceNgn: 500,
    billingCycleDays: 30,
    badgeLabel: 'Plus',
    accentColor: '#25d366',
    highlighted: true,
    features: [
      'Exclusive themes & bubble palettes',
      'Premium sticker packs included',
      'Custom chat backgrounds & wallpapers',
      'Premium Plus profile badge',
      'Advanced profile customization & frames',
      '100% advertisement-free Discover feed',
    ],
  },
  {
    id: 'pro',
    name: 'VibeChat Pro',
    tagline: 'Creator power tools & deep insights',
    priceNgn: 1000,
    billingCycleDays: 30,
    badgeLabel: 'Pro',
    accentColor: '#f59e0b',
    features: [
      'Everything in VibeChat Plus',
      'Pro frames, stardust effects & crown badge',
      'Additional group management tools (slow mode & analytics)',
      'Professional profile spotlight tools',
      'Advanced account insights dashboard',
      'Priority support & early feature drops',
    ],
  },
];

export interface BusinessPlanSpec {
  id: Exclude<BusinessPlanTier, 'none'>;
  name: string;
  priceNgn: number;
  billingCycleDays: number;
  description: string;
  features: string[];
}

export const BUSINESS_PLANS: BusinessPlanSpec[] = [
  {
    id: 'starter',
    name: 'Business Starter',
    priceNgn: 2500,
    billingCycleDays: 30,
    description: 'Essential storefront identity & customer replies',
    features: [
      'Professional business profile & hours',
      'Greeting & away auto-message templates',
      'Up to 10 quick-reply chat shortcuts',
      'Basic profile views & inquiry analytics',
    ],
  },
  {
    id: 'growth',
    name: 'Business Verified Growth',
    priceNgn: 5000,
    billingCycleDays: 30,
    description: 'Verified seal, announcements & priority tools',
    features: [
      'Everything in Business Starter',
      'Eligible for Verified Business badge review',
      'Public business announcements feed card',
      'Unlimited quick replies & full customer stats',
    ],
  },
];

export const STORE_CATEGORY_LABELS: Record<StoreCategory, string> = {
  sticker_pack: 'Sticker Packs',
  animated_reaction: 'Animated Reactions',
  theme: 'Exclusive Themes',
  wallpaper: 'Chat Wallpapers',
  profile_frame: 'Profile Frames',
  profile_effect: 'Profile Effects',
  profile_badge: 'Digital Badges',
};

export interface DefaultStoreItemSeed {
  id: string;
  category: StoreCategory;
  title: string;
  description: string;
  priceNgn: number;
  includedInTier: 'plus' | 'pro' | null;
  sortOrder: number;
  previewConfig: Record<string, unknown>;
}

export const DEFAULT_STORE_ITEMS: DefaultStoreItemSeed[] = [
  // Sticker Packs
  {
    id: 'pack-naija-vibes',
    category: 'sticker_pack',
    title: 'Naija Vibes Pack',
    description: '6 expressive Naija slang sound stickers for lively chats.',
    priceNgn: 350,
    includedInTier: 'plus',
    sortOrder: 10,
    previewConfig: {
      sectionName: 'Naija Vibes',
      stickers: [
        { id: 'nv-1', label: 'No Wahala', emoji: '🫡', bg: 'linear-gradient(135deg,#059669,#14532d)', soundPreset: 'chime' },
        { id: 'nv-2', label: 'Omo!', emoji: '🤯', bg: 'linear-gradient(135deg,#ea580c,#991b1b)', soundPreset: 'airhorn' },
        { id: 'nv-3', label: 'Correct!', emoji: '💯', bg: 'linear-gradient(135deg,#16a34a,#0f766e)', soundPreset: 'pop' },
        { id: 'nv-4', label: 'Chop Life', emoji: '🥂', bg: 'linear-gradient(135deg,#d97706,#92400e)', soundPreset: 'sparkle' },
        { id: 'nv-5', label: 'Sabi', emoji: '🧠', bg: 'linear-gradient(135deg,#2563eb,#1e3a8a)', soundPreset: 'laugh' },
        { id: 'nv-6', label: 'Gbedu', emoji: '🥁', bg: 'linear-gradient(135deg,#db2777,#7e22ce)', soundPreset: 'bass' },
      ],
    },
  },
  {
    id: 'pack-neon-cyber',
    category: 'sticker_pack',
    title: 'Neon Cyber Pack',
    description: 'High-contrast synth sound stickers with glowing gradients.',
    priceNgn: 450,
    includedInTier: 'pro',
    sortOrder: 11,
    previewConfig: {
      sectionName: 'Neon Cyber',
      stickers: [
        { id: 'nc-1', label: 'Overdrive', emoji: '⚡', bg: 'linear-gradient(135deg,#06b6d4,#3b82f6)', soundPreset: 'sparkle' },
        { id: 'nc-2', label: 'Laser GG', emoji: '🕹️', bg: 'linear-gradient(135deg,#8b5cf6,#ec4899)', soundPreset: 'pop' },
        { id: 'nc-3', label: 'Drop Bass', emoji: '🔊', bg: 'linear-gradient(135deg,#f43f5e,#9f1239)', soundPreset: 'bass' },
        { id: 'nc-4', label: 'Hyper', emoji: '🛸', bg: 'linear-gradient(135deg,#10b981,#0284c7)', soundPreset: 'chime' },
      ],
    },
  },
  {
    id: 'pack-afro-groove',
    category: 'sticker_pack',
    title: 'Afro Groove Legends',
    description: 'Collector dance & celebration sound stickers.',
    priceNgn: 400,
    includedInTier: null,
    sortOrder: 12,
    previewConfig: {
      sectionName: 'Afro Groove',
      stickers: [
        { id: 'ag-1', label: 'Vibe Check', emoji: '🕺', bg: 'linear-gradient(135deg,#f59e0b,#b45309)', soundPreset: 'bass' },
        { id: 'ag-2', label: 'Crown Me', emoji: '👑', bg: 'linear-gradient(135deg,#eab308,#713f12)', soundPreset: 'sparkle' },
        { id: 'ag-3', label: 'Fire Jam', emoji: '🎺', bg: 'linear-gradient(135deg,#ef4444,#b91c1c)', soundPreset: 'airhorn' },
        { id: 'ag-4', label: 'Pure Joy', emoji: '🥳', bg: 'linear-gradient(135deg,#22c55e,#15803d)', soundPreset: 'laugh' },
      ],
    },
  },

  // Animated Reactions
  {
    id: 'react-golden-burst',
    category: 'animated_reaction',
    title: 'Golden Burst Reactions',
    description: 'Unlock glowing gold & trophy animated message reactions.',
    priceNgn: 300,
    includedInTier: 'plus',
    sortOrder: 20,
    previewConfig: {
      emojis: ['🏆', '💎', '👑', '⚡', '🫶', '✨'],
      glowColor: '#f59e0b',
    },
  },
  {
    id: 'react-confetti-pop',
    category: 'animated_reaction',
    title: 'Party Confetti Reactions',
    description: 'Expressive celebration reactions for group moments.',
    priceNgn: 350,
    includedInTier: null,
    sortOrder: 21,
    previewConfig: {
      emojis: ['🪩', '🥂', '🎊', '🌟', '💃', '🤩'],
      glowColor: '#ec4899',
    },
  },

  // Exclusive Themes
  {
    id: 'theme-lagos-gold',
    category: 'theme',
    title: 'Lagos Dusk Gold',
    description: 'Warm amber accent (#f59e0b) paired with deep dusk bubbles.',
    priceNgn: 400,
    includedInTier: 'plus',
    sortOrder: 30,
    previewConfig: {
      accentColor: '#f59e0b',
      bubbleColor: '#3b2610',
      gradient: 'linear-gradient(135deg, #f59e0b, #78350f)',
    },
  },
  {
    id: 'theme-royal-obsidian',
    category: 'theme',
    title: 'Royal Obsidian Violet',
    description: 'Sovereign amethyst accent (#a855f7) with plum message bubbles.',
    priceNgn: 500,
    includedInTier: 'pro',
    sortOrder: 31,
    previewConfig: {
      accentColor: '#a855f7',
      bubbleColor: '#2d1842',
      gradient: 'linear-gradient(135deg, #a855f7, #4c1d95)',
    },
  },
  {
    id: 'theme-atlantic-cyan',
    category: 'theme',
    title: 'Atlantic Neon Cyan',
    description: 'Crisp ocean cyan (#06b6d4) and deep marine bubbles.',
    priceNgn: 350,
    includedInTier: null,
    sortOrder: 32,
    previewConfig: {
      accentColor: '#06b6d4',
      bubbleColor: '#0c303d',
      gradient: 'linear-gradient(135deg, #06b6d4, #0f172a)',
    },
  },

  // Chat Wallpapers
  {
    id: 'wall-emerald-silk',
    category: 'wallpaper',
    title: 'Emerald Silk Waves',
    description: 'Velvet emerald radial backdrop tuned for AMOLED contrast.',
    priceNgn: 300,
    includedInTier: 'plus',
    sortOrder: 40,
    previewConfig: {
      cssBackground:
        'radial-gradient(circle at 20% 20%, rgba(37,211,102,0.22), transparent 55%), radial-gradient(circle at 80% 75%, rgba(16,185,129,0.18), transparent 50%), #090e0b',
    },
  },
  {
    id: 'wall-champagne-aurora',
    category: 'wallpaper',
    title: 'Champagne Aurora',
    description: 'Luminous rose-amber evening gradient for clean chat readability.',
    priceNgn: 400,
    includedInTier: 'pro',
    sortOrder: 41,
    previewConfig: {
      cssBackground:
        'radial-gradient(circle at 25% 15%, rgba(245,158,11,0.22), transparent 50%), radial-gradient(circle at 80% 80%, rgba(244,63,94,0.18), transparent 55%), #0c0a0b',
    },
  },
  {
    id: 'wall-lagos-skyline',
    category: 'wallpaper',
    title: 'Midnight Grid Studio',
    description: 'Architectural obsidian mesh texture for focused conversations.',
    priceNgn: 450,
    includedInTier: null,
    sortOrder: 42,
    previewConfig: {
      cssBackground:
        'radial-gradient(circle at 50% 0%, rgba(56,189,248,0.22), transparent 55%), linear-gradient(180deg, #090d14 0%, #07080a 100%)',
    },
  },

  // Profile Frames
  {
    id: 'frame-emerald-pulse',
    category: 'profile_frame',
    title: 'Emerald Pulse Ring',
    description: 'Signature dual-tone glowing emerald frame around your avatar.',
    priceNgn: 350,
    includedInTier: 'plus',
    sortOrder: 50,
    previewConfig: {
      ringGradient: 'linear-gradient(135deg, #25d366, #2dd4bf)',
      glow: '0 0 18px rgba(37,211,102,0.45)',
    },
  },
  {
    id: 'frame-royal-gold',
    category: 'profile_frame',
    title: 'Imperial Gold Halo',
    description: 'Brushed 24K amber-gold ring for Pro creators & leaders.',
    priceNgn: 600,
    includedInTier: 'pro',
    sortOrder: 51,
    previewConfig: {
      ringGradient: 'linear-gradient(135deg, #fde047, #f59e0b, #b45309)',
      glow: '0 0 22px rgba(245,158,11,0.55)',
    },
  },
  {
    id: 'frame-cyber-prism',
    category: 'profile_frame',
    title: 'Cyber Prism Ring',
    description: 'Iridescent cyan-to-violet collector ring.',
    priceNgn: 500,
    includedInTier: null,
    sortOrder: 52,
    previewConfig: {
      ringGradient: 'linear-gradient(135deg, #06b6d4, #a855f7, #ec4899)',
      glow: '0 0 20px rgba(168,85,247,0.45)',
    },
  },

  // Animated Profile Effects
  {
    id: 'effect-aurora-shimmer',
    category: 'profile_effect',
    title: 'Aurora Shimmer Aura',
    description: 'Soft animated emerald-teal aurora pulsing behind your profile.',
    priceNgn: 450,
    includedInTier: 'plus',
    sortOrder: 60,
    previewConfig: {
      effectType: 'aurora',
      colors: ['#25d366', '#14b8a6'],
    },
  },
  {
    id: 'effect-stardust-halo',
    category: 'profile_effect',
    title: 'Stardust Orbit',
    description: 'Animated celestial orbit shimmer across your profile hero.',
    priceNgn: 650,
    includedInTier: 'pro',
    sortOrder: 61,
    previewConfig: {
      effectType: 'stardust',
      colors: ['#fbbf24', '#a855f7'],
    },
  },
  {
    id: 'effect-flame-ember',
    category: 'profile_effect',
    title: 'Ember Pulse Aura',
    description: 'Warm sunset ember radiance for bold profiles.',
    priceNgn: 500,
    includedInTier: null,
    sortOrder: 62,
    previewConfig: {
      effectType: 'ember',
      colors: ['#fb7185', '#f97316'],
    },
  },

  // Digital Profile Badges
  {
    id: 'badge-verified-creator',
    category: 'profile_badge',
    title: 'Verified Creator Badge',
    description: 'Official green verified check mark from creator profiles, available for purchase on all plans.',
    priceNgn: 500,
    includedInTier: null,
    sortOrder: 69,
    previewConfig: {
      icon: 'verified',
      symbol: '✓',
      label: 'Verified',
      color: '#25d366',
      allPlans: true,
    },
  },
  {
    id: 'badge-plus-star',
    category: 'profile_badge',
    title: 'Plus Luminary Badge',
    description: 'Glowing VibeChat Plus badge next to your name and avatar.',
    priceNgn: 300,
    includedInTier: 'plus',
    sortOrder: 70,
    previewConfig: {
      icon: 'sparkles',
      symbol: '✦',
      label: 'Plus',
      color: '#4ade80',
    },
  },
  {
    id: 'badge-pro-crown',
    category: 'profile_badge',
    title: 'Pro Crown Badge',
    description: 'Amber Crown emblem matching VibeChat Pro styling.',
    priceNgn: 500,
    includedInTier: 'pro',
    sortOrder: 71,
    previewConfig: {
      icon: 'crown',
      symbol: '♛',
      label: 'Pro',
      color: '#fbbf24',
    },
  },
  {
    id: 'badge-founder-gem',
    category: 'profile_badge',
    title: 'Emerald Diamond Seal',
    description: 'Rare faceted diamond collector badge.',
    priceNgn: 750,
    includedInTier: null,
    sortOrder: 72,
    previewConfig: {
      icon: 'gem',
      symbol: '◆',
      label: 'Gem',
      color: '#38bdf8',
    },
  },
];

export function formatNgn(amount: number): string {
  return `₦${Math.max(0, Math.round(amount)).toLocaleString('en-NG')}`;
}

export function isTierAtLeast(
  userTier: SubscriptionTier | string | undefined,
  required: 'free' | 'plus' | 'pro'
): boolean {
  const rank: Record<string, number> = { free: 0, plus: 1, pro: 2 };
  return (rank[userTier || 'free'] ?? 0) >= (rank[required] ?? 0);
}

export function getStoreItemById(id?: string | null): DefaultStoreItemSeed | undefined {
  if (!id) return undefined;
  return DEFAULT_STORE_ITEMS.find((item) => item.id === id);
}
