import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { toast } from 'sonner';
import {
  clearGmailToken,
  reconnectGoogleWorkspace,
  subscribeGmailToken,
} from '../firebase';
import {
  fetchGoogleCalendarEvents,
  type GoogleCalendarEventItem,
} from './calendar';
import {
  ackWebhookMessages,
  connectMetaOAuthPopup,
  disconnectMetaOAuth,
  fetchPendingWebhookMessages,
  fetchServerChannelStatus,
  matchEntityByEmail,
  matchEntityByInstagram,
  matchEntityByPhone,
  subscribeIncomingWebhookStream,
  syncInstagramMessages,
  type IncomingWebhookMessage,
  type ServerChannelStatus,
} from './channelSync';
import {
  ensureConversation,
  listTable,
  publishMyGoogleCalendarSnapshot,
  saveMeeting,
  saveMessage,
  subscribeCollection,
  type CrmSessionAccess,
} from './db';
import { extractEmailAddress, fetchRecentGmailMessages, type GmailMessageSummary } from './gmail';
import { classifyMediaKind, computeMessageType, type PendingAttachment } from './media';
import {
  channelNames,
  generateId,
  type Channel,
  type CrmArea,
  type RecordData,
  type Table,
} from './model';

interface CrmDataState {
  brands: RecordData[];
  investors: RecordData[];
  contacts: RecordData[];
  conversations: RecordData[];
  messages: RecordData[];
  message_attachments: RecordData[];
  notes: RecordData[];
  tasks: RecordData[];
  meetings: RecordData[];
  brand_investors: RecordData[];
  stages: RecordData[];
  team_calendars: RecordData[];
  audit_logs: RecordData[];
  profiles: RecordData[];
  authorized_users: RecordData[];
}

const emptyData: CrmDataState = {
  brands: [],
  investors: [],
  contacts: [],
  conversations: [],
  messages: [],
  message_attachments: [],
  notes: [],
  tasks: [],
  meetings: [],
  brand_investors: [],
  stages: [],
  team_calendars: [],
  audit_logs: [],
  profiles: [],
  authorized_users: [],
};

export interface UserChannelProfile {
  email: string;
  whatsapp: string;
  instagram: string;
  defaultArea: CrmArea;
}

export type LiveFeedChannel = Channel | 'calendar';

export interface LiveFeedItem {
  id: string;
  source: 'crm_message' | 'live_gmail' | 'webhook' | 'crm_meeting' | 'live_calendar';
  channel: LiveFeedChannel;
  title: string;
  subtitle: string;
  preview: string;
  occurredAt: string;
  unread: boolean;
  area?: CrmArea;
  brandId?: string | null;
  investorId?: string | null;
  contactId?: string | null;
  crmMessage?: RecordData;
  gmailItem?: GmailMessageSummary;
  webhookItem?: IncomingWebhookMessage;
  crmMeeting?: RecordData;
  calendarEvent?: GoogleCalendarEventItem;
}

interface CrmContextValue {
  access: CrmSessionAccess;
  data: CrmDataState;
  loading: boolean;
  gmailToken: string | null;
  connectGmail: (forceConsent?: boolean) => Promise<string | null>;
  clearWorkspaceToken: () => void;
  calendarSyncError: string | null;
  gmailSyncError: string | null;
  syncMyCalendarSnapshot: (overrideToken?: string) => Promise<void>;
  syncAllNow: () => Promise<void>;
  syncingLive: boolean;
  lastSyncedAt: string | null;
  liveInboxEmails: GmailMessageSummary[];
  liveCalendarEvents: GoogleCalendarEventItem[];
  liveWebhookMessages: IncomingWebhookMessage[];
  dismissWebhookMessage: (id: string) => Promise<void>;
  serverChannelStatus: ServerChannelStatus | null;
  refreshServerChannelStatus: () => Promise<ServerChannelStatus | null>;
  connectMeta: () => Promise<boolean>;
  disconnectMeta: () => Promise<void>;
  metaSetupRequired: boolean;
  liveFeedItems: LiveFeedItem[];
  unreadCounts: {
    total: number;
    email: number;
    whatsapp: number;
    instagram: number;
    calendar: number;
  };
  markFeedItemRead: (id: string) => void;
  markAllFeedRead: (channel?: 'all' | LiveFeedChannel) => void;
  soundEnabled: boolean;
  setSoundEnabled: (v: boolean) => void;
  openBubbleItem: (itemId?: string) => void;
  bubbleOpen: boolean;
  setBubbleOpen: (v: boolean) => void;
  bubbleSelectedId: string | null;
  setBubbleSelectedId: (id: string | null) => void;
  refreshTables: (tables?: Table[]) => Promise<void>;
  path: string;
  queryArea: CrmArea | null;
  navigate: (to: string) => void;
  authorName: (uid: string | null | undefined) => string;
  myChannels: UserChannelProfile;
}

const CrmContext = createContext<CrmContextValue | null>(null);

const allTables: Table[] = [
  'brands',
  'investors',
  'contacts',
  'conversations',
  'messages',
  'message_attachments',
  'notes',
  'tasks',
  'meetings',
  'brand_investors',
  'stages',
  'team_calendars',
  'audit_logs',
  'profiles',
  'authorized_users',
];

function parseLocation() {
  const pathname = window.location.pathname;
  const cleanPath = pathname === '/' || pathname === '/auth' ? '/dashboard' : pathname;
  const params = new URLSearchParams(window.location.search);
  const rawArea = params.get('area');
  const queryArea: CrmArea | null =
    rawArea === 'ventas' || rawArea === 'formato' ? rawArea : null;
  return { cleanPath, queryArea };
}

function playNotificationChime() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const now = ctx.currentTime;
    [660, 880].forEach((freq, idx) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      gain.gain.setValueAtTime(0.001, now + idx * 0.11);
      gain.gain.exponentialRampToValueAtTime(0.08, now + idx * 0.11 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + idx * 0.11 + 0.22);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + idx * 0.11);
      osc.stop(now + idx * 0.11 + 0.24);
    });
    window.setTimeout(() => void ctx.close().catch(() => undefined), 600);
  } catch {
    // ignore autoplay restriction
  }
}

function showBrowserNotification(title: string, body: string) {
  if (typeof window === 'undefined' || !('Notification' in window)) return;
  if (Notification.permission !== 'granted') return;
  try {
    new Notification(title, { body });
  } catch {
    // ignore inside sandboxed iframe if restricted
  }
}

function loadSeenSet(uid: string): Set<string> {
  try {
    const raw = window.localStorage.getItem(`crm300_seen_${uid}`);
    if (!raw) return new Set();
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? new Set(parsed.filter((x) => typeof x === 'string')) : new Set();
  } catch {
    return new Set();
  }
}

function persistSeenSet(uid: string, set: Set<string>) {
  try {
    const trimmed = Array.from(set).slice(-600);
    window.localStorage.setItem(`crm300_seen_${uid}`, JSON.stringify(trimmed));
  } catch {
    // ignore storage quota errors
  }
}

export function CrmProvider({
  access,
  children,
}: {
  access: CrmSessionAccess;
  children: ReactNode;
}) {
  const [data, setData] = useState<CrmDataState>(emptyData);
  const [loading, setLoading] = useState(true);
  const [gmailToken, setGmailToken] = useState<string | null>(null);
  const [loc, setLoc] = useState(parseLocation);

  const [liveInboxEmails, setLiveInboxEmails] = useState<GmailMessageSummary[]>([]);
  const [liveCalendarEvents, setLiveCalendarEvents] = useState<GoogleCalendarEventItem[]>([]);
  const [liveWebhookMessages, setLiveWebhookMessages] = useState<IncomingWebhookMessage[]>([]);
  const [serverChannelStatus, setServerChannelStatus] = useState<ServerChannelStatus | null>(null);
  const [metaSetupRequired, setMetaSetupRequired] = useState(false);
  const [calendarSyncError, setCalendarSyncError] = useState<string | null>(null);
  const [gmailSyncError, setGmailSyncError] = useState<string | null>(null);
  const [syncingLive, setSyncingLive] = useState(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);

  const [seenIds, setSeenIds] = useState<Set<string>>(() => loadSeenSet(access.uid));
  const [soundEnabled, setSoundEnabled] = useState(true);
  const [bubbleOpen, setBubbleOpen] = useState(false);
  const [bubbleSelectedId, setBubbleSelectedId] = useState<string | null>(null);

  const dataRef = useRef(data);
  dataRef.current = data;
  const soundEnabledRef = useRef(soundEnabled);
  soundEnabledRef.current = soundEnabled;
  const inFlightExternalIdsRef = useRef<Set<string>>(new Set());
  const inFlightCalendarIdsRef = useRef<Set<string>>(new Set());
  const baselineReadyRef = useRef(false);
  const knownMessageIdsRef = useRef<Set<string>>(new Set());
  const knownGmailIdsRef = useRef<Set<string>>(new Set());
  const knownWebhookIdsRef = useRef<Set<string>>(new Set());
  const alertedMeetingIdsRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    setSeenIds(loadSeenSet(access.uid));
  }, [access.uid]);

  useEffect(() => {
    return subscribeGmailToken(setGmailToken);
  }, []);

  useEffect(() => {
    const onPop = () => setLoc(parseLocation());
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, []);

  const navigate = useCallback((to: string) => {
    const current = `${window.location.pathname}${window.location.search}`;
    if (current !== to) {
      window.history.pushState({}, '', to);
    }
    setLoc(parseLocation());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }, []);

  const openBubbleItem = useCallback((itemId?: string) => {
    setBubbleOpen(true);
    if (itemId) {
      setBubbleSelectedId(itemId);
      setSeenIds((prev) => {
        if (prev.has(itemId)) return prev;
        const next = new Set(prev);
        next.add(itemId);
        persistSeenSet(access.uid, next);
        return next;
      });
    }
  }, [access.uid]);

  const markFeedItemRead = useCallback(
    (id: string) => {
      setSeenIds((prev) => {
        if (prev.has(id)) return prev;
        const next = new Set(prev);
        next.add(id);
        persistSeenSet(access.uid, next);
        return next;
      });
    },
    [access.uid],
  );

  const notifyIncomingAlert = useCallback(
    (title: string, description: string, feedItemId: string) => {
      if (soundEnabledRef.current) {
        playNotificationChime();
      }
      showBrowserNotification(title, description);
      toast.info(title, {
        description,
        action: {
          label: 'Abrir',
          onClick: () => openBubbleItem(feedItemId),
        },
      });
    },
    [openBubbleItem],
  );

  const refreshTables = useCallback(
    async (targetTables?: Table[]) => {
      const list = targetTables ?? allTables;
      const entries = await Promise.all(
        list.map(async (t) => [t, await listTable(t, access)] as const),
      );
      setData((prev) => {
        const next = { ...prev };
        for (const [k, rows] of entries) {
          next[k] = rows;
        }
        return next;
      });
    },
    [access],
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    refreshTables(allTables)
      .catch((err) => {
        console.error(err);
        toast.error('No se pudieron cargar los datos del CRM.');
      })
      .finally(() => {
        if (active) {
          setLoading(false);
          baselineReadyRef.current = true;
        }
      });
    return () => {
      active = false;
    };
  }, [refreshTables]);

  // Real-time Firestore listeners for core multi-user entities & messages
  useEffect(() => {
    const unsubs = [
      subscribeCollection('brands', access, (rows) => {
        setData((prev) => ({ ...prev, brands: rows }));
      }),
      subscribeCollection('investors', access, (rows) => {
        setData((prev) => ({ ...prev, investors: rows }));
      }),
      subscribeCollection('contacts', access, (rows) => {
        setData((prev) => ({ ...prev, contacts: rows }));
      }),
      subscribeCollection('tasks', access, (rows) => {
        setData((prev) => ({ ...prev, tasks: rows }));
      }),
      subscribeCollection('meetings', access, (rows) => {
        setData((prev) => ({ ...prev, meetings: rows }));
      }),
      subscribeCollection('team_calendars', access, (rows) => {
        setData((prev) => ({ ...prev, team_calendars: rows }));
      }),
      subscribeCollection('messages', access, (rows) => {
        if (baselineReadyRef.current) {
          for (const msg of rows) {
            if (!knownMessageIdsRef.current.has(msg.id)) {
              knownMessageIdsRef.current.add(msg.id);
              if (msg.direction === 'received') {
                const ch = (msg.channel === 'whatsapp' || msg.channel === 'instagram'
                  ? msg.channel
                  : 'email') as Channel;
                const brand = msg.brand_id
                  ? dataRef.current.brands.find((b) => b.id === msg.brand_id)
                  : null;
                const inv = msg.investor_id
                  ? dataRef.current.investors.find((i) => i.id === msg.investor_id)
                  : null;
                const who = brand?.name || inv?.name || msg.sender_account || 'Contacto';
                notifyIncomingAlert(
                  `Nuevo ${channelNames[ch]} de ${who}`,
                  (msg.content ?? msg.subject ?? 'Mensaje recibido').slice(0, 90),
                  `msg:${msg.id}`,
                );
              }
            }
          }
        } else {
          rows.forEach((m) => knownMessageIdsRef.current.add(m.id));
        }
        setData((prev) => ({ ...prev, messages: rows }));
      }),
      subscribeCollection('message_attachments', access, (rows) => {
        setData((prev) => ({ ...prev, message_attachments: rows }));
      }),
    ];
    return () => {
      unsubs.forEach((u) => u());
    };
  }, [access, notifyIncomingAlert]);

  const myChannels = useMemo<UserChannelProfile>(() => {
    const profile = data.profiles.find((p) => p.uid === access.uid || p.id === access.uid);
    return {
      email: access.email,
      whatsapp: String(profile?.whatsapp_number ?? ''),
      instagram: String(profile?.instagram_handle ?? ''),
      defaultArea: profile?.default_area === 'ventas' ? 'ventas' : 'formato',
    };
  }, [access.uid, access.email, data.profiles]);

  const processIncomingWebhook = useCallback(
    async (item: IncomingWebhookMessage) => {
      const current = dataRef.current;
      const alreadySaved = current.messages.some((m) => m.external_id === item.externalId);
      if (alreadySaved || inFlightExternalIdsRef.current.has(item.externalId)) {
        await ackWebhookMessages([item.id]);
        return;
      }

      const match =
        item.channel === 'whatsapp'
          ? matchEntityByPhone(
              item.senderAccount,
              current.brands,
              current.investors,
              current.contacts,
            )
          : matchEntityByInstagram(item.senderAccount, current.brands, current.investors);

      if (match) {
        inFlightExternalIdsRef.current.add(item.externalId);
        try {
          const convId = await ensureConversation(access, match.kind, match.id, item.channel);
          const pendingAtts: PendingAttachment[] = item.attachments.map((att) => ({
            id: generateId(),
            fileName: att.fileName,
            mimeType: att.mimeType,
            fileSize: 0,
            mediaKind: att.mediaKind,
            dataUrl: null,
            externalUrl: att.externalUrl,
          }));
          await saveMessage(access, null, {
            conversation_id: convId,
            brand_id: match.kind === 'brands' ? match.id : null,
            investor_id: match.kind === 'investors' ? match.id : null,
            channel: item.channel,
            contact_id: match.contactId,
            direction: item.direction === 'sent' ? 'sent' : 'received',
            subject: '',
            content: item.content,
            external_id: item.externalId,
            occurred_at: item.occurredAt,
            attachment_name: pendingAtts.map((a) => a.fileName).join(', ') || null,
            attachments: pendingAtts,
            message_type: computeMessageType(pendingAtts),
            area: match.kind === 'investors' ? 'ventas' : 'formato',
            sender_account:
              item.direction === 'sent'
                ? myChannels.instagram || access.email
                : item.senderAccount,
          });
          await ackWebhookMessages([item.id]);
          setLiveWebhookMessages((prev) => prev.filter((w) => w.id !== item.id));
        } finally {
          inFlightExternalIdsRef.current.delete(item.externalId);
        }
        return;
      }

      if (item.direction === 'sent') {
        return;
      }

      setLiveWebhookMessages((prev) => {
        if (prev.some((w) => w.externalId === item.externalId)) return prev;
        return [item, ...prev].slice(0, 60);
      });

      if (!knownWebhookIdsRef.current.has(item.externalId)) {
        knownWebhookIdsRef.current.add(item.externalId);
        notifyIncomingAlert(
          `Nuevo ${channelNames[item.channel]} de ${item.senderName}`,
          item.content.slice(0, 90),
          `wh:${item.id}`,
        );
      }
    },
    [access, myChannels.instagram, notifyIncomingAlert],
  );

  const dismissWebhookMessage = useCallback(async (id: string) => {
    setLiveWebhookMessages((prev) => prev.filter((w) => w.id !== id));
    await ackWebhookMessages([id]);
  }, []);

  // Connect to server-side Meta WhatsApp/Instagram webhook SSE stream & status
  useEffect(() => {
    let active = true;
    fetchServerChannelStatus().then((st) => {
      if (active && st) setServerChannelStatus(st);
    });
    fetchPendingWebhookMessages().then((items) => {
      if (!active) return;
      items.forEach((item) => {
        void processIncomingWebhook(item);
      });
    });

    const unsubSse = subscribeIncomingWebhookStream((item) => {
      if (active) void processIncomingWebhook(item);
    });

    return () => {
      active = false;
      unsubSse();
    };
  }, [processIncomingWebhook]);

  const syncGmailLive = useCallback(
    async (token: string) => {
      try {
        const fetched = await fetchRecentGmailMessages(token, access.email, {
          label: 'ALL',
          maxResults: 20,
        });

        const current = dataRef.current;
        const unmatched: GmailMessageSummary[] = [];

        for (const msg of fetched) {
          const existingInCrm = current.messages.some((m) => m.external_id === msg.externalId);
          if (existingInCrm || inFlightExternalIdsRef.current.has(msg.externalId)) {
            continue;
          }

          let match = null;
          if (msg.direction === 'sent') {
            for (const part of msg.to.split(',')) {
              const addr = extractEmailAddress(part);
              if (!addr) continue;
              match = matchEntityByEmail(addr, current.brands, current.investors, current.contacts);
              if (match) break;
            }
          } else {
            match = matchEntityByEmail(
              msg.fromEmail,
              current.brands,
              current.investors,
              current.contacts,
            );
          }

          if (match) {
            inFlightExternalIdsRef.current.add(msg.externalId);
            try {
              const convId = await ensureConversation(access, match.kind, match.id, 'email');
              const gmailAtts: PendingAttachment[] = msg.attachments.map((att) => ({
                id: generateId(),
                fileName: att.fileName,
                mimeType: att.mimeType,
                fileSize: att.size,
                mediaKind: classifyMediaKind(att.mimeType, att.fileName),
                dataUrl: null,
                gmailMessageId: msg.externalId,
                gmailAttachmentId: att.attachmentId,
              }));
              await saveMessage(access, null, {
                conversation_id: convId,
                brand_id: match.kind === 'brands' ? match.id : null,
                investor_id: match.kind === 'investors' ? match.id : null,
                channel: 'email',
                contact_id: match.contactId,
                direction: msg.direction,
                subject: msg.subject,
                content: msg.content,
                external_id: msg.externalId,
                occurred_at: msg.occurredAt,
                attachment_name: gmailAtts.map((a) => a.fileName).join(', ') || null,
                attachments: gmailAtts,
                message_type: computeMessageType(gmailAtts),
                area: match.kind === 'investors' ? 'ventas' : myChannels.defaultArea,
                sender_account:
                  msg.direction === 'sent' ? access.email : msg.from.slice(0, 200),
              });
            } finally {
              inFlightExternalIdsRef.current.delete(msg.externalId);
            }
          } else if (msg.direction === 'received') {
            unmatched.push(msg);
            if (baselineReadyRef.current && knownGmailIdsRef.current.size > 0 && !knownGmailIdsRef.current.has(msg.externalId)) {
              notifyIncomingAlert(
                `Nuevo correo en Gmail: ${msg.subject}`,
                `${msg.from}: ${msg.content.slice(0, 80)}`,
                `gmail:${msg.externalId}`,
              );
            }
            knownGmailIdsRef.current.add(msg.externalId);
          }
        }

        setLiveInboxEmails(unmatched);
        setGmailSyncError(null);
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
          clearGmailToken();
        } else if (err instanceof Error && err.message === 'GMAIL_MISSING_SCOPES') {
          setGmailSyncError(
            'Tu sesión de Google no tiene permisos de Gmail habilitados. Tocá "Autorizar permisos" y tildá las casillas de acceso.',
          );
        }
      }
    },
    [access, myChannels.defaultArea, notifyIncomingAlert],
  );

  const syncMyCalendarSnapshot = useCallback(
    async (overrideToken?: string) => {
      const token = overrideToken ?? gmailToken;
      if (!token) return;
      try {
        const now = new Date();
        const windowStart = new Date(now.getTime() - 2 * 24 * 60 * 60 * 1000).toISOString();
        const windowEnd = new Date(now.getTime() + 45 * 24 * 60 * 60 * 1000).toISOString();
        const events = await fetchGoogleCalendarEvents(token, {
          timeMin: windowStart,
          timeMax: windowEnd,
          maxResults: 200,
        });
        setLiveCalendarEvents(events);
        await publishMyGoogleCalendarSnapshot(access, events, windowStart, windowEnd);

        // Keep CRM meetings in sync with Google Calendar (update existing + auto-import new upcoming events)
        const current = dataRef.current;
        const myLower = access.email.toLowerCase();
        const linkedMeetings = current.meetings.filter(
          (m) =>
            Boolean(m.google_event_id) &&
            (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower),
        );
        for (const m of linkedMeetings) {
          const ev = events.find((e) => e.googleEventId === m.google_event_id);
          if (!ev) continue;
          const nextStatus = m.status === 'Realizada' ? 'Realizada' : ev.status;
          if (
            m.starts_at !== ev.startsAt ||
            (m.ends_at ?? null) !== ev.endsAt ||
            m.status !== nextStatus
          ) {
            await saveMeeting(access, m.id, {
              ...m,
              title: ev.title || m.title,
              description: ev.description || m.description || '',
              location: ev.location || m.location || '',
              starts_at: ev.startsAt,
              ends_at: ev.endsAt,
              status: nextStatus,
            }).catch(() => undefined);
          }
        }

        // Auto-import upcoming/recent Google Calendar events not yet recorded in CRM meetings
        const autoImportSinceMs = now.getTime() - 24 * 60 * 60 * 1000;
        for (const ev of events) {
          if (ev.status === 'Cancelada') continue;
          const startMs = new Date(ev.startsAt).getTime();
          if (Number.isNaN(startMs) || startMs < autoImportSinceMs) continue;

          const exists = current.meetings.some(
            (m) =>
              (ev.crmMeetingId && m.id === ev.crmMeetingId) ||
              (m.google_event_id === ev.googleEventId &&
                (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower)),
          );
          if (exists || inFlightCalendarIdsRef.current.has(ev.googleEventId)) continue;

          inFlightCalendarIdsRef.current.add(ev.googleEventId);
          try {
            let match = null;
            const candidateEmails = [
              ...(ev.attendeeEmails ?? []),
              ev.organizerEmail ?? '',
              ev.creatorEmail ?? '',
            ].filter((e) => e && e !== myLower);

            for (const email of candidateEmails) {
              match = matchEntityByEmail(email, current.brands, current.investors, current.contacts);
              if (match) break;
            }

            const area: CrmArea =
              ev.crmArea ?? (match?.kind === 'investors' ? 'ventas' : myChannels.defaultArea);

            await saveMeeting(access, null, {
              brand_id: match?.kind === 'brands' ? match.id : null,
              investor_id: match?.kind === 'investors' ? match.id : null,
              title: ev.title,
              description: ev.description,
              location: ev.location,
              starts_at: ev.startsAt,
              ends_at: ev.endsAt,
              status: ev.status,
              area,
              assignee_id: access.uid,
              google_event_id: ev.googleEventId,
              google_calendar_email: myLower,
            }).catch(() => undefined);
          } finally {
            inFlightCalendarIdsRef.current.delete(ev.googleEventId);
          }
        }

        setCalendarSyncError(null);
        setLastSyncedAt(new Date().toISOString());
      } catch (err) {
        if (err instanceof Error && err.message === 'CALENDAR_AUTH_EXPIRED') {
          clearGmailToken();
          setCalendarSyncError(null);
        } else if (err instanceof Error && err.message === 'CALENDAR_MISSING_SCOPES') {
          setCalendarSyncError(
            'Tu cuenta Google se conectó sin los permisos de Google Calendar. Tocá "Autorizar permisos de Calendar" y tildá todas las casillas de acceso.',
          );
        } else if (err instanceof Error && err.message === 'CALENDAR_API_DISABLED') {
          setCalendarSyncError(
            'La API de Google Calendar no está habilitada en el proyecto de Google Cloud.',
          );
        } else {
          setCalendarSyncError(
            err instanceof Error
              ? err.message
              : 'No se pudo sincronizar Google Calendar.',
          );
        }
      }
    },
    [access, gmailToken, myChannels.defaultArea],
  );

  const refreshServerChannelStatus = useCallback(async () => {
    const st = await fetchServerChannelStatus();
    if (st) {
      setServerChannelStatus(st);
      if (st.metaOAuthReady) setMetaSetupRequired(false);
    }
    return st;
  }, []);

  const syncAllNow = useCallback(async () => {
    setSyncingLive(true);
    try {
      const pending = await fetchPendingWebhookMessages();
      for (const item of pending) {
        await processIncomingWebhook(item);
      }
      const st = await refreshServerChannelStatus();
      if (st?.instagramApiReady) {
        const igItems = await syncInstagramMessages();
        for (const item of igItems) {
          await processIncomingWebhook(item);
        }
      }
      if (gmailToken) {
        await Promise.all([syncGmailLive(gmailToken), syncMyCalendarSnapshot(gmailToken)]);
      }
      setLastSyncedAt(new Date().toISOString());
    } finally {
      setSyncingLive(false);
    }
  }, [
    gmailToken,
    processIncomingWebhook,
    refreshServerChannelStatus,
    syncGmailLive,
    syncMyCalendarSnapshot,
  ]);

  // Automatic background sync for Gmail + Calendar (waits for initial Firestore data load!)
  useEffect(() => {
    if (!gmailToken || loading) return;
    let cancelled = false;
    let lastRun = 0;

    const runSync = async (force = false) => {
      if (cancelled) return;
      const now = Date.now();
      if (!force && now - lastRun < 10_000) return;
      lastRun = now;
      await Promise.all([syncGmailLive(gmailToken), syncMyCalendarSnapshot(gmailToken)]);
    };

    void runSync(true);
    const intervalId = window.setInterval(() => {
      void runSync();
    }, 25_000);

    const onFocus = () => {
      void runSync();
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') {
        void runSync();
      }
    };
    window.addEventListener('focus', onFocus);
    document.addEventListener('visibilitychange', onVisible);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocus);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [gmailToken, loading, syncGmailLive, syncMyCalendarSnapshot]);

  // Also periodically check pending webhook buffer + Instagram conversations when connected
  useEffect(() => {
    if (loading) return;
    const runMetaPoll = () => {
      fetchPendingWebhookMessages()
        .then((items) => {
          items.forEach((item) => {
            void processIncomingWebhook(item);
          });
        })
        .catch(() => undefined);

      if (serverChannelStatus?.instagramApiReady) {
        syncInstagramMessages()
          .then((items) => {
            items.forEach((item) => {
              void processIncomingWebhook(item);
            });
          })
          .catch(() => undefined);
      }
    };

    runMetaPoll();
    const id = window.setInterval(runMetaPoll, 20_000);
    return () => window.clearInterval(id);
  }, [loading, processIncomingWebhook, serverChannelStatus?.instagramApiReady]);

  // Periodic check for upcoming meetings within the next 20 minutes -> toast & browser notification
  useEffect(() => {
    const checkUpcomingMeetings = () => {
      const nowMs = Date.now();
      const soonHorizonMs = nowMs + 25 * 60 * 1000;

      for (const m of dataRef.current.meetings) {
        if (m.status !== 'Pendiente' || !m.starts_at) continue;
        const startMs = new Date(m.starts_at).getTime();
        if (Number.isNaN(startMs)) continue;
        if (startMs >= nowMs - 5 * 60 * 1000 && startMs <= soonHorizonMs) {
          const alertKey = `cal_crm_${m.id}`;
          if (!alertedMeetingIdsRef.current.has(alertKey)) {
            alertedMeetingIdsRef.current.add(alertKey);
            const mins = Math.max(0, Math.round((startMs - nowMs) / 60_000));
            notifyIncomingAlert(
              mins === 0 ? `Reunión comenzando ahora: ${m.title}` : `Reunión en ${mins} min: ${m.title}`,
              m.location || 'Revisá el detalle desde el CRM',
              `cal_crm:${m.id}`,
            );
          }
        }
      }
    };

    checkUpcomingMeetings();
    const timer = window.setInterval(checkUpcomingMeetings, 60_000);
    return () => window.clearInterval(timer);
  }, [notifyIncomingAlert]);

  const connectGmail = useCallback(async (forceConsent = false) => {
    try {
      const token = await reconnectGoogleWorkspace(forceConsent);
      setCalendarSyncError(null);
      setGmailSyncError(null);
      toast.success('Google (Gmail y Calendar) conectado correctamente.');
      return token;
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo conectar la cuenta de Google.',
      );
      return null;
    }
  }, []);

  const connectMeta = useCallback(async () => {
    try {
      await connectMetaOAuthPopup();
      setMetaSetupRequired(false);
      await refreshServerChannelStatus();
      const igItems = await syncInstagramMessages();
      for (const item of igItems) {
        await processIncomingWebhook(item);
      }
      toast.success('Meta (Instagram y WhatsApp Business) conectado correctamente.');
      return true;
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg === 'META_APP_NOT_CONFIGURED') {
        setMetaSetupRequired(true);
        toast.info(
          'Primero cargá META_APP_ID y META_APP_SECRET en Configuración > Secrets de AI Studio.',
        );
        return false;
      }
      toast.error(msg || 'No se pudo conectar con Meta.');
      return false;
    }
  }, [processIncomingWebhook, refreshServerChannelStatus]);

  const disconnectMeta = useCallback(async () => {
    await disconnectMetaOAuth();
    await refreshServerChannelStatus();
    toast.success('Sesión de Meta desconectada.');
  }, [refreshServerChannelStatus]);

  const clearWorkspaceToken = useCallback(() => {
    clearGmailToken();
    setCalendarSyncError(null);
    setGmailSyncError(null);
  }, []);

  const authorName = useCallback(
    (uid: string | null | undefined) => {
      if (!uid) return 'Sistema';
      const found = data.profiles.find((p) => p.uid === uid || p.id === uid);
      if (found?.display_name) return String(found.display_name);
      if (uid === access.uid) return access.displayName;
      return found?.email || 'Equipo 300';
    },
    [access.uid, access.displayName, data.profiles],
  );

  // Unified real-time feed across Email, WhatsApp, Instagram, and Calendar
  const liveFeedItems = useMemo<LiveFeedItem[]>(() => {
    const items: LiveFeedItem[] = [];
    const nowMs = Date.now();
    const sevenDaysAgoIso = new Date(nowMs - 7 * 24 * 60 * 60 * 1000).toISOString();

    // 1. CRM received messages (Email, WhatsApp, Instagram)
    for (const m of data.messages) {
      if (m.direction !== 'received') continue;
      const ch = (
        m.channel === 'whatsapp' || m.channel === 'instagram' ? m.channel : 'email'
      ) as Channel;
      const brand = m.brand_id ? data.brands.find((b) => b.id === m.brand_id) : null;
      const inv = m.investor_id ? data.investors.find((i) => i.id === m.investor_id) : null;
      const itemId = `msg:${m.id}`;
      const isRecent = (m.occurred_at ?? '') >= sevenDaysAgoIso;
      items.push({
        id: itemId,
        source: 'crm_message',
        channel: ch,
        title: brand?.name || inv?.name || m.sender_account || channelNames[ch],
        subtitle: [
          channelNames[ch],
          m.area === 'ventas' ? 'Ventas' : 'Formato',
          m.sender_account,
        ]
          .filter(Boolean)
          .join(' · '),
        preview: m.subject ? `${m.subject} — ${m.content ?? ''}` : m.content ?? '',
        occurredAt: m.occurred_at || m.created_at || new Date().toISOString(),
        unread: isRecent && !seenIds.has(itemId),
        area: m.area === 'ventas' ? 'ventas' : 'formato',
        brandId: m.brand_id ?? null,
        investorId: m.investor_id ?? null,
        contactId: m.contact_id ?? null,
        crmMessage: m,
      });
    }

    // 2. Unmatched live Gmail inbox messages
    for (const g of liveInboxEmails) {
      if (data.messages.some((m) => m.external_id === g.externalId)) continue;
      const itemId = `gmail:${g.externalId}`;
      items.push({
        id: itemId,
        source: 'live_gmail',
        channel: 'email',
        title: g.from || g.fromEmail,
        subtitle: `Gmail en vivo · ${g.subject}`,
        preview: g.content,
        occurredAt: g.occurredAt,
        unread: !seenIds.has(itemId),
        gmailItem: g,
      });
    }

    // 3. Unmatched live WhatsApp / Instagram webhook messages
    for (const w of liveWebhookMessages) {
      if (data.messages.some((m) => m.external_id === w.externalId)) continue;
      const itemId = `wh:${w.id}`;
      items.push({
        id: itemId,
        source: 'webhook',
        channel: w.channel,
        title: w.senderName || w.senderAccount,
        subtitle: `${channelNames[w.channel]} en vivo · ${w.senderAccount}`,
        preview: w.content,
        occurredAt: w.occurredAt,
        unread: !seenIds.has(itemId),
        webhookItem: w,
      });
    }

    // 4. Calendar meetings (upcoming within 48h or recently scheduled)
    const horizonMs = nowMs + 48 * 60 * 60 * 1000;
    const recentPastMs = nowMs - 2 * 60 * 60 * 1000;
    const linkedGoogleIds = new Set(
      data.meetings.map((m) => m.google_event_id).filter(Boolean) as string[],
    );

    for (const m of data.meetings) {
      if (m.status !== 'Pendiente' || !m.starts_at) continue;
      const startMs = new Date(m.starts_at).getTime();
      if (Number.isNaN(startMs) || startMs < recentPastMs || startMs > horizonMs) continue;
      const brand = m.brand_id ? data.brands.find((b) => b.id === m.brand_id) : null;
      const inv = m.investor_id ? data.investors.find((i) => i.id === m.investor_id) : null;
      const itemId = `cal_crm:${m.id}`;
      items.push({
        id: itemId,
        source: 'crm_meeting',
        channel: 'calendar',
        title: m.title || 'Reunión programada',
        subtitle: [
          'Reunión Calendar',
          m.area === 'ventas' ? 'Ventas' : 'Formato',
          brand?.name || inv?.name,
        ]
          .filter(Boolean)
          .join(' · '),
        preview: m.location || m.description || 'Reunión próxima en tu agenda',
        occurredAt: m.starts_at,
        unread: !seenIds.has(itemId),
        area: m.area === 'ventas' ? 'ventas' : 'formato',
        brandId: m.brand_id ?? null,
        investorId: m.investor_id ?? null,
        crmMeeting: m,
      });
    }

    for (const ev of liveCalendarEvents) {
      if (ev.status === 'Cancelada' || linkedGoogleIds.has(ev.googleEventId)) continue;
      const startMs = new Date(ev.startsAt).getTime();
      if (Number.isNaN(startMs) || startMs < recentPastMs || startMs > horizonMs) continue;
      const itemId = `cal_live:${ev.googleEventId}`;
      items.push({
        id: itemId,
        source: 'live_calendar',
        channel: 'calendar',
        title: ev.title,
        subtitle: 'Google Calendar en vivo',
        preview: ev.location || ev.description || 'Evento en tu Google Calendar',
        occurredAt: ev.startsAt,
        unread: !seenIds.has(itemId),
        calendarEvent: ev,
      });
    }

    return items.sort((a, b) => {
      if (a.unread !== b.unread) return a.unread ? -1 : 1;
      return String(b.occurredAt).localeCompare(String(a.occurredAt));
    });
  }, [data.messages, data.brands, data.investors, data.meetings, liveInboxEmails, liveWebhookMessages, liveCalendarEvents, seenIds]);

  const unreadCounts = useMemo(() => {
    const counts = { total: 0, email: 0, whatsapp: 0, instagram: 0, calendar: 0 };
    for (const item of liveFeedItems) {
      if (!item.unread) continue;
      counts.total++;
      counts[item.channel]++;
    }
    return counts;
  }, [liveFeedItems]);

  const markAllFeedRead = useCallback(
    (channel: 'all' | LiveFeedChannel = 'all') => {
      setSeenIds((prev) => {
        const next = new Set(prev);
        for (const item of liveFeedItems) {
          if (channel === 'all' || item.channel === channel) {
            next.add(item.id);
          }
        }
        persistSeenSet(access.uid, next);
        return next;
      });
    },
    [access.uid, liveFeedItems],
  );

  return (
    <CrmContext.Provider
      value={{
        access,
        data,
        loading,
        gmailToken,
        connectGmail,
        clearWorkspaceToken,
        calendarSyncError,
        gmailSyncError,
        syncMyCalendarSnapshot,
        syncAllNow,
        syncingLive,
        lastSyncedAt,
        liveInboxEmails,
        liveCalendarEvents,
        liveWebhookMessages,
        dismissWebhookMessage,
        serverChannelStatus,
        refreshServerChannelStatus,
        connectMeta,
        disconnectMeta,
        metaSetupRequired,
        liveFeedItems,
        unreadCounts,
        markFeedItemRead,
        markAllFeedRead,
        soundEnabled,
        setSoundEnabled,
        openBubbleItem,
        bubbleOpen,
        setBubbleOpen,
        bubbleSelectedId,
        setBubbleSelectedId,
        refreshTables,
        path: loc.cleanPath,
        queryArea: loc.queryArea,
        navigate,
        authorName,
        myChannels,
      }}
    >
      {children}
    </CrmContext.Provider>
  );
}

export function useCrm() {
  const ctx = useContext(CrmContext);
  if (!ctx) throw new Error('useCrm must be used inside CrmProvider');
  return ctx;
}
