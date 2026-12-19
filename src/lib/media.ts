const VIDEO_EXT_RE = /\.(mp4|webm|mov|m4v|3gp|mkv|ogg|ogv)(\?|#|$)/i;

export function isVideoMedia(url?: string | null): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (trimmed.startsWith('data:video/')) return true;
  return VIDEO_EXT_RE.test(trimmed);
}

/**
 * Reliably detects whether a picked File is a video even when mobile browsers
 * omit file.type (e.g., certain Android gallery pickers for .mp4/.mov/.m4v).
 */
export function isVideoFile(file: File): boolean {
  if (file.type && file.type.toLowerCase().startsWith('video/')) return true;
  return VIDEO_EXT_RE.test(file.name || '');
}
