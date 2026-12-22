import React, { useEffect, useMemo, useState } from 'react';
import { Capacitor } from '@capacitor/core';
import { Browser } from '@capacitor/browser';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
  Mail,
  MessageSquare,
  Phone,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { api } from '../lib/api';

export interface LinkPreviewData {
  url: string;
  domain: string;
  title: string;
  description: string;
  image: string | null;
  favicon?: string | null;
  siteName: string | null;
  isFallback?: boolean;
}

const clientCache = new Map<string, LinkPreviewData | null>();
const URL_TOKEN_REGEX =
  /(https?:\/\/[^\s<>"')]+|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>"')]*)?|mailto:[^\s<>"')]+|tel:\+?[0-9][0-9\-().]{4,}|sms:\+?[0-9][0-9\-().]{4,}|(?<![@/\w])(?:[a-z0-9-]+\.)+(?:com|net|org|io|app|dev|ai|co|me|tv|ly|gg|be|edu|gov|info|xyz|uk|ng|ca|de|fr|jp|in|us|fm|cc|to|sh|site|online|store|live|cloud)(?:\/[^\s<>"')]*)?)/gi;

const IMAGE_EXT_REGEX = /\.(?:jpe?g|png|webp|gif|avif|bmp|svg)(?:\?.*)?$/i;
const VIDEO_EXT_REGEX = /\.(?:mp4|webm|mov|m4v|ogv)(?:\?.*)?$/i;

export function isActionScheme(url: string): boolean {
  return /^(?:mailto|tel|sms):/i.test(url.trim());
}

export function normalizeSafeUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(/[.,!?;:\])]+$/, '');
  if (!cleaned) return null;
  if (/^(?:mailto|tel|sms):/i.test(cleaned)) {
    return cleaned;
  }
  const hasHttp = /^https?:\/\//i.test(cleaned);
  const candidate = hasHttp ? cleaned : `https://${cleaned}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export async function openAnyLink(rawUrl: string): Promise<boolean> {
  const safeUrl = normalizeSafeUrl(rawUrl);
  if (!safeUrl) return false;

  // Handle mailto:, tel:, sms: directly via the OS handler
  if (isActionScheme(safeUrl)) {
    try {
      const a = document.createElement('a');
      a.href = safeUrl;
      a.style.display = 'none';
      document.body.appendChild(a);
      a.click();
      document.body.removeChild(a);
      return true;
    } catch {
      return false;
    }
  }

  // On Android / iOS Capacitor APK, open ALL web links in Chrome Custom Tabs / Safari View Controller
  if (Capacitor.isNativePlatform()) {
    try {
      await Browser.open({ url: safeUrl });
      return true;
    } catch {
      // Fall through to anchor fallback
    }
  }

  // Web / desktop fallback using synthetic anchor click (reliable across iframes & mobile Chrome)
  try {
    const a = document.createElement('a');
    a.href = safeUrl;
    a.target = '_blank';
    a.rel = 'noopener noreferrer';
    a.style.display = 'none';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    return true;
  } catch {
    return false;
  }
}

export function extractFirstUrl(text: string): string | null {
  URL_TOKEN_REGEX.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = URL_TOKEN_REGEX.exec(text)) !== null) {
    const candidate = normalizeSafeUrl(match[0]);
    if (candidate && !isActionScheme(candidate)) {
      return candidate;
    }
  }
  return null;
}

export function getYouTubeVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\.|^m\./, '');
    let candidate: string | null = null;
    if (host === 'youtu.be') {
      candidate = u.pathname.slice(1).split('/')[0] || null;
    } else if (host === 'youtube.com') {
      if (u.pathname === '/watch') candidate = u.searchParams.get('v');
      else if (
        u.pathname.startsWith('/shorts/') ||
        u.pathname.startsWith('/embed/') ||
        u.pathname.startsWith('/live/')
      ) {
        candidate = u.pathname.split('/')[2] || null;
      }
    }
    return candidate && /^[A-Za-z0-9_-]{11}$/.test(candidate) ? candidate : null;
  } catch {
    return null;
  }
}

function getVimeoVideoId(url: string): string | null {
  try {
    const u = new URL(url);
    const host = u.hostname.toLowerCase().replace(/^www\./, '');
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const m = u.pathname.match(/\/(?:video\/)?(\d{6,12})/);
      return m ? m[1] : null;
    }
  } catch {
    // ignore
  }
  return null;
}

function getDomainLabel(url: string): string {
  if (/^mailto:/i.test(url)) return 'Email';
  if (/^tel:/i.test(url)) return 'Phone number';
  if (/^sms:/i.test(url)) return 'SMS message';
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

function getFallbackCard(url: string): LinkPreviewData {
  const domain = getDomainLabel(url);
  const ytId = getYouTubeVideoId(url);
  return {
    url,
    domain,
    title: ytId ? 'YouTube Video' : domain,
    description: url.length > 90 ? `${url.slice(0, 90)}…` : url,
    image: ytId ? `https://i.ytimg.com/vi/${ytId}/hqdefault.jpg` : null,
    favicon: null,
    siteName: ytId ? 'YouTube' : domain,
    isFallback: !ytId,
  };
}

async function copyTextSafe(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
}

/**
 * Renders message text with detected URLs (https://, www., bare domains, mailto:, tel:, sms:)
 * highlighted as tappable links that reliably open across Web and Android.
 */
export const LinkText: React.FC<{
  text: string;
  onOpenLink: (url: string) => void;
}> = ({ text, onOpenLink }) => {
  const parts = useMemo(() => {
    const nodes: Array<{ type: 'text' | 'link'; value: string; href?: string }> = [];
    let lastIndex = 0;
    const regex = new RegExp(URL_TOKEN_REGEX.source, 'gi');
    let match: RegExpExecArray | null;
    while ((match = regex.exec(text)) !== null) {
      const start = match.index;
      if (start > lastIndex) {
        nodes.push({ type: 'text', value: text.slice(lastIndex, start) });
      }
      const raw = match[0];
      const trimmed = raw.replace(/[.,!?;:\])]+$/, '');
      const trailing = raw.slice(trimmed.length);
      const safeHref = normalizeSafeUrl(trimmed);
      if (safeHref) {
        nodes.push({ type: 'link', value: trimmed, href: safeHref });
      } else {
        nodes.push({ type: 'text', value: trimmed });
      }
      if (trailing) {
        nodes.push({ type: 'text', value: trailing });
      }
      lastIndex = start + raw.length;
    }
    if (lastIndex < text.length) {
      nodes.push({ type: 'text', value: text.slice(lastIndex) });
    }
    return nodes;
  }, [text]);

  return (
    <p className="text-[14px] leading-snug whitespace-pre-wrap break-words">
      {parts.map((part, idx) =>
        part.type === 'link' && part.href ? (
          <button
            key={idx}
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              if (isActionScheme(part.href!)) {
                void openAnyLink(part.href!);
              } else {
                onOpenLink(part.href!);
              }
            }}
            className="text-[#6ef7a2] underline decoration-[#6ef7a2]/50 underline-offset-2 hover:text-white transition-colors break-all text-left inline p-0 m-0 bg-transparent border-0 cursor-pointer"
          >
            {part.value}
          </button>
        ) : (
          <React.Fragment key={idx}>{part.value}</React.Fragment>
        )
      )}
    </p>
  );
};

export const LinkPreviewCard: React.FC<{
  url: string;
  onOpenLink: (url: string, preview?: LinkPreviewData | null) => void;
}> = ({ url, onOpenLink }) => {
  const safeUrl = normalizeSafeUrl(url);
  const canPreview = Boolean(safeUrl && !isActionScheme(safeUrl));
  const [loading, setLoading] = useState<boolean>(() =>
    canPreview && safeUrl ? !clientCache.has(safeUrl) : false
  );
  const [data, setData] = useState<LinkPreviewData | null>(() => {
    if (!canPreview || !safeUrl) return null;
    return clientCache.has(safeUrl) ? clientCache.get(safeUrl) ?? getFallbackCard(safeUrl) : null;
  });

  useEffect(() => {
    if (!canPreview || !safeUrl) return;
    if (clientCache.has(safeUrl)) {
      setData(clientCache.get(safeUrl) ?? getFallbackCard(safeUrl));
      setLoading(false);
      return;
    }
    let alive = true;
    setLoading(true);
    api
      .getLinkPreview(safeUrl)
      .then((res) => {
        const resolved = res || getFallbackCard(safeUrl);
        clientCache.set(safeUrl, resolved);
        if (alive) {
          setData(resolved);
          setLoading(false);
        }
      })
      .catch(() => {
        const fallback = getFallbackCard(safeUrl);
        clientCache.set(safeUrl, fallback);
        if (alive) {
          setData(fallback);
          setLoading(false);
        }
      });
    return () => {
      alive = false;
    };
  }, [canPreview, safeUrl]);

  if (!canPreview || !safeUrl) return null;

  if (loading && !data) {
    return (
      <div className="mt-1.5 rounded-xl overflow-hidden bg-black/25 border border-white/[0.08] px-2.5 py-2 max-w-[260px] animate-pulse">
        <div className="flex items-center gap-2">
          <div className="w-7 h-7 rounded-lg bg-white/[0.08] shrink-0" />
          <div className="flex-1 min-w-0 space-y-1.5">
            <div className="h-2.5 w-20 rounded bg-white/[0.1]" />
            <div className="h-3 w-36 rounded bg-white/[0.08]" />
          </div>
        </div>
      </div>
    );
  }

  const card = data || getFallbackCard(safeUrl);
  const ytId = getYouTubeVideoId(card.url || safeUrl);

  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        onOpenLink(safeUrl, card);
      }}
      className="mt-1.5 block w-full text-left rounded-xl overflow-hidden bg-black/35 border border-white/[0.12] hover:border-white/[0.26] active:scale-[0.99] transition-all max-w-[270px]"
    >
      {card.image && (
        <div className="relative w-full h-32 bg-black/45 overflow-hidden">
          <img
            src={card.image}
            alt=""
            loading="lazy"
            decoding="async"
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover"
            onError={(e) => {
              const parent = e.currentTarget.parentElement;
              if (parent) parent.style.display = 'none';
            }}
          />
          {ytId && (
            <div className="absolute inset-0 flex items-center justify-center bg-black/25">
              <div className="w-10 h-10 rounded-full bg-black/75 border border-white/25 flex items-center justify-center text-white shadow-lg">
                <Play className="w-4 h-4 fill-white ml-0.5" />
              </div>
            </div>
          )}
        </div>
      )}
      <div className="px-2.5 py-2 space-y-0.5">
        <div className="flex items-center gap-1.5 text-[10px] text-zinc-400 uppercase tracking-wide truncate">
          {card.favicon ? (
            <img
              src={card.favicon}
              alt=""
              referrerPolicy="no-referrer"
              className="w-3.5 h-3.5 rounded-sm shrink-0 bg-white/10 object-contain"
              onError={(e) => {
                (e.currentTarget as HTMLImageElement).style.display = 'none';
              }}
            />
          ) : (
            <Globe className="w-3 h-3 shrink-0 text-zinc-400" />
          )}
          <span className="truncate">{card.siteName || card.domain}</span>
        </div>
        <p className="text-[12.5px] font-semibold text-zinc-100 line-clamp-2 leading-snug">
          {card.title}
        </p>
        {card.description && (
          <p className="text-[11px] text-zinc-400 line-clamp-2 leading-snug">
            {card.description}
          </p>
        )}
        <div className="pt-1 flex items-center gap-1 text-[10px] text-[#6ef7a2] font-medium">
          <Link2 className="w-2.5 h-2.5 shrink-0" />
          <span>Tap to open</span>
        </div>
      </div>
    </button>
  );
};

export const LinkActionModal: React.FC<{
  url: string;
  preview?: LinkPreviewData | null;
  onClose: () => void;
  onOpenHere: (url: string, preview?: LinkPreviewData | null) => void;
  onNotify?: (msg: string) => void;
}> = ({ url, preview: initialPreview, onClose, onOpenHere, onNotify }) => {
  const safeUrl = normalizeSafeUrl(url);
  const actionLink = Boolean(safeUrl && isActionScheme(safeUrl));
  const [preview, setPreview] = useState<LinkPreviewData | null>(() => {
    if (initialPreview) return initialPreview;
    if (!safeUrl || actionLink) return null;
    return clientCache.get(safeUrl) ?? getFallbackCard(safeUrl);
  });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!safeUrl || actionLink || initialPreview || clientCache.has(safeUrl)) return;
    let alive = true;
    api
      .getLinkPreview(safeUrl)
      .then((res) => {
        if (alive && res) {
          clientCache.set(safeUrl, res);
          setPreview(res);
        }
      })
      .catch(() => {});
    return () => {
      alive = false;
    };
  }, [safeUrl, actionLink, initialPreview]);

  if (!safeUrl) return null;
  const domain = preview?.domain || getDomainLabel(safeUrl);
  const isNative = Capacitor.isNativePlatform();
  const isEmbeddableMedia =
    Boolean(getYouTubeVideoId(safeUrl)) ||
    Boolean(getVimeoVideoId(safeUrl)) ||
    IMAGE_EXT_REGEX.test(safeUrl) ||
    VIDEO_EXT_REGEX.test(safeUrl);

  const handleNativeExternalClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isNative) {
      e.preventDefault();
      const ok = await openAnyLink(safeUrl);
      if (!ok) {
        onNotify?.('Could not open link');
      }
      onClose();
      return;
    }
    // Let the native <a href={safeUrl} target="_blank" rel="noopener noreferrer"> open immediately
    window.setTimeout(() => onClose(), 80);
  };

  const handleCopy = async () => {
    const ok = await copyTextSafe(safeUrl);
    if (ok) {
      setCopied(true);
      onNotify?.('Link copied to clipboard');
      setTimeout(() => {
        setCopied(false);
        onClose();
      }, 650);
    } else {
      onNotify?.('Could not copy link');
    }
  };

  const ActionIcon = /^mailto:/i.test(safeUrl)
    ? Mail
    : /^tel:/i.test(safeUrl)
    ? Phone
    : /^sms:/i.test(safeUrl)
    ? MessageSquare
    : Globe;

  return (
    <div
      className="anim-backdrop-fade fixed inset-0 z-[140] bg-black/75 backdrop-blur-sm flex items-end sm:items-center justify-center p-3 sm:p-4"
      onClick={onClose}
    >
      <div
        className="anim-modal-pop liquid-glass-menu w-full max-w-sm rounded-[28px] p-4 sm:p-5 space-y-3.5 text-white border border-white/[0.14] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-white/[0.08] border border-white/[0.1] flex items-center justify-center shrink-0 overflow-hidden">
            {preview?.favicon ? (
              <img
                src={preview.favicon}
                alt=""
                referrerPolicy="no-referrer"
                className="w-6 h-6 object-contain rounded"
                onError={(e) => {
                  (e.currentTarget as HTMLImageElement).style.display = 'none';
                }}
              />
            ) : (
              <ActionIcon className="w-5 h-5 text-[#25d366]" />
            )}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-[11px] uppercase tracking-wider text-zinc-400 truncate">
              {preview?.siteName || domain}
            </p>
            <h3 className="text-[14.5px] font-semibold text-white leading-snug line-clamp-2">
              {preview?.title || domain}
            </h3>
            <p className="text-[11.5px] text-zinc-400 truncate mt-0.5">{safeUrl}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close"
            className="w-9 h-9 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 pt-1">
          {!actionLink && isEmbeddableMedia ? (
            <button
              type="button"
              onClick={() => onOpenHere(safeUrl, preview)}
              className="w-full min-h-[48px] rounded-2xl liquid-glass-active text-[#0d0e0d] font-semibold text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
            >
              <Play className="w-4 h-4" />
              <span>Play inside VibeChat</span>
            </button>
          ) : null}

          <a
            href={safeUrl}
            target={actionLink ? undefined : '_blank'}
            rel={actionLink ? undefined : 'noopener noreferrer'}
            onClick={(e) => void handleNativeExternalClick(e)}
            className={`w-full min-h-[48px] rounded-2xl font-medium text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98] no-underline ${
              actionLink || !isEmbeddableMedia
                ? 'liquid-glass-active text-[#0d0e0d] font-semibold'
                : 'liquid-glass-btn text-white'
            }`}
          >
            <ExternalLink
              className={`w-4 h-4 ${actionLink || !isEmbeddableMedia ? '' : 'text-[#25d366]'}`}
            />
            <span>
              {actionLink
                ? `Open in ${domain}`
                : isNative
                ? 'Open in browser'
                : 'Open website in new tab'}
            </span>
          </a>

          {!actionLink && !isEmbeddableMedia && !isNative && (
            <button
              type="button"
              onClick={() => onOpenHere(safeUrl, preview)}
              className="w-full min-h-[46px] rounded-2xl liquid-glass-btn text-zinc-200 font-medium text-[13.5px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
            >
              <Globe className="w-4 h-4 text-[#25d366]" />
              <span>Preview inside app</span>
            </button>
          )}

          <button
            type="button"
            onClick={handleCopy}
            className="w-full min-h-[46px] rounded-2xl liquid-glass-btn text-white font-medium text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-[#25d366]" />
                <span className="text-[#25d366]">Link copied</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4 text-zinc-300" />
                <span>Copy link</span>
              </>
            )}
          </button>
        </div>

        <button
          type="button"
          onClick={onClose}
          className="w-full py-2 min-h-[44px] text-[13px] text-zinc-400 hover:text-white transition-colors"
        >
          Cancel
        </button>
      </div>
    </div>
  );
};

export const InAppLinkViewerModal: React.FC<{
  url: string;
  preview?: LinkPreviewData | null;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}> = ({ url, preview, onClose, onNotify }) => {
  const safeUrl = normalizeSafeUrl(url);
  const [iframeKey, setIframeKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [mediaFailed, setMediaFailed] = useState(false);
  const [copied, setCopied] = useState(false);

  const ytId = safeUrl ? getYouTubeVideoId(safeUrl) : null;
  const vimeoId = safeUrl ? getVimeoVideoId(safeUrl) : null;
  const isDirectImage = Boolean(safeUrl && IMAGE_EXT_REGEX.test(safeUrl) && !ytId && !vimeoId);
  const isDirectVideo = Boolean(safeUrl && VIDEO_EXT_REGEX.test(safeUrl) && !ytId && !vimeoId);
  const isEmbeddableMedia = Boolean(ytId || vimeoId || isDirectImage || isDirectVideo);
  const isNative = Capacitor.isNativePlatform();

  useEffect(() => {
    setLoading(true);
    setMediaFailed(false);
    if (isEmbeddableMedia) return;
    const t = window.setTimeout(() => {
      setLoading(false);
    }, 4500);
    return () => clearTimeout(t);
  }, [safeUrl, iframeKey, isEmbeddableMedia]);

  if (!safeUrl) return null;

  const embedSrc = ytId
    ? `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&playsinline=1`
    : vimeoId
    ? `https://player.vimeo.com/video/${vimeoId}`
    : safeUrl;
  const domain = preview?.domain || getDomainLabel(safeUrl);

  const handleNativeExternalClick = async (e: React.MouseEvent<HTMLAnchorElement>) => {
    if (isNative) {
      e.preventDefault();
      const ok = await openAnyLink(safeUrl);
      if (!ok) onNotify?.('Could not open link');
    }
  };

  const handleCopy = async () => {
    const ok = await copyTextSafe(safeUrl);
    if (ok) {
      setCopied(true);
      onNotify?.('Link copied to clipboard');
      setTimeout(() => setCopied(false), 1500);
    } else {
      onNotify?.('Could not copy link');
    }
  };

  return (
    <div className="fixed inset-0 z-[150] bg-[#0a0b0a] flex flex-col">
      {/* Top viewer bar */}
      <div className="shrink-0 flex items-center gap-2 px-3 py-2.5 bg-[#121312] border-b border-white/[0.1]">
        <button
          type="button"
          onClick={onClose}
          aria-label="Close viewer"
          className="w-10 h-10 rounded-full liquid-glass-btn text-zinc-100 flex items-center justify-center shrink-0"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="min-w-0 flex-1 px-1">
          <p className="text-[12.5px] font-semibold text-white truncate">
            {preview?.title || domain}
          </p>
          <p className="text-[10.5px] text-zinc-400 truncate flex items-center gap-1">
            <Globe className="w-2.5 h-2.5 shrink-0" />
            <span className="truncate">{domain}</span>
          </p>
        </div>

        <button
          type="button"
          onClick={() => {
            setLoading(true);
            setMediaFailed(false);
            setIframeKey((k) => k + 1);
          }}
          aria-label="Reload page"
          className="w-10 h-10 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>

        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy link"
          className="w-10 h-10 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center shrink-0"
        >
          {copied ? (
            <Check className="w-4 h-4 text-[#25d366]" />
          ) : (
            <Copy className="w-4 h-4" />
          )}
        </button>

        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => void handleNativeExternalClick(e)}
          aria-label="Open in browser"
          className="w-10 h-10 rounded-full liquid-glass-btn text-[#25d366] flex items-center justify-center shrink-0"
        >
          <ExternalLink className="w-4 h-4" />
        </a>
      </div>

      {/* Loading progress line */}
      {loading && (
        <div className="h-0.5 w-full bg-white/[0.06] overflow-hidden shrink-0">
          <div className="h-full w-1/3 bg-[#25d366] animate-pulse" />
        </div>
      )}

      {/* Smart viewer body: native image/video, YouTube/Vimeo embed, or webview with persistent browser fallback */}
      <div className="flex-1 min-h-0 relative bg-black flex items-center justify-center">
        {isDirectImage && !mediaFailed ? (
          <img
            src={safeUrl}
            alt={preview?.title || domain}
            onLoad={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setMediaFailed(true);
            }}
            className="max-w-full max-h-full object-contain"
          />
        ) : isDirectVideo && !mediaFailed ? (
          <video
            src={safeUrl}
            controls
            autoPlay
            playsInline
            onLoadedData={() => setLoading(false)}
            onError={() => {
              setLoading(false);
              setMediaFailed(true);
            }}
            className="max-w-full max-h-full bg-black"
          />
        ) : mediaFailed ? (
          <div className="p-6 text-center max-w-xs space-y-3">
            <Globe className="w-10 h-10 text-zinc-500 mx-auto" />
            <p className="text-[14px] font-semibold text-white">Couldn’t load inside VibeChat</p>
            <p className="text-[12px] text-zinc-400">
              This site blocks embedded viewing. Open it directly in your browser instead.
            </p>
            <a
              href={safeUrl}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => void handleNativeExternalClick(e)}
              className="h-11 px-5 rounded-full liquid-glass-green text-[#07130a] text-[13px] font-semibold inline-flex items-center gap-2 no-underline"
            >
              <ExternalLink className="w-4 h-4" />
              <span>Open in browser</span>
            </a>
          </div>
        ) : (
          <>
            <iframe
              key={iframeKey}
              src={embedSrc}
              title={preview?.title || domain}
              sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
              referrerPolicy="no-referrer"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
              allowFullScreen
              onLoad={() => {
                setLoading(false);
              }}
              className="w-full h-full border-0 bg-white"
            />
            {!isEmbeddableMedia && (
              <div className="absolute bottom-3 left-3 right-3 liquid-glass-menu rounded-2xl p-3 flex items-center justify-between gap-3 border border-white/[0.14] shadow-2xl">
                <div className="min-w-0">
                  <p className="text-[12px] font-semibold text-white truncate">
                    Site refused to connect?
                  </p>
                  <p className="text-[11px] text-zinc-300 truncate">
                    {domain} may block in-app embeds — open in browser
                  </p>
                </div>
                <a
                  href={safeUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={(e) => void handleNativeExternalClick(e)}
                  className="min-h-[40px] px-3.5 rounded-full liquid-glass-green text-[#07130a] text-[12px] font-semibold shrink-0 inline-flex items-center gap-1.5 no-underline whitespace-nowrap"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>Open</span>
                </a>
              </div>
            )}
          </>
        )}
      </div>

      {/* Helpful fallback footer */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-2.5 bg-[#121312] border-t border-white/[0.1] text-[12px]">
        <span className="text-zinc-400 truncate">
          {isEmbeddableMedia
            ? 'Playing inside VibeChat'
            : 'Sites like Google block embeds'}
        </span>
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => void handleNativeExternalClick(e)}
          className="inline-flex items-center gap-1.5 text-[#25d366] font-semibold shrink-0 hover:underline no-underline whitespace-nowrap min-h-[36px]"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>Open in browser</span>
        </a>
      </div>
    </div>
  );
};
