import React, { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  ExternalLink,
  Globe,
  Link2,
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
const URL_TOKEN_REGEX = /(https?:\/\/[^\s<>"'()]+|www\.[a-z0-9-]+(?:\.[a-z0-9-]+)+(?:\/[^\s<>"'()]*)?)/gi;

export function normalizeSafeUrl(raw: string): string | null {
  const cleaned = raw.trim().replace(/[.,!?;:\]]+$/, '');
  if (!cleaned) return null;
  const candidate = /^www\./i.test(cleaned) ? `https://${cleaned}` : cleaned;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractFirstUrl(text: string): string | null {
  URL_TOKEN_REGEX.lastIndex = 0;
  const match = URL_TOKEN_REGEX.exec(text);
  if (!match) return null;
  return normalizeSafeUrl(match[0]);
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

function getDomainLabel(url: string): string {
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
 * Renders message text with detected URLs highlighted as tappable links that trigger the Link Action modal.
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
      const trimmed = raw.replace(/[.,!?;:\]]+$/, '');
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
              onOpenLink(part.href!);
            }}
            className="text-[#6ef7a2] underline decoration-[#6ef7a2]/50 underline-offset-2 hover:text-white transition-colors break-all text-left inline p-0 m-0 bg-transparent border-0"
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
  const [loading, setLoading] = useState<boolean>(() =>
    safeUrl ? !clientCache.has(safeUrl) : false
  );
  const [data, setData] = useState<LinkPreviewData | null>(() => {
    if (!safeUrl) return null;
    return clientCache.has(safeUrl) ? clientCache.get(safeUrl) ?? getFallbackCard(safeUrl) : null;
  });

  useEffect(() => {
    if (!safeUrl) return;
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
  }, [safeUrl]);

  if (!safeUrl) return null;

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
          <span>Tap for options</span>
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
  const [preview, setPreview] = useState<LinkPreviewData | null>(() => {
    if (initialPreview) return initialPreview;
    if (!safeUrl) return null;
    return clientCache.get(safeUrl) ?? getFallbackCard(safeUrl);
  });
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!safeUrl || initialPreview || clientCache.has(safeUrl)) return;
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
  }, [safeUrl, initialPreview]);

  if (!safeUrl) return null;
  const domain = preview?.domain || getDomainLabel(safeUrl);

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
              <Globe className="w-5 h-5 text-[#25d366]" />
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
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="space-y-2 pt-1">
          <button
            type="button"
            onClick={() => onOpenHere(safeUrl, preview)}
            className="w-full h-12 rounded-2xl liquid-glass-active text-[#0d0e0d] font-semibold text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
          >
            <Globe className="w-4 h-4" />
            <span>Open here</span>
          </button>

          <a
            href={safeUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={onClose}
            className="w-full h-12 rounded-2xl liquid-glass-btn text-white font-medium text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
          >
            <ExternalLink className="w-4 h-4 text-[#25d366]" />
            <span>Open in browser</span>
          </a>

          <button
            type="button"
            onClick={handleCopy}
            className="w-full h-12 rounded-2xl liquid-glass-btn text-white font-medium text-[14px] flex items-center justify-center gap-2 transition-transform active:scale-[0.98]"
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
          className="w-full py-2 text-[13px] text-zinc-400 hover:text-white transition-colors"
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
  const [copied, setCopied] = useState(false);

  if (!safeUrl) return null;

  const ytId = getYouTubeVideoId(safeUrl);
  const embedSrc = ytId
    ? `https://www.youtube-nocookie.com/embed/${ytId}?rel=0&playsinline=1`
    : safeUrl;
  const domain = preview?.domain || getDomainLabel(safeUrl);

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
          className="w-9 h-9 rounded-full liquid-glass-btn text-zinc-100 flex items-center justify-center shrink-0"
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
            setIframeKey((k) => k + 1);
          }}
          aria-label="Reload page"
          className="w-9 h-9 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center shrink-0"
        >
          <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
        </button>

        <button
          type="button"
          onClick={handleCopy}
          aria-label="Copy link"
          className="w-9 h-9 rounded-full liquid-glass-btn text-zinc-200 flex items-center justify-center shrink-0"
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
          aria-label="Open in browser"
          className="w-9 h-9 rounded-full liquid-glass-btn text-[#25d366] flex items-center justify-center shrink-0"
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

      {/* Sandboxed in-app web viewer */}
      <div className="flex-1 min-h-0 relative bg-white">
        <iframe
          key={iframeKey}
          src={embedSrc}
          title={preview?.title || domain}
          sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-presentation"
          referrerPolicy="no-referrer"
          allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture"
          allowFullScreen
          onLoad={() => setLoading(false)}
          className="w-full h-full border-0 bg-white"
        />
      </div>

      {/* Helpful fallback footer for sites that block embedding */}
      <div className="shrink-0 flex items-center justify-between gap-3 px-4 py-2.5 bg-[#121312] border-t border-white/[0.1] text-[12px]">
        <span className="text-zinc-400 truncate">
          {ytId ? 'Playing inside ChatHub' : "Page won't load inside ChatHub?"}
        </span>
        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1.5 text-[#25d366] font-semibold shrink-0 hover:underline"
        >
          <ExternalLink className="w-3.5 h-3.5" />
          <span>Open in browser</span>
        </a>
      </div>
    </div>
  );
};
