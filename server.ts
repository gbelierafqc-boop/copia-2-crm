import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express, { type NextFunction, type Request, type Response } from 'express';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = 3000;
const BOOTSTRAP_ADMIN_EMAILS = new Set([
  'gbeliera.fqc@gmail.com',
  'cristian@300argentina.com',
]);

interface FirebaseAppletConfig {
  apiKey: string;
  projectId: string;
  firestoreDatabaseId?: string;
}

function loadFirebaseConfig(): FirebaseAppletConfig {
  const raw = fs.readFileSync(path.resolve(__dirname, 'firebase-applet-config.json'), 'utf8');
  return JSON.parse(raw) as FirebaseAppletConfig;
}

const firebaseConfig = loadFirebaseConfig();

export interface WebhookAttachment {
  fileName: string;
  mimeType: string;
  mediaKind: 'image' | 'audio' | 'video' | 'file';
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
  attachments: WebhookAttachment[];
}

interface MetaOAuthSession {
  connectedAt: string;
  connectedByEmail: string;
  instagramAccessToken: string | null;
  instagramPageId: string | null;
  instagramBusinessId: string | null;
  instagramUsername: string | null;
  whatsappAccessToken: string | null;
  whatsappPhoneNumberId: string | null;
  whatsappDisplayNumber: string | null;
}

const metaOAuthStates = new Map<string, { uid: string; email: string; redirectUri: string; expiresAt: number }>();
let metaOAuthSession: MetaOAuthSession | null = null;

function getMetaAppBaseUrl(): string {
  const raw = (process.env.APP_URL ?? '').trim();
  if (raw) return raw.replace(/\/+$/, '');
  return `http://localhost:${PORT}`;
}

function getActiveWhatsAppCreds() {
  const envToken = (process.env.WHATSAPP_ACCESS_TOKEN ?? '').trim();
  const envPhoneId = (process.env.WHATSAPP_PHONE_NUMBER_ID ?? '').trim();
  if (envToken && envPhoneId) {
    return {
      token: envToken,
      phoneId: envPhoneId,
      displayNumber: null as string | null,
      source: 'env' as const,
    };
  }
  if (metaOAuthSession?.whatsappAccessToken && metaOAuthSession.whatsappPhoneNumberId) {
    return {
      token: metaOAuthSession.whatsappAccessToken,
      phoneId: metaOAuthSession.whatsappPhoneNumberId,
      displayNumber: metaOAuthSession.whatsappDisplayNumber,
      source: 'oauth' as const,
    };
  }
  return null;
}

function getActiveInstagramCreds() {
  const envToken = (process.env.INSTAGRAM_ACCESS_TOKEN ?? '').trim();
  const envPageId = (process.env.INSTAGRAM_PAGE_ID ?? '').trim();
  if (envToken && envPageId) {
    return {
      token: envToken,
      pageId: envPageId,
      businessId: null as string | null,
      username: null as string | null,
      source: 'env' as const,
    };
  }
  if (metaOAuthSession?.instagramAccessToken && metaOAuthSession.instagramPageId) {
    return {
      token: metaOAuthSession.instagramAccessToken,
      pageId: metaOAuthSession.instagramPageId,
      businessId: metaOAuthSession.instagramBusinessId,
      username: metaOAuthSession.instagramUsername,
      source: 'oauth' as const,
    };
  }
  return null;
}

interface VerifiedSession {
  uid: string;
  email: string;
  expiresAt: number;
}

interface AuthedRequest extends Request {
  crmUser?: { uid: string; email: string };
  rawBody?: Buffer;
}

const tokenCache = new Map<string, VerifiedSession>();
const pendingWebhookMessages: IncomingWebhookMessage[] = [];
const sseClients = new Set<Response>();

function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

function safeCompare(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function verifyCrmBearerToken(idToken: string): Promise<{ uid: string; email: string } | null> {
  if (!idToken || idToken.length > 8192) return null;
  const cacheKey = crypto.createHash('sha256').update(idToken).digest('hex');
  const cached = tokenCache.get(cacheKey);
  if (cached && cached.expiresAt > Date.now()) {
    return { uid: cached.uid, email: cached.email };
  }

  const lookupRes = await fetch(
    `https://identitytoolkit.googleapis.com/v1/accounts:lookup?key=${encodeURIComponent(firebaseConfig.apiKey)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ idToken }),
    },
  );
  if (!lookupRes.ok) return null;

  const lookupData = (await lookupRes.json()) as {
    users?: Array<{ localId?: string; email?: string; emailVerified?: boolean }>;
  };
  const user = lookupData.users?.[0];
  const email = user?.email?.trim().toLowerCase() ?? '';
  if (!user?.localId || !email || !user.emailVerified) {
    return null;
  }

  if (!BOOTSTRAP_ADMIN_EMAILS.has(email)) {
    const dbId = firebaseConfig.firestoreDatabaseId || '(default)';
    const key = emailToKey(email);
    const docUrl = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(dbId)}/documents/authorized_users/${encodeURIComponent(key)}`;
    const authRes = await fetch(docUrl, {
      headers: { Authorization: `Bearer ${idToken}` },
    });
    if (!authRes.ok) return null;
    const authDoc = (await authRes.json()) as {
      fields?: { active?: { booleanValue?: boolean } };
    };
    if (authDoc.fields?.active?.booleanValue !== true) {
      return null;
    }
  }

  if (tokenCache.size > 200) {
    tokenCache.clear();
  }
  tokenCache.set(cacheKey, {
    uid: user.localId,
    email,
    expiresAt: Date.now() + 45_000,
  });

  return { uid: user.localId, email };
}

async function requireCrmUser(req: AuthedRequest, res: Response, next: NextFunction) {
  const header = req.headers.authorization ?? '';
  const match = /^Bearer\s+(.+)$/i.exec(header);
  if (!match) {
    res.status(401).json({ error: 'Sesión no autenticada.' });
    return;
  }
  try {
    const verified = await verifyCrmBearerToken(match[1].trim());
    if (!verified) {
      res.status(403).json({ error: 'Usuario no autorizado en el CRM.' });
      return;
    }
    req.crmUser = verified;
    next();
  } catch {
    res.status(401).json({ error: 'No se pudo validar la sesión.' });
  }
}

function enqueueIncomingMessage(msg: IncomingWebhookMessage) {
  if (pendingWebhookMessages.some((m) => m.externalId === msg.externalId)) {
    return;
  }
  pendingWebhookMessages.unshift(msg);
  if (pendingWebhookMessages.length > 200) {
    pendingWebhookMessages.length = 200;
  }
  const payload = `event: incoming_message\ndata: ${JSON.stringify(msg)}\n\n`;
  for (const client of sseClients) {
    try {
      client.write(payload);
    } catch {
      sseClients.delete(client);
    }
  }
}

function sanitizeHttpUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString().slice(0, 1000);
    }
  } catch {
    // ignore invalid URL
  }
  return null;
}

function parseMetaWebhookPayload(body: Record<string, unknown>): IncomingWebhookMessage[] {
  const out: IncomingWebhookMessage[] = [];
  const entries = Array.isArray(body.entry) ? body.entry : [];

  if (body.object === 'whatsapp_business_account') {
    for (const rawEntry of entries) {
      const entry = rawEntry as Record<string, unknown>;
      const changes = Array.isArray(entry.changes) ? entry.changes : [];
      for (const rawChange of changes) {
        const change = rawChange as Record<string, unknown>;
        const value = (change.value ?? {}) as Record<string, unknown>;
        const contacts = Array.isArray(value.contacts)
          ? (value.contacts as Array<Record<string, unknown>>)
          : [];
        const messages = Array.isArray(value.messages)
          ? (value.messages as Array<Record<string, unknown>>)
          : [];

        for (const msg of messages) {
          const from = String(msg.from ?? '').trim().slice(0, 64);
          const extId = String(msg.id ?? '').trim().slice(0, 180);
          if (!from || !extId) continue;

          const contactMatch = contacts.find((c) => String(c.wa_id ?? '') === from);
          const profileObj = (contactMatch?.profile ?? {}) as Record<string, unknown>;
          const senderName = String(profileObj.name ?? from).trim().slice(0, 120);
          const tsSec = Number(msg.timestamp ?? 0);
          const occurredAt =
            tsSec > 0 ? new Date(tsSec * 1000).toISOString() : new Date().toISOString();

          const msgType = String(msg.type ?? 'text');
          const attachments: WebhookAttachment[] = [];
          let content = '';
          let mediaKind: IncomingWebhookMessage['mediaKind'] = 'text';

          if (msgType === 'text') {
            const textObj = (msg.text ?? {}) as Record<string, unknown>;
            content = String(textObj.body ?? '').trim();
          } else if (msgType === 'image' || msgType === 'audio' || msgType === 'video' || msgType === 'document') {
            const mediaObj = (msg[msgType] ?? {}) as Record<string, unknown>;
            const mimeType = String(
              mediaObj.mime_type ??
                (msgType === 'image'
                  ? 'image/jpeg'
                  : msgType === 'audio'
                    ? 'audio/ogg'
                    : msgType === 'video'
                      ? 'video/mp4'
                      : 'application/octet-stream'),
            ).slice(0, 120);
            const mappedKind = msgType === 'document' ? 'file' : msgType;
            mediaKind = mappedKind;
            const fileName = String(
              mediaObj.filename ??
                `whatsapp_${msgType}_${extId.slice(-6)}.${mimeType.split('/')[1]?.split(';')[0] || 'bin'}`,
            ).slice(0, 255);
            const caption = String(mediaObj.caption ?? '').trim();
            const waMediaId = String(mediaObj.id ?? '').trim();
            const resolvedUrl =
              sanitizeHttpUrl(mediaObj.url) ??
              (waMediaId && /^[a-zA-Z0-9_-]{4,120}$/.test(waMediaId)
                ? `/api/channels/whatsapp-media/${encodeURIComponent(waMediaId)}`
                : null);
            content = caption || `[${mappedKind.toUpperCase()} recibido por WhatsApp: ${fileName}]`;
            attachments.push({
              fileName,
              mimeType,
              mediaKind: mappedKind,
              externalUrl: resolvedUrl,
            });
          } else {
            content = `[Mensaje WhatsApp (${msgType})]`;
          }

          if (!content) continue;
          out.push({
            id: `wa_${crypto.randomBytes(8).toString('hex')}`,
            externalId: `wa_${extId}`,
            channel: 'whatsapp',
            senderAccount: from.startsWith('+') ? from : `+${from}`,
            senderName,
            content: content.slice(0, 9500),
            occurredAt,
            mediaKind,
            attachments,
          });
        }
      }
    }
  } else if (body.object === 'instagram') {
    for (const rawEntry of entries) {
      const entry = rawEntry as Record<string, unknown>;
      const messaging = Array.isArray(entry.messaging) ? entry.messaging : [];
      for (const rawEv of messaging) {
        const ev = rawEv as Record<string, unknown>;
        const messageObj = (ev.message ?? {}) as Record<string, unknown>;
        if (messageObj.is_echo === true) continue;
        const senderObj = (ev.sender ?? {}) as Record<string, unknown>;
        const senderId = String(senderObj.id ?? '').trim().slice(0, 120);
        const mid = String(messageObj.mid ?? '').trim().slice(0, 180);
        if (!senderId || !mid) continue;

        const ts = Number(ev.timestamp ?? 0);
        const occurredAt =
          ts > 0 ? new Date(ts).toISOString() : new Date().toISOString();
        const rawAttachments = Array.isArray(messageObj.attachments)
          ? (messageObj.attachments as Array<Record<string, unknown>>)
          : [];
        const attachments: WebhookAttachment[] = [];
        let mediaKind: IncomingWebhookMessage['mediaKind'] = 'text';

        for (const rawAtt of rawAttachments.slice(0, 10)) {
          const type = String(rawAtt.type ?? 'file');
          const payload = (rawAtt.payload ?? {}) as Record<string, unknown>;
          const mapped =
            type === 'image' || type === 'audio' || type === 'video' ? type : 'file';
          if (mediaKind === 'text') mediaKind = mapped;
          attachments.push({
            fileName: `instagram_${mapped}_${mid.slice(-6)}`,
            mimeType:
              mapped === 'image'
                ? 'image/jpeg'
                : mapped === 'audio'
                  ? 'audio/mpeg'
                  : mapped === 'video'
                    ? 'video/mp4'
                    : 'application/octet-stream',
            mediaKind: mapped,
            externalUrl: sanitizeHttpUrl(payload.url),
          });
        }

        const text = String(messageObj.text ?? '').trim();
        const content =
          text ||
          (attachments.length > 0
            ? `[Adjunto recibido por Instagram (${attachments.map((a) => a.mediaKind).join(', ')})]`
            : '');
        if (!content) continue;

        out.push({
          id: `ig_${crypto.randomBytes(8).toString('hex')}`,
          externalId: `ig_${mid}`,
          channel: 'instagram',
          senderAccount: senderId,
          senderName: `Instagram ${senderId}`,
          content: content.slice(0, 9500),
          occurredAt,
          mediaKind,
          attachments,
        });
      }
    }
  }

  return out;
}

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  app.use(
    express.json({
      limit: '2mb',
      verify: (req, _res, buf) => {
        (req as AuthedRequest).rawBody = buf;
      },
    }),
  );

  // Meta WhatsApp Business & Instagram Webhook verification
  app.get('/api/webhooks/meta', (req: Request, res: Response) => {
    const mode = String(req.query['hub.mode'] ?? '');
    const token = String(req.query['hub.verify_token'] ?? '');
    const challenge = String(req.query['hub.challenge'] ?? '');
    const expected = (process.env.META_WEBHOOK_VERIFY_TOKEN ?? '').trim();

    if (!expected || mode !== 'subscribe' || !safeCompare(token, expected)) {
      res.status(403).send('Forbidden');
      return;
    }
    res.status(200).type('text/plain').send(challenge);
  });

  // Meta WhatsApp Business & Instagram Webhook incoming event receiver
  app.post('/api/webhooks/meta', (req: AuthedRequest, res: Response) => {
    const appSecret = (process.env.META_APP_SECRET ?? '').trim();
    if (!appSecret && process.env.NODE_ENV === 'production') {
      res.status(503).json({ error: 'META_APP_SECRET not configured' });
      return;
    }

    if (appSecret) {
      const sigHeader = String(req.headers['x-hub-signature-256'] ?? '');
      const raw = req.rawBody ?? Buffer.from('');
      const expectedSig = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`;
      if (!sigHeader || !safeCompare(sigHeader, expectedSig)) {
        res.status(401).json({ error: 'Invalid signature' });
        return;
      }
    }

    const body = (req.body && typeof req.body === 'object' ? req.body : {}) as Record<string, unknown>;
    const parsed = parseMetaWebhookPayload(body);
    for (const item of parsed) {
      enqueueIncomingMessage(item);
    }

    res.status(200).json({ received: parsed.length });
  });

  // Meta 3P OAuth Popup Flow (Instagram Messaging + WhatsApp Business)
  app.get('/api/auth/meta/url', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const appId = (process.env.META_APP_ID ?? '').trim();
    const appSecret = (process.env.META_APP_SECRET ?? '').trim();
    if (!appId || !appSecret) {
      res.status(400).json({
        error: 'META_APP_NOT_CONFIGURED',
        message: 'Falta configurar META_APP_ID y META_APP_SECRET en los Secrets del servidor.',
      });
      return;
    }

    const now = Date.now();
    for (const [k, v] of metaOAuthStates.entries()) {
      if (v.expiresAt <= now) metaOAuthStates.delete(k);
    }

    const redirectUri = `${getMetaAppBaseUrl()}/auth/meta/callback`;
    const state = crypto.randomBytes(24).toString('hex');
    metaOAuthStates.set(state, {
      uid: req.crmUser!.uid,
      email: req.crmUser!.email,
      redirectUri,
      expiresAt: now + 10 * 60 * 1000,
    });

    const params = new URLSearchParams({
      client_id: appId,
      redirect_uri: redirectUri,
      state,
      response_type: 'code',
      scope: [
        'instagram_basic',
        'instagram_manage_messages',
        'pages_show_list',
        'pages_messaging',
        'pages_read_engagement',
        'whatsapp_business_management',
        'whatsapp_business_messaging',
        'business_management',
      ].join(','),
    });

    res.json({
      url: `https://www.facebook.com/v21.0/dialog/oauth?${params.toString()}`,
      redirectUri,
    });
  });

  app.get(['/auth/meta/callback', '/auth/meta/callback/'], async (req: Request, res: Response) => {
    const sendPopupResult = (ok: boolean, message: string) => {
      const payloadJson = JSON.stringify({
        type: ok ? 'META_OAUTH_SUCCESS' : 'META_OAUTH_ERROR',
        message,
      }).replace(/</g, '\\u003c');
      res
        .status(ok ? 200 : 400)
        .type('html')
        .send(
          `<!doctype html><html><body style="font-family:sans-serif;padding:24px;text-align:center;">
            <script>
              if (window.opener) {
                window.opener.postMessage(${payloadJson}, '*');
                window.close();
              }
            </script>
            <p>${ok ? 'Meta conectado correctamente. Ya podés cerrar esta ventana.' : 'No se pudo completar la conexión con Meta. Cerrá esta ventana y volvé a intentar.'}</p>
          </body></html>`,
        );
    };

    const code = String(req.query.code ?? '').trim();
    const state = String(req.query.state ?? '').trim();
    const oauthErr = String(req.query.error ?? '').trim();

    if (oauthErr) {
      sendPopupResult(false, 'Autorización cancelada en Meta.');
      return;
    }

    const storedState = state ? metaOAuthStates.get(state) : undefined;
    if (state) metaOAuthStates.delete(state);
    if (!storedState || storedState.expiresAt <= Date.now() || !code) {
      sendPopupResult(false, 'La sesión de autorización venció. Volvé a intentarlo.');
      return;
    }

    const appId = (process.env.META_APP_ID ?? '').trim();
    const appSecret = (process.env.META_APP_SECRET ?? '').trim();
    if (!appId || !appSecret) {
      sendPopupResult(false, 'Credenciales de Meta App no configuradas.');
      return;
    }

    try {
      const tokenParams = new URLSearchParams({
        client_id: appId,
        client_secret: appSecret,
        redirect_uri: storedState.redirectUri,
        code,
      });
      const tokenRes = await fetch(
        `https://graph.facebook.com/v21.0/oauth/access_token?${tokenParams.toString()}`,
      );
      if (!tokenRes.ok) {
        sendPopupResult(false, 'Meta rechazó el intercambio de código.');
        return;
      }
      const tokenJson = (await tokenRes.json()) as { access_token?: string };
      let userToken = (tokenJson.access_token ?? '').trim();
      if (!userToken) {
        sendPopupResult(false, 'Meta no devolvió token de acceso.');
        return;
      }

      // Exchange for long-lived user token when supported
      try {
        const longParams = new URLSearchParams({
          grant_type: 'fb_exchange_token',
          client_id: appId,
          client_secret: appSecret,
          fb_exchange_token: userToken,
        });
        const longRes = await fetch(
          `https://graph.facebook.com/v21.0/oauth/access_token?${longParams.toString()}`,
        );
        if (longRes.ok) {
          const longJson = (await longRes.json()) as { access_token?: string };
          if (longJson.access_token) userToken = longJson.access_token.trim();
        }
      } catch {
        // fallback to short-lived token
      }

      // Discover connected Pages + Instagram Business Account
      let instagramAccessToken: string | null = null;
      let instagramPageId: string | null = null;
      let instagramBusinessId: string | null = null;
      let instagramUsername: string | null = null;

      try {
        const accountsRes = await fetch(
          `https://graph.facebook.com/v21.0/me/accounts?fields=id,name,access_token,instagram_business_account{id,username}`,
          { headers: { Authorization: `Bearer ${userToken}` } },
        );
        if (accountsRes.ok) {
          const accountsData = (await accountsRes.json()) as {
            data?: Array<{
              id?: string;
              access_token?: string;
              instagram_business_account?: { id?: string; username?: string };
            }>;
          };
          const pages = accountsData.data ?? [];
          const preferredPage = pages.find((p) => p.instagram_business_account?.id) ?? pages[0];
          if (preferredPage?.id && preferredPage.access_token) {
            instagramPageId = preferredPage.id;
            instagramAccessToken = preferredPage.access_token;
            instagramBusinessId = preferredPage.instagram_business_account?.id ?? null;
            instagramUsername = preferredPage.instagram_business_account?.username ?? null;

            // Subscribe Page to receive incoming messaging webhooks automatically
            await fetch(
              `https://graph.facebook.com/v21.0/${encodeURIComponent(preferredPage.id)}/subscribed_apps?subscribed_fields=messages`,
              {
                method: 'POST',
                headers: { Authorization: `Bearer ${preferredPage.access_token}` },
              },
            ).catch(() => undefined);
          }
        }
      } catch {
        // non-fatal if only WhatsApp was granted
      }

      // Discover WhatsApp Business Account & Phone Number
      let whatsappAccessToken: string | null = null;
      let whatsappPhoneNumberId: string | null = null;
      let whatsappDisplayNumber: string | null = null;

      try {
        const bizRes = await fetch(
          `https://graph.facebook.com/v21.0/me/businesses?fields=id,name,owned_whatsapp_business_accounts{id,name,phone_numbers{id,display_phone_number}}`,
          { headers: { Authorization: `Bearer ${userToken}` } },
        );
        if (bizRes.ok) {
          const bizData = (await bizRes.json()) as {
            data?: Array<{
              owned_whatsapp_business_accounts?: {
                data?: Array<{
                  id?: string;
                  phone_numbers?: {
                    data?: Array<{ id?: string; display_phone_number?: string }>;
                  };
                }>;
              };
            }>;
          };
          for (const biz of bizData.data ?? []) {
            for (const waba of biz.owned_whatsapp_business_accounts?.data ?? []) {
              const num = waba.phone_numbers?.data?.[0];
              if (num?.id) {
                whatsappPhoneNumberId = num.id;
                whatsappDisplayNumber = num.display_phone_number ?? null;
                whatsappAccessToken = userToken;
                break;
              }
            }
            if (whatsappPhoneNumberId) break;
          }
        }
      } catch {
        // non-fatal if only Instagram was granted
      }

      metaOAuthSession = {
        connectedAt: new Date().toISOString(),
        connectedByEmail: storedState.email,
        instagramAccessToken,
        instagramPageId,
        instagramBusinessId,
        instagramUsername,
        whatsappAccessToken,
        whatsappPhoneNumberId,
        whatsappDisplayNumber,
      };

      sendPopupResult(true, 'Meta conectado correctamente.');
    } catch {
      sendPopupResult(false, 'Error interno al conectar con Meta.');
    }
  });

  app.post('/api/auth/meta/disconnect', requireCrmUser, (_req: AuthedRequest, res: Response) => {
    metaOAuthSession = null;
    res.json({ ok: true });
  });

  // Authenticated CRM Channel APIs
  app.get('/api/channels/status', requireCrmUser, (_req: AuthedRequest, res: Response) => {
    const waCreds = getActiveWhatsAppCreds();
    const igCreds = getActiveInstagramCreds();
    const webhookReady = Boolean(process.env.META_WEBHOOK_VERIFY_TOKEN?.trim());
    const metaOAuthReady = Boolean(
      process.env.META_APP_ID?.trim() && process.env.META_APP_SECRET?.trim(),
    );

    res.json({
      whatsappApiReady: Boolean(waCreds),
      instagramApiReady: Boolean(igCreds),
      webhookReady,
      metaOAuthReady,
      metaConnectedViaOAuth: Boolean(metaOAuthSession),
      instagramUsername: igCreds?.username ?? null,
      whatsappDisplayNumber: waCreds?.displayNumber ?? null,
      webhookPath: '/api/webhooks/meta',
      metaCallbackPath: '/auth/meta/callback',
      appUrl: getMetaAppBaseUrl(),
    });
  });

  app.get(
    '/api/channels/instagram/sync',
    requireCrmUser,
    async (_req: AuthedRequest, res: Response) => {
      const igCreds = getActiveInstagramCreds();
      if (!igCreds) {
        res.json({ configured: false, items: [] });
        return;
      }
      try {
        const fields = encodeURIComponent(
          'id,updated_time,participants,messages.limit(10){id,created_time,from,to,message,attachments{mime_type,name,file_url,image_data,video_data}}',
        );
        const convRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(igCreds.pageId)}/conversations?platform=instagram&fields=${fields}&limit=15`,
          { headers: { Authorization: `Bearer ${igCreds.token}` } },
        );
        if (!convRes.ok) {
          const errText = await convRes.text().catch(() => '');
          res.status(502).json({
            error: `Instagram Graph API error (${convRes.status}). ${errText.slice(0, 180)}`,
          });
          return;
        }
        const convJson = (await convRes.json()) as {
          data?: Array<{
            id?: string;
            participants?: {
              data?: Array<{ id?: string; username?: string; name?: string }>;
            };
            messages?: {
              data?: Array<{
                id?: string;
                created_time?: string;
                from?: { id?: string; username?: string; name?: string };
                message?: string;
                attachments?: {
                  data?: Array<{
                    mime_type?: string;
                    name?: string;
                    file_url?: string;
                    image_data?: { url?: string };
                    video_data?: { url?: string };
                  }>;
                };
              }>;
            };
          }>;
        };

        const items: IncomingWebhookMessage[] = [];
        for (const conv of convJson.data ?? []) {
          const participants = conv.participants?.data ?? [];
          const otherParticipant = participants.find(
            (p) =>
              p.id &&
              p.id !== igCreds.pageId &&
              p.id !== igCreds.businessId,
          );

          for (const msg of conv.messages?.data ?? []) {
            if (!msg.id) continue;
            const fromId = String(msg.from?.id ?? '').trim();
            const isSentByUs =
              Boolean(fromId) &&
              (fromId === igCreds.pageId || (igCreds.businessId && fromId === igCreds.businessId));

            const rawAtts = msg.attachments?.data ?? [];
            const attachments: WebhookAttachment[] = [];
            let mediaKind: IncomingWebhookMessage['mediaKind'] = 'text';

            for (const att of rawAtts.slice(0, 10)) {
              const mime = String(att.mime_type ?? 'application/octet-stream').slice(0, 120);
              const kind: WebhookAttachment['mediaKind'] = mime.startsWith('image/')
                ? 'image'
                : mime.startsWith('audio/')
                  ? 'audio'
                  : mime.startsWith('video/')
                    ? 'video'
                    : 'file';
              if (mediaKind === 'text') mediaKind = kind;
              const externalUrl = sanitizeHttpUrl(
                att.image_data?.url ?? att.video_data?.url ?? att.file_url,
              );
              attachments.push({
                fileName: String(att.name ?? `instagram_${kind}_${msg.id.slice(-6)}`).slice(0, 200),
                mimeType: mime,
                mediaKind: kind,
                externalUrl,
              });
            }

            const text = String(msg.message ?? '').trim();
            const content =
              text ||
              (attachments.length > 0
                ? `[Adjunto en Instagram (${attachments.map((a) => a.mediaKind).join(', ')})]`
                : '');
            if (!content) continue;

            const contactHandle =
              otherParticipant?.username ||
              msg.from?.username ||
              otherParticipant?.name ||
              otherParticipant?.id ||
              fromId;

            if (!contactHandle) continue;

            items.push({
              id: `ig_sync_${msg.id}`,
              externalId: `ig_${msg.id}`,
              channel: 'instagram',
              direction: isSentByUs ? 'sent' : 'received',
              senderAccount: contactHandle,
              senderName:
                otherParticipant?.username
                  ? `@${otherParticipant.username}`
                  : otherParticipant?.name || `Instagram ${contactHandle}`,
              content: content.slice(0, 9500),
              occurredAt: msg.created_time || new Date().toISOString(),
              mediaKind,
              attachments,
            });
          }
        }

        res.json({ configured: true, items });
      } catch {
        res.status(502).json({ error: 'No se pudieron sincronizar los mensajes de Instagram.' });
      }
    },
  );

  app.get('/api/channels/pending', requireCrmUser, (_req: AuthedRequest, res: Response) => {
    res.json({ items: pendingWebhookMessages });
  });

  app.post('/api/channels/ack', requireCrmUser, (req: AuthedRequest, res: Response) => {
    const ids = Array.isArray(req.body?.ids)
      ? req.body.ids.filter((v: unknown): v is string => typeof v === 'string').slice(0, 200)
      : [];
    if (ids.length > 0) {
      const idSet = new Set(ids);
      for (let i = pendingWebhookMessages.length - 1; i >= 0; i--) {
        if (idSet.has(pendingWebhookMessages[i].id) || idSet.has(pendingWebhookMessages[i].externalId)) {
          pendingWebhookMessages.splice(i, 1);
        }
      }
    }
    res.json({ ok: true });
  });

  app.get('/api/channels/stream', requireCrmUser, (req: AuthedRequest, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    res.write(`event: connected\ndata: ${JSON.stringify({ ok: true })}\n\n`);
    sseClients.add(res);

    const heartbeat = setInterval(() => {
      try {
        res.write(': keepalive\n\n');
      } catch {
        clearInterval(heartbeat);
        sseClients.delete(res);
      }
    }, 25_000);

    req.on('close', () => {
      clearInterval(heartbeat);
      sseClients.delete(res);
    });
  });

  app.get(
    '/api/channels/whatsapp-media/:mediaId',
    requireCrmUser,
    async (req: AuthedRequest, res: Response) => {
      const mediaId = String(req.params.mediaId ?? '').trim();
      if (!/^[a-zA-Z0-9_-]{4,120}$/.test(mediaId)) {
        res.status(400).json({ error: 'ID de archivo inválido.' });
        return;
      }
      const waCreds = getActiveWhatsAppCreds();
      const token = waCreds?.token;
      if (!token) {
        res.status(503).json({ error: 'WHATSAPP_ACCESS_TOKEN no configurado en el servidor.' });
        return;
      }
      try {
        const metaRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(mediaId)}`,
          { headers: { Authorization: `Bearer ${token}` } },
        );
        if (!metaRes.ok) {
          res.status(502).json({ error: 'No se pudo obtener la URL de descarga desde Meta.' });
          return;
        }
        const metaJson = (await metaRes.json()) as { url?: string; mime_type?: string };
        const downloadUrl = sanitizeHttpUrl(metaJson.url);
        if (!downloadUrl) {
          res.status(404).json({ error: 'Archivo no disponible en Meta.' });
          return;
        }
        const parsed = new URL(downloadUrl);
        if (
          parsed.protocol !== 'https:' ||
          !(
            parsed.hostname.endsWith('.fbsbx.com') ||
            parsed.hostname.endsWith('.fbcdn.net') ||
            parsed.hostname.endsWith('.whatsapp.net') ||
            parsed.hostname.endsWith('.facebook.com')
          )
        ) {
          res.status(403).json({ error: 'Origen de descarga no permitido.' });
          return;
        }
        const fileRes = await fetch(downloadUrl, {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (!fileRes.ok) {
          res.status(502).json({ error: 'Error descargando el archivo desde Meta.' });
          return;
        }
        const buf = Buffer.from(await fileRes.arrayBuffer());
        res.setHeader(
          'Content-Type',
          fileRes.headers.get('content-type') || metaJson.mime_type || 'application/octet-stream',
        );
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.send(buf);
      } catch {
        res.status(502).json({ error: 'No se pudo descargar el archivo de WhatsApp.' });
      }
    },
  );

  app.post('/api/channels/reply', requireCrmUser, async (req: AuthedRequest, res: Response) => {
    const channel = String(req.body?.channel ?? '');
    const recipient = String(req.body?.recipient ?? '').trim();
    const message = String(req.body?.message ?? '').trim();
    const attachment = req.body?.attachment as
      | {
          fileName?: unknown;
          mimeType?: unknown;
          mediaKind?: unknown;
          dataUrl?: unknown;
        }
      | undefined;

    const hasAttachment = Boolean(
      attachment && typeof attachment.dataUrl === 'string' && attachment.dataUrl.startsWith('data:'),
    );

    if ((!message && !hasAttachment) || message.length > 4096) {
      res.status(400).json({ error: 'El mensaje debe tener entre 1 y 4096 caracteres.' });
      return;
    }

    if (channel === 'whatsapp') {
      const waCreds = getActiveWhatsAppCreds();
      const token = waCreds?.token;
      const phoneId = waCreds?.phoneId;
      if (!token || !phoneId) {
        res.json({ sentViaApi: false, reason: 'NOT_CONFIGURED' });
        return;
      }
      const digits = recipient.replace(/\D/g, '');
      if (!digits || digits.length < 7 || digits.length > 20) {
        res.status(400).json({ error: 'Número de WhatsApp destino inválido.' });
        return;
      }

      let waPayload: Record<string, unknown> = {
        messaging_product: 'whatsapp',
        to: digits,
        type: 'text',
        text: { body: message },
      };

      if (hasAttachment && attachment && typeof attachment.dataUrl === 'string') {
        const dataMatch = /^data:([^;]+);base64,(.+)$/.exec(attachment.dataUrl);
        if (!dataMatch) {
          res.status(400).json({ error: 'Formato de adjunto inválido.' });
          return;
        }
        const mimeType = String(attachment.mimeType || dataMatch[1] || 'application/octet-stream')
          .split(';')[0]
          .trim();
        const fileBuf = Buffer.from(dataMatch[2], 'base64');
        const fileName = String(attachment.fileName || 'archivo').slice(0, 180);
        const form = new FormData();
        form.append('messaging_product', 'whatsapp');
        form.append('type', mimeType);
        form.append('file', new Blob([fileBuf], { type: mimeType }), fileName);

        const uploadRes = await fetch(
          `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/media`,
          {
            method: 'POST',
            headers: { Authorization: `Bearer ${token}` },
            body: form,
          },
        );
        if (!uploadRes.ok) {
          const errText = await uploadRes.text().catch(() => '');
          res.status(502).json({
            error: `WhatsApp no aceptó el archivo (${uploadRes.status}). ${errText.slice(0, 180)}`,
          });
          return;
        }
        const uploadData = (await uploadRes.json()) as { id?: string };
        if (!uploadData.id) {
          res.status(502).json({ error: 'WhatsApp no devolvió el ID del archivo.' });
          return;
        }
        const kind =
          attachment.mediaKind === 'image' ||
          attachment.mediaKind === 'audio' ||
          attachment.mediaKind === 'video'
            ? attachment.mediaKind
            : 'document';
        const mediaBody: Record<string, unknown> = { id: uploadData.id };
        if (kind === 'document') mediaBody.filename = fileName;
        if (message && (kind === 'image' || kind === 'video' || kind === 'document')) {
          mediaBody.caption = message;
        }
        waPayload = {
          messaging_product: 'whatsapp',
          to: digits,
          type: kind,
          [kind]: mediaBody,
        };
      }

      const graphRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(phoneId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify(waPayload),
        },
      );
      if (!graphRes.ok) {
        const errText = await graphRes.text().catch(() => '');
        res.status(502).json({
          error: `WhatsApp Cloud API rechazó el envío (${graphRes.status}). ${errText.slice(0, 180)}`,
        });
        return;
      }
      const data = (await graphRes.json()) as { messages?: Array<{ id?: string }> };
      res.json({ sentViaApi: true, externalId: data.messages?.[0]?.id ?? null });
      return;
    }

    if (channel === 'instagram') {
      const igCreds = getActiveInstagramCreds();
      const token = igCreds?.token;
      const pageId = igCreds?.pageId;
      if (!token || !pageId) {
        res.json({ sentViaApi: false, reason: 'NOT_CONFIGURED' });
        return;
      }
      if (!/^[a-zA-Z0-9_.-]{3,120}$/.test(recipient)) {
        res.status(400).json({ error: 'ID de destinatario de Instagram inválido para la API.' });
        return;
      }
      const graphRes = await fetch(
        `https://graph.facebook.com/v21.0/${encodeURIComponent(pageId)}/messages`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${token}`,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            recipient: { id: recipient },
            message: { text: message },
          }),
        },
      );
      if (!graphRes.ok) {
        const errText = await graphRes.text().catch(() => '');
        res.status(502).json({
          error: `Instagram API rechazó el envío (${graphRes.status}). ${errText.slice(0, 180)}`,
        });
        return;
      }
      const data = (await graphRes.json()) as { message_id?: string };
      res.json({ sentViaApi: true, externalId: data.message_id ?? null });
      return;
    }

    res.status(400).json({ error: 'Canal no compatible con envío directo por servidor.' });
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ ok: true });
  });

  const httpServer = http.createServer(app);

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR === 'true' ? false : { server: httpServer },
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  httpServer.listen(PORT, '0.0.0.0', () => {
    console.log(`CRM 300 ARGENTINA server running on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
