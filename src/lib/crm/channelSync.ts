import { auth } from '../firebase';
import type { MediaKind, RecordData } from './model';

export interface ServerChannelStatus {
  whatsappApiReady: boolean;
  instagramApiReady: boolean;
  webhookReady: boolean;
  metaOAuthReady?: boolean;
  metaConnectedViaOAuth?: boolean;
  instagramUsername?: string | null;
  whatsappDisplayNumber?: string | null;
  webhookPath: string;
  metaCallbackPath?: string;
  appUrl?: string;
}

export interface IncomingWebhookAttachment {
  fileName: string;
  mimeType: string;
  mediaKind: MediaKind;
  externalUrl: string | null;
}

export interface IncomingWebhookMessage {
  id: string;
  externalId: string;
  channel: 'whatsapp' | 'instagram';
  direction?: 'received' | 'sent';
  senderAccount: string;
  senderName: string;
  content: string;
  occurredAt: string;
  mediaKind: 'text' | 'image' | 'audio' | 'video' | 'file';
  attachments: IncomingWebhookAttachment[];
}

async function getIdTokenOrNull(): Promise<string | null> {
  const user = auth.currentUser;
  if (!user) return null;
  try {
    return await user.getIdToken();
  } catch {
    return null;
  }
}

export async function fetchServerChannelStatus(): Promise<ServerChannelStatus | null> {
  const token = await getIdTokenOrNull();
  if (!token) return null;
  try {
    const res = await fetch('/api/channels/status', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    return (await res.json()) as ServerChannelStatus;
  } catch {
    return null;
  }
}

export async function connectMetaOAuthPopup(): Promise<{ ok: boolean; message: string }> {
  const token = await getIdTokenOrNull();
  if (!token) {
    throw new Error('Tenés que iniciar sesión primero.');
  }
  const res = await fetch('/api/auth/meta/url', {
    headers: { Authorization: `Bearer ${token}` },
  });
  const data = (await res.json()) as { url?: string; error?: string; message?: string };
  if (!res.ok || !data.url) {
    if (data.error === 'META_APP_NOT_CONFIGURED') {
      throw new Error('META_APP_NOT_CONFIGURED');
    }
    throw new Error(data.message || data.error || 'No se pudo iniciar la conexión con Meta.');
  }

  const popup = window.open(data.url, 'meta_oauth', 'width=620,height=720');
  if (!popup) {
    throw new Error('El navegador bloqueó la ventana de Meta. Habilitá las ventanas emergentes e intentá de nuevo.');
  }

  return await new Promise<{ ok: boolean; message: string }>((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      window.clearInterval(closedPoll);
      window.clearTimeout(timeoutId);
    };

    const onMessage = (event: MessageEvent) => {
      const origin = event.origin;
      if (
        origin !== window.location.origin &&
        !origin.endsWith('.run.app') &&
        !origin.includes('localhost')
      ) {
        return;
      }
      if (event.data?.type === 'META_OAUTH_SUCCESS') {
        settled = true;
        cleanup();
        resolve({ ok: true, message: String(event.data?.message || 'Meta conectado.') });
      } else if (event.data?.type === 'META_OAUTH_ERROR') {
        settled = true;
        cleanup();
        reject(new Error(String(event.data?.message || 'Meta rechazó la autorización.')));
      }
    };

    const closedPoll = window.setInterval(() => {
      if (popup.closed && !settled) {
        settled = true;
        cleanup();
        reject(new Error('Se cerró la ventana de Meta antes de completar la conexión.'));
      }
    }, 500);

    const timeoutId = window.setTimeout(() => {
      if (!settled) {
        settled = true;
        cleanup();
        reject(new Error('Tiempo de espera agotado al conectar con Meta.'));
      }
    }, 180_000);

    window.addEventListener('message', onMessage);
  });
}

export async function disconnectMetaOAuth(): Promise<void> {
  const token = await getIdTokenOrNull();
  if (!token) return;
  await fetch('/api/auth/meta/disconnect', {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
  });
}

export async function syncInstagramMessages(): Promise<IncomingWebhookMessage[]> {
  const token = await getIdTokenOrNull();
  if (!token) return [];
  try {
    const res = await fetch('/api/channels/instagram/sync', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { configured?: boolean; items?: IncomingWebhookMessage[] };
    return data.configured && Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function fetchPendingWebhookMessages(): Promise<IncomingWebhookMessage[]> {
  const token = await getIdTokenOrNull();
  if (!token) return [];
  try {
    const res = await fetch('/api/channels/pending', {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return [];
    const data = (await res.json()) as { items?: IncomingWebhookMessage[] };
    return Array.isArray(data.items) ? data.items : [];
  } catch {
    return [];
  }
}

export async function ackWebhookMessages(ids: string[]): Promise<void> {
  if (ids.length === 0) return;
  const token = await getIdTokenOrNull();
  if (!token) return;
  try {
    await fetch('/api/channels/ack', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ ids }),
    });
  } catch {
    // non-fatal
  }
}

export async function fetchProtectedChannelMediaDataUrl(apiPath: string): Promise<string | null> {
  if (!apiPath.startsWith('/api/channels/whatsapp-media/')) return null;
  const token = await getIdTokenOrNull();
  if (!token) return null;
  try {
    const res = await fetch(apiPath, {
      headers: { Authorization: `Bearer ${token}` },
    });
    if (!res.ok) return null;
    const blob = await res.blob();
    return await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
      reader.onerror = () => reject(new Error('No se pudo leer el archivo.'));
      reader.readAsDataURL(blob);
    });
  } catch {
    return null;
  }
}

export async function sendChannelApiReply(params: {
  channel: 'whatsapp' | 'instagram';
  recipient: string;
  message: string;
  attachment?: {
    fileName: string;
    mimeType: string;
    mediaKind: MediaKind;
    dataUrl: string;
  };
}): Promise<{ sentViaApi: boolean; externalId?: string | null; reason?: string }> {
  const token = await getIdTokenOrNull();
  if (!token) {
    return { sentViaApi: false, reason: 'NO_AUTH' };
  }
  const res = await fetch('/api/channels/reply', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(params),
  });
  const data = (await res.json()) as {
    sentViaApi?: boolean;
    externalId?: string | null;
    reason?: string;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo enviar el mensaje por la API del canal.');
  }
  return {
    sentViaApi: Boolean(data.sentViaApi),
    externalId: data.externalId ?? null,
    reason: data.reason,
  };
}

export function subscribeIncomingWebhookStream(
  onMessage: (msg: IncomingWebhookMessage) => void,
): () => void {
  let stopped = false;
  let controller: AbortController | null = null;
  let reconnectTimer: number | null = null;

  async function connect() {
    if (stopped) return;
    const token = await getIdTokenOrNull();
    if (!token || stopped) {
      reconnectTimer = window.setTimeout(connect, 10_000);
      return;
    }

    controller = new AbortController();
    try {
      const res = await fetch('/api/channels/stream', {
        headers: { Authorization: `Bearer ${token}` },
        signal: controller.signal,
      });
      if (!res.ok || !res.body) {
        throw new Error('SSE unavailable');
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';

      while (!stopped) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const blocks = buffer.split('\n\n');
        buffer = blocks.pop() ?? '';

        for (const block of blocks) {
          const lines = block.split('\n');
          let eventName = 'message';
          const dataLines: string[] = [];
          for (const line of lines) {
            if (line.startsWith('event:')) {
              eventName = line.slice(6).trim();
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim());
            }
          }
          if (eventName === 'incoming_message' && dataLines.length > 0) {
            try {
              const parsed = JSON.parse(dataLines.join('\n')) as IncomingWebhookMessage;
              if (parsed?.externalId) onMessage(parsed);
            } catch {
              // ignore malformed SSE chunk
            }
          }
        }
      }
    } catch {
      // reconnect gracefully
    }

    if (!stopped) {
      reconnectTimer = window.setTimeout(connect, 8_000);
    }
  }

  void connect();

  return () => {
    stopped = true;
    controller?.abort();
    if (reconnectTimer !== null) {
      window.clearTimeout(reconnectTimer);
    }
  };
}

export function normalizeDigits(raw: string | undefined | null): string {
  return String(raw ?? '').replace(/\D/g, '');
}

function phonesMatch(a: string, b: string): boolean {
  const da = normalizeDigits(a);
  const db = normalizeDigits(b);
  if (da.length < 7 || db.length < 7) return false;
  if (da === db) return true;
  const tailA = da.slice(-10);
  const tailB = db.slice(-10);
  return tailA.length >= 8 && tailA === tailB;
}

export interface EntityMatchResult {
  kind: 'brands' | 'investors';
  id: string;
  contactId: string | null;
}

export function matchEntityByEmail(
  rawEmail: string,
  brands: RecordData[],
  investors: RecordData[],
  contacts: RecordData[],
): EntityMatchResult | null {
  const target = rawEmail.trim().toLowerCase();
  if (!target || !target.includes('@')) return null;

  const contact = contacts.find((c) => (c.email ?? '').trim().toLowerCase() === target);
  if (contact) {
    if (contact.brand_id) return { kind: 'brands', id: contact.brand_id, contactId: contact.id };
    if (contact.investor_id) return { kind: 'investors', id: contact.investor_id, contactId: contact.id };
  }

  const brand = brands.find((b) => String(b.details?.email ?? '').trim().toLowerCase() === target);
  if (brand) return { kind: 'brands', id: brand.id, contactId: null };

  const investor = investors.find(
    (inv) => String(inv.details?.email ?? '').trim().toLowerCase() === target,
  );
  if (investor) return { kind: 'investors', id: investor.id, contactId: null };

  return null;
}

export function matchEntityByPhone(
  rawPhone: string,
  brands: RecordData[],
  investors: RecordData[],
  contacts: RecordData[],
): EntityMatchResult | null {
  if (normalizeDigits(rawPhone).length < 7) return null;

  const contact = contacts.find((c) => phonesMatch(c.phone ?? '', rawPhone));
  if (contact) {
    if (contact.brand_id) return { kind: 'brands', id: contact.brand_id, contactId: contact.id };
    if (contact.investor_id) return { kind: 'investors', id: contact.investor_id, contactId: contact.id };
  }

  const brand = brands.find(
    (b) =>
      phonesMatch(String(b.details?.whatsapp ?? ''), rawPhone) ||
      phonesMatch(String(b.details?.phone ?? ''), rawPhone),
  );
  if (brand) return { kind: 'brands', id: brand.id, contactId: null };

  const investor = investors.find(
    (inv) =>
      phonesMatch(String(inv.details?.whatsapp ?? ''), rawPhone) ||
      phonesMatch(String(inv.details?.phone ?? ''), rawPhone),
  );
  if (investor) return { kind: 'investors', id: investor.id, contactId: null };

  return null;
}

export function matchEntityByInstagram(
  rawHandleOrId: string,
  brands: RecordData[],
  investors: RecordData[],
): EntityMatchResult | null {
  const clean = rawHandleOrId.trim().toLowerCase().replace(/^@/, '');
  if (!clean) return null;

  const brand = brands.find(
    (b) => String(b.details?.instagram ?? '').trim().toLowerCase().replace(/^@/, '') === clean,
  );
  if (brand) return { kind: 'brands', id: brand.id, contactId: null };

  const investor = investors.find(
    (inv) => String(inv.details?.instagram ?? '').trim().toLowerCase().replace(/^@/, '') === clean,
  );
  if (investor) return { kind: 'investors', id: investor.id, contactId: null };

  return null;
}
