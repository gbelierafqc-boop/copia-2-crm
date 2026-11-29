import { classifyMediaKind } from './media';
import type { MediaKind } from './model';

export interface GmailAttachmentMeta {
  attachmentId: string;
  fileName: string;
  mimeType: string;
  size: number;
  mediaKind: MediaKind;
}

export interface GmailMessageSummary {
  externalId: string;
  threadId?: string;
  rfcMessageId?: string;
  direction: 'sent' | 'received';
  subject: string;
  from: string;
  fromEmail: string;
  to: string;
  content: string;
  occurredAt: string;
  labelIds: string[];
  attachments: GmailAttachmentMeta[];
}

export function extractEmailAddress(raw: string): string {
  const match = /<([^>\s]+@[^>\s]+)>/.exec(raw);
  if (match) return match[1].trim().toLowerCase();
  const bare = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/.exec(raw);
  return bare ? bare[0].trim().toLowerCase() : '';
}

function encodeBase64Url(input: string): string {
  const bytes = new TextEncoder().encode(input);
  let binary = '';
  for (const b of bytes) {
    binary += String.fromCharCode(b);
  }
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64UrlToBytes(data: string): Uint8Array {
  const normalized = data.replace(/-/g, '+').replace(/_/g, '/');
  const padded = normalized + '='.repeat((4 - (normalized.length % 4)) % 4);
  const binary = atob(padded);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

function decodeBase64Url(data: string): string {
  return new TextDecoder().decode(decodeBase64UrlToBytes(data));
}

interface GmailPayloadPart {
  mimeType?: string;
  filename?: string;
  body?: { data?: string; attachmentId?: string; size?: number };
  headers?: Array<{ name: string; value: string }>;
  parts?: GmailPayloadPart[];
}

function extractBodyText(payload?: GmailPayloadPart): string {
  if (!payload) return '';
  if (payload.mimeType === 'text/plain' && payload.body?.data && !payload.filename) {
    return decodeBase64Url(payload.body.data);
  }
  if (payload.parts) {
    for (const part of payload.parts) {
      const text = extractBodyText(part);
      if (text) return text;
    }
  }
  if (payload.mimeType === 'text/html' && payload.body?.data && !payload.filename) {
    return decodeBase64Url(payload.body.data)
      .replace(/<style[\s\S]*?<\/style>/gi, ' ')
      .replace(/<script[\s\S]*?<\/script>/gi, ' ')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }
  if (payload.body?.data && !payload.filename && !payload.mimeType?.startsWith('image/') && !payload.mimeType?.startsWith('audio/')) {
    return decodeBase64Url(payload.body.data).replace(/<[^>]+>/g, ' ').trim();
  }
  return '';
}

function extractAttachments(payload?: GmailPayloadPart, out: GmailAttachmentMeta[] = []): GmailAttachmentMeta[] {
  if (!payload) return out;
  const mime = (payload.mimeType || 'application/octet-stream').toLowerCase();
  const hasAttachmentId = Boolean(payload.body?.attachmentId);
  const hasFilename = Boolean(payload.filename && payload.filename.trim());
  const isMedia =
    mime.startsWith('image/') ||
    mime.startsWith('audio/') ||
    mime.startsWith('video/') ||
    (mime.startsWith('application/') && !mime.includes('pkcs7'));

  if ((hasAttachmentId || hasFilename) && (hasFilename || isMedia)) {
    const fallbackExt = mime.split('/')[1]?.split(';')[0] || 'bin';
    const fileName = (payload.filename?.trim() || `adjunto.${fallbackExt}`).slice(0, 255);
    if (payload.body?.attachmentId) {
      out.push({
        attachmentId: payload.body.attachmentId,
        fileName,
        mimeType: mime.slice(0, 120),
        size: Number(payload.body?.size ?? 0),
        mediaKind: classifyMediaKind(mime, fileName),
      });
    }
  }

  if (payload.parts) {
    for (const part of payload.parts) {
      extractAttachments(part, out);
    }
  }
  return out;
}

async function throwGmailApiError(res: Response, fallback: string): Promise<never> {
  if (res.status === 401) {
    throw new Error('GMAIL_AUTH_EXPIRED');
  }
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as {
      error?: { message?: string; errors?: Array<{ reason?: string }> };
    } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    const message = body?.error?.message ?? '';
    if (reason === 'insufficientPermissions' || /insufficient/i.test(message)) {
      throw new Error('GMAIL_MISSING_SCOPES');
    }
    throw new Error(message || fallback);
  }
  throw new Error(fallback);
}

async function fetchAndParseGmailMessages(
  accessToken: string,
  ids: Array<{ id: string }>,
  myEmail: string,
): Promise<GmailMessageSummary[]> {
  const results: GmailMessageSummary[] = [];
  const lowerSelf = myEmail.trim().toLowerCase();

  for (const item of ids) {
    const msgRes = await fetch(
      `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(item.id)}?format=full`,
      { headers: { Authorization: `Bearer ${accessToken}` } },
    );
    if (msgRes.status === 401) {
      throw new Error('GMAIL_AUTH_EXPIRED');
    }
    if (msgRes.status === 403) {
      await throwGmailApiError(msgRes, 'Sin permisos para leer este correo.');
    }
    if (!msgRes.ok) continue;
    const msg = (await msgRes.json()) as {
      id: string;
      threadId?: string;
      internalDate?: string;
      snippet?: string;
      labelIds?: string[];
      payload?: GmailPayloadPart;
    };
    const headers = msg.payload?.headers ?? [];
    const getHeader = (name: string) =>
      headers.find((h) => h.name.toLowerCase() === name.toLowerCase())?.value ?? '';

    const from = getHeader('From');
    const to = getHeader('To');
    const subject = getHeader('Subject') || '(Sin asunto)';
    const rfcMessageId = getHeader('Message-ID').trim() || undefined;
    const labelIds = msg.labelIds ?? [];
    const attachments = extractAttachments(msg.payload);
    const extractedText = extractBodyText(msg.payload) || msg.snippet || '';
    const content =
      extractedText.trim() ||
      (attachments.length > 0
        ? `[${attachments.length} archivo(s) adjunto(s): ${attachments.map((a) => a.fileName).join(', ')}]`
        : '(Sin contenido)');

    const isSent =
      labelIds.includes('SENT') ||
      (Boolean(lowerSelf) && from.toLowerCase().includes(lowerSelf));
    const occurredAt = msg.internalDate
      ? new Date(Number(msg.internalDate)).toISOString()
      : new Date().toISOString();

    results.push({
      externalId: msg.id,
      threadId: msg.threadId,
      rfcMessageId,
      direction: isSent ? 'sent' : 'received',
      subject,
      from,
      fromEmail: extractEmailAddress(from),
      to,
      content: content.slice(0, 9500),
      occurredAt,
      labelIds,
      attachments,
    });
  }

  return results;
}

export async function fetchGmailMessagesForAddresses(
  accessToken: string,
  addresses: string[],
  myEmail: string,
  maxResults = 15,
): Promise<GmailMessageSummary[]> {
  const cleanAddresses = Array.from(
    new Set(addresses.map((a) => a.trim().toLowerCase()).filter((a) => a.includes('@'))),
  );
  if (cleanAddresses.length === 0) return [];

  const q = cleanAddresses.map((addr) => `(from:${addr} OR to:${addr})`).join(' OR ');
  const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
  listUrl.searchParams.set('q', q);
  listUrl.searchParams.set('maxResults', String(maxResults));

  const listRes = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) {
    await throwGmailApiError(listRes, 'No se pudieron consultar los correos de Gmail.');
  }

  const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const ids = listData.messages ?? [];
  if (ids.length === 0) return [];

  return fetchAndParseGmailMessages(accessToken, ids, myEmail);
}

export async function fetchRecentGmailMessages(
  accessToken: string,
  myEmail: string,
  options?: { query?: string; label?: 'ALL' | 'INBOX' | 'SENT'; maxResults?: number },
): Promise<GmailMessageSummary[]> {
  const maxResults = options?.maxResults ?? 20;
  const label = options?.label ?? 'ALL';
  const baseQuery = (options?.query ?? '').trim();

  const listUrl = new URL('https://gmail.googleapis.com/gmail/v1/users/me/messages');
  const qParts: string[] = [];
  if (label === 'INBOX') qParts.push('in:inbox');
  else if (label === 'SENT') qParts.push('in:sent');
  else qParts.push('(in:inbox OR in:sent)');
  if (baseQuery) qParts.push(baseQuery);

  listUrl.searchParams.set('q', qParts.join(' '));
  listUrl.searchParams.set('maxResults', String(maxResults));

  const listRes = await fetch(listUrl.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });
  if (!listRes.ok) {
    await throwGmailApiError(listRes, 'No se pudieron consultar los correos recientes de Gmail.');
  }

  const listData = (await listRes.json()) as { messages?: Array<{ id: string }> };
  const ids = listData.messages ?? [];
  if (ids.length === 0) return [];

  return fetchAndParseGmailMessages(accessToken, ids, myEmail);
}

export async function fetchGmailAttachmentDataUrl(
  accessToken: string,
  messageId: string,
  attachmentId: string,
  mimeType: string,
): Promise<string> {
  const res = await fetch(
    `https://gmail.googleapis.com/gmail/v1/users/me/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`,
    { headers: { Authorization: `Bearer ${accessToken}` } },
  );
  if (!res.ok) {
    await throwGmailApiError(res, 'No se pudo descargar el adjunto desde Gmail.');
  }
  const data = (await res.json()) as { data?: string };
  if (!data.data) {
    throw new Error('El adjunto está vacío.');
  }
  const stdBase64 = data.data.replace(/-/g, '+').replace(/_/g, '/');
  const padLen = (4 - (stdBase64.length % 4)) % 4;
  const padded = stdBase64 + '='.repeat(padLen);
  const safeMime = mimeType || 'application/octet-stream';
  return `data:${safeMime};base64,${padded}`;
}

export async function sendGmailEmail(
  accessToken: string,
  params: {
    to: string;
    subject: string;
    body: string;
    threadId?: string;
    inReplyTo?: string;
    references?: string;
    attachments?: Array<{ fileName: string; mimeType: string; dataUrl: string }>;
  },
): Promise<{ externalId: string }> {
  const toClean = params.to.replace(/[\r\n]/g, '').trim();
  const subjectClean = params.subject.replace(/[\r\n]/g, '').trim();
  if (!toClean || !toClean.includes('@')) {
    throw new Error('Indicá un correo de destino válido.');
  }

  const encodedSubject = `=?UTF-8?B?${btoa(unescape(encodeURIComponent(subjectClean)))}?=`;
  const validAttachments = (params.attachments ?? []).filter(
    (a) => a.dataUrl && a.dataUrl.includes(','),
  );

  const threadHeaders: string[] = [];
  if (params.inReplyTo) {
    const cleanReply = params.inReplyTo.replace(/[\r\n]/g, '').trim();
    if (cleanReply) threadHeaders.push(`In-Reply-To: ${cleanReply}`);
  }
  if (params.references || params.inReplyTo) {
    const cleanRef = (params.references || params.inReplyTo || '').replace(/[\r\n]/g, '').trim();
    if (cleanRef) threadHeaders.push(`References: ${cleanRef}`);
  }

  let rawMime: string;
  if (validAttachments.length === 0) {
    rawMime = [
      `To: ${toClean}`,
      `Subject: ${encodedSubject}`,
      ...threadHeaders,
      'MIME-Version: 1.0',
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      params.body,
    ].join('\r\n');
  } else {
    const boundary = `crm300_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    const lines: string[] = [
      `To: ${toClean}`,
      `Subject: ${encodedSubject}`,
      ...threadHeaders,
      'MIME-Version: 1.0',
      `Content-Type: multipart/mixed; boundary="${boundary}"`,
      '',
      `--${boundary}`,
      'Content-Type: text/plain; charset="UTF-8"',
      'Content-Transfer-Encoding: 8bit',
      '',
      params.body,
    ];

    for (const att of validAttachments) {
      const cleanName = att.fileName.replace(/["\r\n]/g, '_');
      const base64Body = att.dataUrl.split(',')[1] || '';
      const wrappedBase64 = base64Body.replace(/(.{76})/g, '$1\r\n');
      lines.push(
        `--${boundary}`,
        `Content-Type: ${att.mimeType || 'application/octet-stream'}; name="${cleanName}"`,
        'Content-Transfer-Encoding: base64',
        `Content-Disposition: attachment; filename="${cleanName}"`,
        '',
        wrappedBase64,
      );
    }

    lines.push(`--${boundary}--`);
    rawMime = lines.join('\r\n');
  }

  const sendPayload: { raw: string; threadId?: string } = {
    raw: encodeBase64Url(rawMime),
  };
  if (params.threadId) {
    sendPayload.threadId = params.threadId;
  }

  const res = await fetch('https://gmail.googleapis.com/gmail/v1/users/me/messages/send', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(sendPayload),
  });

  if (!res.ok) {
    await throwGmailApiError(res, 'Gmail no pudo enviar el correo. Verificá los datos.');
  }

  const data = (await res.json()) as { id: string };
  return { externalId: data.id };
}
