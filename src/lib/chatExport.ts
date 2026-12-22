// Safe client-side chat export & backup helpers (.txt transcript & escaped .html archive).
import type { ChatMessage, ConversationSummary } from '../types';

function escapeHtml(input: string): string {
  return input
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeFileSlug(name: string): string {
  const cleaned = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return cleaned.slice(0, 48) || 'chat';
}

function triggerDownload(content: string, fileName: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function formatMessageText(msg: ChatMessage): string {
  if (msg.isDeletedEveryone) return '[Message deleted]';
  const meta = msg.metadata && typeof msg.metadata === 'object' ? msg.metadata : null;
  if (meta?.['viewOnce']) return `[View-once ${msg.type}]`;
  if (msg.type === 'text') return msg.body;
  if (msg.type === 'poll') return `[Poll] ${msg.body}`;
  if (msg.type === 'location') return `[Location] ${msg.body}`;
  if (msg.type === 'audio') return `[Voice note]`;
  return `[${msg.type.toUpperCase()}] ${msg.body || msg.mediaName || ''}`.trim();
}

export function exportConversationAsText(convName: string, messages: ChatMessage[]): void {
  const dateTag = new Date().toISOString().slice(0, 10);
  const lines = [
    `VibeChat Transcript — ${convName}`,
    `Exported on ${new Date().toLocaleString()}`,
    `Messages: ${messages.length}`,
    '------------------------------------------------------------',
    '',
  ];

  for (const msg of messages) {
    const time = new Date(msg.createdAt).toLocaleString();
    lines.push(`[${time}] ${msg.senderName}: ${formatMessageText(msg)}`);
  }

  triggerDownload(
    lines.join('\n'),
    `vibechat-${safeFileSlug(convName)}-${dateTag}.txt`,
    'text/plain;charset=utf-8'
  );
}

export function exportConversationAsHtml(convName: string, messages: ChatMessage[]): void {
  const dateTag = new Date().toISOString().slice(0, 10);
  const rows = messages
    .map((msg) => {
      const time = escapeHtml(new Date(msg.createdAt).toLocaleString());
      const sender = escapeHtml(msg.senderName);
      const body = escapeHtml(formatMessageText(msg)).replace(/\n/g, '<br/>');
      return `<div class="msg"><div class="meta"><strong>${sender}</strong> <span>${time}</span></div><div class="body">${body}</div></div>`;
    })
    .join('\n');

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>VibeChat Archive — ${escapeHtml(convName)}</title>
<style>
  body { background:#0c0d0c; color:#f4f5f4; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; margin:0; padding:24px; line-height:1.45; }
  .wrap { max-width:760px; margin:0 auto; }
  h1 { font-size:20px; margin:0 0 4px; }
  .sub { color:#9ca3af; font-size:13px; margin-bottom:20px; }
  .msg { background:#181918; border:1px solid rgba(255,255,255,.08); border-radius:14px; padding:12px 14px; margin-bottom:10px; }
  .meta { font-size:12px; color:#25d366; margin-bottom:4px; display:flex; justify-content:space-between; gap:12px; }
  .meta span { color:#9ca3af; }
  .body { font-size:14px; word-break:break-word; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>${escapeHtml(convName)}</h1>
    <div class="sub">Exported ${escapeHtml(new Date().toLocaleString())} · ${messages.length} messages</div>
    ${rows || '<p class="sub">No messages in this conversation.</p>'}
  </div>
</body>
</html>`;

  triggerDownload(
    html,
    `vibechat-${safeFileSlug(convName)}-${dateTag}.html`,
    'text/html;charset=utf-8'
  );
}

export async function exportAllChatsBackup(
  conversations: ConversationSummary[],
  fetchMessages: (convId: number) => Promise<ChatMessage[]>
): Promise<number> {
  const dateTag = new Date().toISOString().slice(0, 10);
  const sections: string[] = [];
  let totalMessages = 0;

  for (const conv of conversations) {
    let msgs: ChatMessage[] = [];
    try {
      msgs = await fetchMessages(conv.id);
    } catch {
      msgs = [];
    }
    totalMessages += msgs.length;
    const label = conv.name || conv.otherUser?.displayName || `Chat ${conv.id}`;
    const msgHtml = msgs
      .map((m) => {
        const time = escapeHtml(new Date(m.createdAt).toLocaleString());
        return `<div class="msg"><div class="meta"><strong>${escapeHtml(m.senderName)}</strong><span>${time}</span></div><div class="body">${escapeHtml(formatMessageText(m)).replace(/\n/g, '<br/>')}</div></div>`;
      })
      .join('');
    sections.push(`<section><h2>${escapeHtml(label)} <span>(${msgs.length})</span></h2>${msgHtml || '<p class="sub">No messages</p>'}</section>`);
  }

  const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width,initial-scale=1" />
<title>VibeChat Full Backup — ${dateTag}</title>
<style>
  body { background:#0c0d0c; color:#f4f5f4; font-family:-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif; margin:0; padding:24px; line-height:1.45; }
  .wrap { max-width:800px; margin:0 auto; }
  h1 { font-size:22px; margin:0 0 6px; }
  h2 { font-size:16px; margin:24px 0 10px; color:#25d366; }
  h2 span { color:#9ca3af; font-weight:400; font-size:13px; }
  .sub { color:#9ca3af; font-size:13px; margin-bottom:16px; }
  .msg { background:#181918; border:1px solid rgba(255,255,255,.08); border-radius:14px; padding:10px 14px; margin-bottom:8px; }
  .meta { font-size:12px; color:#86efac; margin-bottom:4px; display:flex; justify-content:space-between; gap:12px; }
  .meta span { color:#9ca3af; }
  .body { font-size:14px; word-break:break-word; }
</style>
</head>
<body>
  <div class="wrap">
    <h1>VibeChat Full Backup</h1>
    <div class="sub">Exported ${escapeHtml(new Date().toLocaleString())} · ${conversations.length} chats · ${totalMessages} messages</div>
    ${sections.join('\n')}
  </div>
</body>
</html>`;

  triggerDownload(html, `vibechat-backup-${dateTag}.html`, 'text/html;charset=utf-8');
  return totalMessages;
}
