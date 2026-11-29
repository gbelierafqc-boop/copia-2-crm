import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  ArrowLeft,
  Bell,
  BellRing,
  BookmarkPlus,
  CalendarDays,
  Check,
  CheckCheck,
  ExternalLink,
  Instagram,
  LoaderCircle,
  Mail,
  MessageCircle,
  MessageSquareText,
  RefreshCw,
  Send,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { sendChannelApiReply, normalizeDigits } from '../../lib/crm/channelSync';
import {
  useCrm,
  type LiveFeedChannel,
  type LiveFeedItem,
} from '../../lib/crm/CrmContext';
import { ensureConversation, saveMeeting, saveMessage } from '../../lib/crm/db';
import { extractEmailAddress, sendGmailEmail } from '../../lib/crm/gmail';
import {
  classifyMediaKind,
  computeMessageType,
  type PendingAttachment,
} from '../../lib/crm/media';
import {
  areaNames,
  channelNames,
  dateLabel,
  generateId,
  safeExternalUrl,
  type Channel,
  type CrmArea,
} from '../../lib/crm/model';
import { Button, ConfirmDialog } from './Common';
import { MediaAttachmentPicker } from './MediaAttachmentPicker';
import {
  mapStoredAttachments,
  MessageItemCard,
  type DisplayAttachment,
} from './MessageItemCard';

function channelIcon(ch: LiveFeedChannel, size = 15) {
  if (ch === 'whatsapp') return <MessageCircle size={size} className="text-success shrink-0" />;
  if (ch === 'instagram') return <Instagram size={size} className="text-primary shrink-0" />;
  if (ch === 'calendar') return <CalendarDays size={size} className="text-warning shrink-0" />;
  return <Mail size={size} className="text-primary shrink-0" />;
}

export function FloatingInboxBubble() {
  const {
    access,
    data,
    gmailToken,
    connectGmail,
    clearWorkspaceToken,
    syncAllNow,
    syncingLive,
    lastSyncedAt,
    dismissWebhookMessage,
    serverChannelStatus,
    liveFeedItems,
    unreadCounts,
    markFeedItemRead,
    markAllFeedRead,
    soundEnabled,
    setSoundEnabled,
    bubbleOpen,
    setBubbleOpen,
    bubbleSelectedId,
    setBubbleSelectedId,
    openBubbleItem,
    refreshTables,
    navigate,
    authorName,
    myChannels,
  } = useCrm();

  const [tab, setTab] = useState<'all' | LiveFeedChannel>('all');
  const [notifPerm, setNotifPerm] = useState<NotificationPermission>(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'denied',
  );

  // Reply & association state inside opened message
  const [linkTarget, setLinkTarget] = useState('');
  const [linkArea, setLinkArea] = useState<CrmArea>(myChannels.defaultArea);
  const [replyTo, setReplyTo] = useState('');
  const [replySubject, setReplySubject] = useState('');
  const [replyBody, setReplyBody] = useState('');
  const [replyArea, setReplyArea] = useState<CrmArea>(myChannels.defaultArea);
  const [replyAttachments, setReplyAttachments] = useState<PendingAttachment[]>([]);
  const [busy, setBusy] = useState(false);

  const [pendingGmailConfirm, setPendingGmailConfirm] = useState<{
    to: string;
    subject: string;
    body: string;
    area: CrmArea;
    threadId?: string;
    inReplyTo?: string;
    brandId: string | null;
    investorId: string | null;
    contactId: string | null;
    attachments: PendingAttachment[];
  } | null>(null);

  const filteredItems = useMemo(() => {
    if (tab === 'all') return liveFeedItems;
    return liveFeedItems.filter((item) => item.channel === tab);
  }, [liveFeedItems, tab]);

  const selectedItem: LiveFeedItem | null = useMemo(() => {
    if (!bubbleSelectedId) return null;
    return liveFeedItems.find((i) => i.id === bubbleSelectedId) ?? null;
  }, [liveFeedItems, bubbleSelectedId]);

  const latestUnread = useMemo(
    () => liveFeedItems.find((i) => i.unread) ?? null,
    [liveFeedItems],
  );

  // Sync reply form defaults when selecting a message
  useEffect(() => {
    if (!selectedItem) return;
    markFeedItemRead(selectedItem.id);
    setReplyBody('');
    setReplyAttachments([]);
    setLinkArea(selectedItem.area ?? myChannels.defaultArea);
    setReplyArea(selectedItem.area ?? myChannels.defaultArea);

    if (selectedItem.brandId) {
      setLinkTarget(`b:${selectedItem.brandId}`);
    } else if (selectedItem.investorId) {
      setLinkTarget(`i:${selectedItem.investorId}`);
    } else {
      const firstB = data.brands[0]?.id ? `b:${data.brands[0].id}` : '';
      const firstI = data.investors[0]?.id ? `i:${data.investors[0].id}` : '';
      setLinkTarget(firstB || firstI);
    }

    if (selectedItem.channel === 'email') {
      if (selectedItem.gmailItem) {
        setReplyTo(selectedItem.gmailItem.fromEmail);
        const subj = selectedItem.gmailItem.subject || '';
        setReplySubject(/^re:/i.test(subj) ? subj : `Re: ${subj}`);
      } else if (selectedItem.crmMessage) {
        const msg = selectedItem.crmMessage;
        const brand = msg.brand_id ? data.brands.find((b) => b.id === msg.brand_id) : null;
        const inv = msg.investor_id ? data.investors.find((i) => i.id === msg.investor_id) : null;
        const contact = msg.contact_id ? data.contacts.find((c) => c.id === msg.contact_id) : null;
        const fromSender = extractEmailAddress(msg.sender_account ?? '');
        const fallback =
          fromSender ||
          contact?.email ||
          String(brand?.details?.email ?? inv?.details?.email ?? '');
        setReplyTo(fallback);
        const subj = msg.subject || 'Seguimiento 300 ARGENTINA';
        setReplySubject(/^re:/i.test(subj) ? subj : `Re: ${subj}`);
      }
    } else if (selectedItem.channel === 'whatsapp') {
      if (selectedItem.webhookItem) {
        setReplyTo(selectedItem.webhookItem.senderAccount);
      } else if (selectedItem.crmMessage) {
        const msg = selectedItem.crmMessage;
        const brand = msg.brand_id ? data.brands.find((b) => b.id === msg.brand_id) : null;
        const inv = msg.investor_id ? data.investors.find((i) => i.id === msg.investor_id) : null;
        const contact = msg.contact_id ? data.contacts.find((c) => c.id === msg.contact_id) : null;
        setReplyTo(
          msg.sender_account ||
            contact?.phone ||
            String(brand?.details?.whatsapp ?? brand?.details?.phone ?? inv?.details?.whatsapp ?? inv?.details?.phone ?? ''),
        );
      }
    } else if (selectedItem.channel === 'instagram') {
      if (selectedItem.webhookItem) {
        setReplyTo(selectedItem.webhookItem.senderAccount);
      } else if (selectedItem.crmMessage) {
        const msg = selectedItem.crmMessage;
        const brand = msg.brand_id ? data.brands.find((b) => b.id === msg.brand_id) : null;
        const inv = msg.investor_id ? data.investors.find((i) => i.id === msg.investor_id) : null;
        setReplyTo(
          msg.sender_account ||
            String(brand?.details?.instagram ?? inv?.details?.instagram ?? ''),
        );
      }
    }
  }, [
    selectedItem?.id,
    markFeedItemRead,
    myChannels.defaultArea,
    data.brands,
    data.investors,
    data.contacts,
  ]);

  async function enableBrowserNotifications() {
    if (typeof window === 'undefined' || !('Notification' in window)) return;
    try {
      const res = await Notification.requestPermission();
      setNotifPerm(res);
      if (res === 'granted') {
        toast.success('Notificaciones de escritorio activadas para todos los canales.');
      }
    } catch {
      toast.error('El navegador bloqueó el permiso de notificaciones.');
    }
  }

  async function handleSaveUnlinkedItem() {
    if (!selectedItem) return;
    if (!linkTarget) {
      toast.error('Seleccioná una marca o inversor para guardar.');
      return;
    }
    const [prefix, entityId] = linkTarget.split(':');
    const kind = prefix === 'i' ? 'investors' : 'brands';

    setBusy(true);
    try {
      if (selectedItem.source === 'live_gmail' && selectedItem.gmailItem) {
        const g = selectedItem.gmailItem;
        const convId = await ensureConversation(access, kind, entityId, 'email');
        const atts: PendingAttachment[] = g.attachments.map((att) => ({
          id: generateId(),
          fileName: att.fileName,
          mimeType: att.mimeType,
          fileSize: att.size,
          mediaKind: classifyMediaKind(att.mimeType, att.fileName),
          dataUrl: null,
          gmailMessageId: g.externalId,
          gmailAttachmentId: att.attachmentId,
        }));
        const msgId = await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: kind === 'brands' ? entityId : null,
          investor_id: kind === 'investors' ? entityId : null,
          channel: 'email',
          contact_id: null,
          direction: 'received',
          subject: g.subject,
          content: g.content,
          external_id: g.externalId,
          occurred_at: g.occurredAt,
          attachment_name: atts.map((a) => a.fileName).join(', ') || null,
          attachments: atts,
          message_type: computeMessageType(atts),
          area: linkArea,
          sender_account: g.from.slice(0, 200),
        });
        await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
        setBubbleSelectedId(`msg:${msgId}`);
        toast.success('Correo guardado en la ficha del CRM.');
      } else if (selectedItem.source === 'webhook' && selectedItem.webhookItem) {
        const w = selectedItem.webhookItem;
        const convId = await ensureConversation(access, kind, entityId, w.channel);
        const atts: PendingAttachment[] = w.attachments.map((att) => ({
          id: generateId(),
          fileName: att.fileName,
          mimeType: att.mimeType,
          fileSize: 0,
          mediaKind: att.mediaKind,
          dataUrl: null,
          externalUrl: att.externalUrl,
        }));
        const msgId = await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: kind === 'brands' ? entityId : null,
          investor_id: kind === 'investors' ? entityId : null,
          channel: w.channel,
          contact_id: null,
          direction: 'received',
          subject: '',
          content: w.content,
          external_id: w.externalId,
          occurred_at: w.occurredAt,
          attachment_name: atts.map((a) => a.fileName).join(', ') || null,
          attachments: atts,
          message_type: computeMessageType(atts),
          area: linkArea,
          sender_account: w.senderAccount,
        });
        await dismissWebhookMessage(w.id);
        await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
        setBubbleSelectedId(`msg:${msgId}`);
        toast.success('Mensaje guardado en la ficha del CRM.');
      } else if (selectedItem.source === 'live_calendar' && selectedItem.calendarEvent) {
        const ev = selectedItem.calendarEvent;
        const meetingId = await saveMeeting(access, null, {
          brand_id: kind === 'brands' ? entityId : null,
          investor_id: kind === 'investors' ? entityId : null,
          title: ev.title,
          description: ev.description,
          location: ev.location,
          starts_at: ev.startsAt,
          ends_at: ev.endsAt,
          status: ev.status,
          area: linkArea,
          assignee_id: access.uid,
          google_event_id: ev.googleEventId,
          google_calendar_email: access.email.toLowerCase(),
        });
        await refreshTables(['meetings', 'audit_logs']);
        setBubbleSelectedId(`cal_crm:${meetingId}`);
        toast.success('Reunión de Calendar guardada en el CRM.');
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar en la ficha.');
    } finally {
      setBusy(false);
    }
  }

  function resolveTargetEntity(): {
    kind: 'brands' | 'investors';
    entityId: string;
    brandId: string | null;
    investorId: string | null;
    contactId: string | null;
  } | null {
    if (selectedItem?.brandId) {
      return {
        kind: 'brands',
        entityId: selectedItem.brandId,
        brandId: selectedItem.brandId,
        investorId: null,
        contactId: selectedItem.contactId ?? null,
      };
    }
    if (selectedItem?.investorId) {
      return {
        kind: 'investors',
        entityId: selectedItem.investorId,
        brandId: null,
        investorId: selectedItem.investorId,
        contactId: selectedItem.contactId ?? null,
      };
    }
    if (!linkTarget) return null;
    const [prefix, entityId] = linkTarget.split(':');
    if (!entityId) return null;
    return prefix === 'i'
      ? { kind: 'investors', entityId, brandId: null, investorId: entityId, contactId: null }
      : { kind: 'brands', entityId, brandId: entityId, investorId: null, contactId: null };
  }

  function handlePrepareReply(e: FormEvent) {
    e.preventDefault();
    if (!selectedItem || selectedItem.channel === 'calendar') return;
    const text = replyBody.trim();
    if (!text && replyAttachments.length === 0) {
      toast.error('Escribí una respuesta o adjuntá una imagen, audio o archivo.');
      return;
    }

    if (selectedItem.channel === 'email') {
      const to = replyTo.trim();
      if (!to || !to.includes('@')) {
        toast.error('Indicá un correo de destino válido.');
        return;
      }
      const entity = resolveTargetEntity();
      setPendingGmailConfirm({
        to,
        subject: replySubject.trim() || 'Re: 300 ARGENTINA',
        body: text || 'Adjunto archivo(s).',
        area: replyArea,
        threadId: selectedItem.gmailItem?.threadId,
        inReplyTo: selectedItem.gmailItem?.rfcMessageId,
        brandId: entity?.brandId ?? null,
        investorId: entity?.investorId ?? null,
        contactId: entity?.contactId ?? null,
        attachments: replyAttachments,
      });
      return;
    }

    void handleSendSocialReply(selectedItem.channel);
  }

  async function confirmSendGmailReply() {
    if (!pendingGmailConfirm) return;
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }

    setBusy(true);
    try {
      const mimeAtts = pendingGmailConfirm.attachments
        .filter((a) => a.dataUrl)
        .map((a) => ({
          fileName: a.fileName,
          mimeType: a.mimeType,
          dataUrl: a.dataUrl!,
        }));

      const { externalId } = await sendGmailEmail(token, {
        to: pendingGmailConfirm.to,
        subject: pendingGmailConfirm.subject,
        body: pendingGmailConfirm.body,
        threadId: pendingGmailConfirm.threadId,
        inReplyTo: pendingGmailConfirm.inReplyTo,
        references: pendingGmailConfirm.inReplyTo,
        attachments: mimeAtts,
      });

      const targetId = pendingGmailConfirm.brandId || pendingGmailConfirm.investorId;
      const targetKind = pendingGmailConfirm.brandId ? 'brands' : 'investors';
      if (targetId) {
        const convId = await ensureConversation(access, targetKind, targetId, 'email');
        await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: pendingGmailConfirm.brandId,
          investor_id: pendingGmailConfirm.investorId,
          channel: 'email',
          contact_id: pendingGmailConfirm.contactId,
          direction: 'sent',
          subject: pendingGmailConfirm.subject,
          content: pendingGmailConfirm.body,
          external_id: externalId,
          occurred_at: new Date().toISOString(),
          attachments: pendingGmailConfirm.attachments,
          area: pendingGmailConfirm.area,
          sender_account: access.email,
        });
        await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      }

      setPendingGmailConfirm(null);
      setReplyBody('');
      setReplyAttachments([]);
      toast.success('Respuesta enviada por Gmail y registrada en el CRM.');
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        clearWorkspaceToken();
        toast.error('La sesión de Gmail venció. Reconectá Google e intentá nuevamente.');
      } else {
        toast.error(err instanceof Error ? err.message : 'No se pudo enviar el correo.');
      }
    } finally {
      setBusy(false);
    }
  }

  async function handleSendSocialReply(ch: 'whatsapp' | 'instagram') {
    const text = replyBody.trim();
    const target = replyTo.trim();
    const entity = resolveTargetEntity();

    setBusy(true);
    try {
      let apiExternalId: string | null = null;
      let sentViaApi = false;

      const firstDataAtt = replyAttachments.find((a) => a.dataUrl);
      if ((text || (ch === 'whatsapp' && firstDataAtt)) && target) {
        const apiRes = await sendChannelApiReply({
          channel: ch,
          recipient: target,
          message: text,
          attachment:
            ch === 'whatsapp' && firstDataAtt?.dataUrl
              ? {
                  fileName: firstDataAtt.fileName,
                  mimeType: firstDataAtt.mimeType,
                  mediaKind: firstDataAtt.mediaKind,
                  dataUrl: firstDataAtt.dataUrl,
                }
              : undefined,
        }).catch((err) => {
          toast.error(err instanceof Error ? err.message : 'Error al enviar por API.');
          return null;
        });
        if (!apiRes) return;
        sentViaApi = apiRes.sentViaApi;
        apiExternalId = apiRes.externalId ?? null;
      }

      if (entity) {
        const convId = await ensureConversation(access, entity.kind, entity.entityId, ch);
        await saveMessage(access, null, {
          conversation_id: convId,
          brand_id: entity.brandId,
          investor_id: entity.investorId,
          channel: ch,
          contact_id: entity.contactId,
          direction: 'sent',
          subject: '',
          content: text,
          external_id: apiExternalId,
          occurred_at: new Date().toISOString(),
          attachments: replyAttachments,
          area: replyArea,
          sender_account:
            ch === 'whatsapp'
              ? myChannels.whatsapp || access.email
              : myChannels.instagram
                ? `@${myChannels.instagram}`
                : access.email,
        });
        await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      }

      if (text && navigator.clipboard && !sentViaApi) {
        await navigator.clipboard.writeText(text).catch(() => undefined);
      }

      setReplyBody('');
      setReplyAttachments([]);
      toast.success(
        sentViaApi
          ? `Respuesta enviada por ${channelNames[ch]} y guardada en el CRM.`
          : entity
            ? `Respuesta guardada en el CRM y copiada al portapapeles para enviar por ${channelNames[ch]}.`
            : `Respuesta copiada para ${channelNames[ch]}. Asociá una ficha para guardarla en el historial.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo procesar la respuesta.');
    } finally {
      setBusy(false);
    }
  }

  async function handleCompleteMeeting() {
    if (!selectedItem?.crmMeeting) return;
    setBusy(true);
    try {
      await saveMeeting(access, selectedItem.crmMeeting.id, {
        ...selectedItem.crmMeeting,
        status: 'Realizada',
      });
      await refreshTables(['meetings', 'audit_logs']);
      toast.success('Reunión marcada como Realizada.');
      setBubbleSelectedId(null);
    } catch {
      toast.error('No se pudo actualizar la reunión.');
    } finally {
      setBusy(false);
    }
  }

  const unreadSummaryLine = useMemo(() => {
    const parts: string[] = [];
    if (unreadCounts.whatsapp > 0) parts.push(`${unreadCounts.whatsapp} WhatsApp`);
    if (unreadCounts.email > 0) parts.push(`${unreadCounts.email} Mail`);
    if (unreadCounts.instagram > 0) parts.push(`${unreadCounts.instagram} Instagram`);
    if (unreadCounts.calendar > 0) parts.push(`${unreadCounts.calendar} Calendar`);
    return parts.join(' · ');
  }, [unreadCounts]);

  const socialDirectUrl = useMemo(() => {
    if (!selectedItem) return null;
    if (selectedItem.channel === 'whatsapp') {
      const digits = normalizeDigits(replyTo);
      const q = replyBody.trim() ? `?text=${encodeURIComponent(replyBody.trim())}` : '';
      return digits ? `https://wa.me/${digits}${q}` : 'https://web.whatsapp.com';
    }
    if (selectedItem.channel === 'instagram') {
      const clean = replyTo.trim().replace(/^@/, '');
      if (clean && !/^\d{8,}$/.test(clean)) {
        return safeExternalUrl(`https://instagram.com/${clean}`) ?? 'https://www.instagram.com/direct/inbox/';
      }
      return 'https://www.instagram.com/direct/inbox/';
    }
    return null;
  }, [selectedItem, replyTo, replyBody]);

  return (
    <>
      {/* Floating notification preview card when closed and unread items exist */}
      {!bubbleOpen && latestUnread && (
        <div className="fixed bottom-20 right-5 z-40 w-[min(340px,calc(100vw-2.5rem))] panel p-3 shadow-lg border bg-card">
          <div className="flex items-start justify-between gap-2">
            <button
              type="button"
              onClick={() => openBubbleItem(latestUnread.id)}
              className="flex-1 text-left min-w-0"
            >
              <div className="flex items-center gap-1.5 text-[11px] font-semibold text-primary">
                {channelIcon(latestUnread.channel, 13)}
                <span className="truncate">{unreadSummaryLine || 'Mensaje sin leer'}</span>
              </div>
              <p className="text-xs font-bold truncate mt-0.5">{latestUnread.title}</p>
              <p className="text-xs text-muted-foreground truncate">{latestUnread.preview}</p>
            </button>
            <button
              type="button"
              onClick={() => markFeedItemRead(latestUnread.id)}
              aria-label="Marcar aviso como leído"
              title="Descartar aviso"
              className="p-1 rounded text-muted-foreground hover:bg-secondary shrink-0"
            >
              <X size={14} />
            </button>
          </div>
          <div className="flex items-center justify-between gap-2 mt-2 pt-2 border-t text-[11px]">
            <span className="text-muted-foreground tabular-nums">
              {dateLabel(latestUnread.occurredAt, true)}
            </span>
            <button
              type="button"
              onClick={() => openBubbleItem(latestUnread.id)}
              className="font-semibold text-primary hover:underline"
            >
              Abrir y responder
            </button>
          </div>
        </div>
      )}

      {/* Floating Launcher Button */}
      <button
        type="button"
        onClick={() => setBubbleOpen(!bubbleOpen)}
        aria-label="Abrir centro de mensajes y notificaciones en vivo"
        className="fixed bottom-5 right-5 z-40 h-13 px-4 rounded-full bg-sidebar text-sidebar-foreground border border-sidebar-border shadow-lg flex items-center gap-2.5 hover:opacity-95 transition-opacity"
      >
        <span className="relative flex items-center justify-center">
          <MessageSquareText size={20} className="text-primary" />
          {unreadCounts.total > 0 && (
            <span className="absolute -top-2 -right-2.5 min-w-5 h-5 px-1 rounded-full bg-primary text-primary-foreground text-[11px] font-bold tabular-nums flex items-center justify-center">
              {unreadCounts.total > 99 ? '99+' : unreadCounts.total}
            </span>
          )}
        </span>
        <span className="text-xs font-semibold whitespace-nowrap hidden sm:inline">
          {unreadCounts.total > 0
            ? `${unreadCounts.total} sin leer`
            : 'Canales en vivo'}
        </span>
      </button>

      {/* Floating Inbox & Quick-Reply Drawer */}
      {bubbleOpen && (
        <section
          aria-label="Centro de mensajes y notificaciones en tiempo real"
          className="fixed bottom-20 right-3 sm:right-5 z-40 w-[calc(100vw-1.5rem)] sm:w-[450px] h-[min(640px,calc(100dvh-7rem))] panel shadow-2xl flex flex-col overflow-hidden bg-card"
        >
          {/* Header */}
          <div className="px-4 py-3 border-b bg-secondary/40 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Bell size={15} className="text-primary shrink-0" />
                <h2 className="text-sm font-bold truncate">Centro en vivo · Todos los canales</h2>
              </div>
              <p className="text-[11px] text-muted-foreground truncate tabular-nums">
                {unreadCounts.total > 0
                  ? `Sin leer: ${unreadSummaryLine}`
                  : lastSyncedAt
                    ? `Al día · Última sync ${dateLabel(lastSyncedAt, true)}`
                    : 'Sincronizado en tiempo real'}
              </p>
            </div>

            <div className="flex items-center gap-1 shrink-0">
              {notifPerm === 'default' && (
                <Button
                  size="icon"
                  variant="ghost"
                  title="Activar notificaciones del navegador"
                  aria-label="Activar notificaciones del navegador"
                  onClick={() => void enableBrowserNotifications()}
                >
                  <BellRing size={15} />
                </Button>
              )}
              <Button
                size="icon"
                variant="ghost"
                title={soundEnabled ? 'Silenciar alertas' : 'Activar sonido de alertas'}
                aria-label={soundEnabled ? 'Silenciar alertas' : 'Activar sonido'}
                onClick={() => setSoundEnabled(!soundEnabled)}
              >
                {soundEnabled ? <Volume2 size={15} /> : <VolumeX size={15} />}
              </Button>
              <Button
                size="icon"
                variant="ghost"
                title="Sincronizar todos los canales ahora"
                aria-label="Sincronizar ahora"
                disabled={syncingLive}
                onClick={() => void syncAllNow()}
              >
                <RefreshCw size={15} className={syncingLive ? 'animate-spin' : ''} />
              </Button>
              <Button
                size="icon"
                variant="ghost"
                title="Cerrar ventana"
                aria-label="Cerrar centro en vivo"
                onClick={() => setBubbleOpen(false)}
              >
                <X size={16} />
              </Button>
            </div>
          </div>

          {!gmailToken && (
            <div className="px-4 py-2 border-b bg-accent/60 flex items-center justify-between gap-2 text-xs">
              <span className="truncate text-foreground font-medium">
                Conectá Google para recibir Gmail y Calendar en vivo.
              </span>
              <Button size="sm" variant="outline" onClick={() => void connectGmail()}>
                Conectar
              </Button>
            </div>
          )}

          {/* Selected Message / Notification View */}
          {selectedItem ? (
            <div className="flex-1 flex flex-col overflow-hidden">
              <div className="px-4 py-2.5 border-b flex items-center justify-between gap-2 bg-background">
                <button
                  type="button"
                  onClick={() => setBubbleSelectedId(null)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold text-primary hover:underline"
                >
                  <ArrowLeft size={14} />
                  Volver a la bandeja
                </button>
                <div className="flex items-center gap-2">
                  {(selectedItem.brandId || selectedItem.investorId) && (
                    <button
                      type="button"
                      onClick={() => {
                        const target = selectedItem.brandId
                          ? `/marcas/${selectedItem.brandId}?tab=comunicaciones&channel=${selectedItem.channel === 'calendar' ? 'email' : selectedItem.channel}`
                          : `/inversores/${selectedItem.investorId}?tab=comunicaciones&channel=${selectedItem.channel === 'calendar' ? 'email' : selectedItem.channel}`;
                        setBubbleOpen(false);
                        navigate(target);
                      }}
                      className="text-xs font-semibold text-primary hover:underline"
                    >
                      Ver ficha completa
                    </button>
                  )}
                </div>
              </div>

              <div className="flex-1 overflow-y-auto p-4 space-y-4">
                {selectedItem.channel === 'calendar' ? (
                  <div className="space-y-3">
                    <div className="flex items-center gap-2 text-xs font-semibold text-warning">
                      <CalendarDays size={16} />
                      <span>
                        {selectedItem.source === 'crm_meeting'
                          ? 'Reunión del CRM · Google Calendar'
                          : 'Evento en vivo de Google Calendar'}
                      </span>
                    </div>
                    <h3 className="text-base font-bold">{selectedItem.title}</h3>
                    <p className="text-xs text-muted-foreground tabular-nums">
                      Inicio: {dateLabel(selectedItem.occurredAt, true)}
                      {selectedItem.crmMeeting?.ends_at || selectedItem.calendarEvent?.endsAt
                        ? ` · Fin: ${dateLabel(selectedItem.crmMeeting?.ends_at || selectedItem.calendarEvent?.endsAt, true)}`
                        : ''}
                    </p>
                    {(selectedItem.crmMeeting?.location || selectedItem.calendarEvent?.location) && (
                      <div className="text-xs bg-secondary/40 rounded-md p-2.5">
                        <span className="font-semibold">Ubicación / enlace: </span>
                        {(() => {
                          const loc =
                            selectedItem.crmMeeting?.location ||
                            selectedItem.calendarEvent?.location ||
                            '';
                          const link = safeExternalUrl(loc);
                          return link ? (
                            <a
                              href={link}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="text-primary underline inline-flex items-center gap-1"
                            >
                              {loc}
                              <ExternalLink size={12} />
                            </a>
                          ) : (
                            <span>{loc}</span>
                          );
                        })()}
                      </div>
                    )}
                    {(selectedItem.crmMeeting?.description ||
                      selectedItem.calendarEvent?.description) && (
                      <p className="text-sm whitespace-pre-wrap leading-relaxed bg-secondary/20 p-3 rounded-md border">
                        {selectedItem.crmMeeting?.description ||
                          selectedItem.calendarEvent?.description}
                      </p>
                    )}

                    <div className="flex flex-wrap gap-2 pt-2">
                      {selectedItem.source === 'crm_meeting' && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy}
                          onClick={() => void handleCompleteMeeting()}
                        >
                          <Check size={14} />
                          Marcar realizada
                        </Button>
                      )}
                      <Button
                        size="sm"
                        onClick={() => {
                          setBubbleOpen(false);
                          navigate('/calendario');
                        }}
                      >
                        <CalendarDays size={14} />
                        Abrir en Calendario
                      </Button>
                    </div>
                  </div>
                ) : (
                  <>
                    {/* Message Card with inline Images / Audio / Video / File previews */}
                    {(() => {
                      const atts: DisplayAttachment[] = selectedItem.crmMessage
                        ? mapStoredAttachments(
                            data.message_attachments,
                            selectedItem.crmMessage.id,
                          )
                        : selectedItem.gmailItem
                          ? selectedItem.gmailItem.attachments.map((att) => ({
                              id: `${selectedItem.gmailItem!.externalId}_${att.attachmentId}`,
                              fileName: att.fileName,
                              mimeType: att.mimeType,
                              fileSize: att.size,
                              mediaKind: att.mediaKind,
                              gmailMessageId: selectedItem.gmailItem!.externalId,
                              gmailAttachmentId: att.attachmentId,
                            }))
                          : (selectedItem.webhookItem?.attachments ?? []).map((att, idx) => ({
                              id: `${selectedItem.webhookItem!.id}_${idx}`,
                              fileName: att.fileName,
                              mimeType: att.mimeType,
                              fileSize: 0,
                              mediaKind: att.mediaKind,
                              externalUrl: att.externalUrl,
                            }));

                      return (
                        <div className="border rounded-md overflow-hidden">
                          <MessageItemCard
                            channel={selectedItem.channel as Channel}
                            direction="received"
                            area={selectedItem.area}
                            occurredAt={selectedItem.occurredAt}
                            subject={
                              selectedItem.crmMessage?.subject ?? selectedItem.gmailItem?.subject
                            }
                            content={
                              selectedItem.crmMessage?.content ??
                              selectedItem.gmailItem?.content ??
                              selectedItem.webhookItem?.content ??
                              ''
                            }
                            authorLabel={
                              selectedItem.crmMessage
                                ? authorName(selectedItem.crmMessage.created_by)
                                : selectedItem.title
                            }
                            senderAccount={
                              selectedItem.crmMessage?.sender_account ??
                              selectedItem.gmailItem?.from ??
                              selectedItem.webhookItem?.senderAccount
                            }
                            verifiedGmail={Boolean(
                              selectedItem.crmMessage?.external_id || selectedItem.gmailItem,
                            )}
                            messageType={selectedItem.crmMessage?.message_type}
                            legacyAttachmentName={selectedItem.crmMessage?.attachment_name}
                            attachments={atts}
                          />
                        </div>
                      );
                    })()}
                  </>
                )}

                {/* Link unmatched message/event to a Brand or Investor */}
                {(selectedItem.source === 'live_gmail' ||
                  selectedItem.source === 'webhook' ||
                  selectedItem.source === 'live_calendar') && (
                  <div className="p-3 rounded-md border bg-secondary/25 space-y-2">
                    <p className="text-xs font-semibold">
                      Guardar en el historial de una Marca o Inversor
                    </p>
                    <div className="grid grid-cols-1 gap-2">
                      <select
                        className="field h-9 text-xs"
                        aria-label="Seleccionar ficha"
                        value={linkTarget}
                        onChange={(e) => setLinkTarget(e.target.value)}
                      >
                        <option value="">Seleccioná ficha…</option>
                        {data.brands.length > 0 && (
                          <optgroup label="Marcas (Formato)">
                            {data.brands.map((b) => (
                              <option key={b.id} value={`b:${b.id}`}>
                                {b.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                        {data.investors.length > 0 && (
                          <optgroup label="Inversores (Ventas)">
                            {data.investors.map((inv) => (
                              <option key={inv.id} value={`i:${inv.id}`}>
                                {inv.name}
                              </option>
                            ))}
                          </optgroup>
                        )}
                      </select>
                      <div className="flex items-center gap-2">
                        <select
                          className="field h-9 text-xs flex-1"
                          aria-label="Sector"
                          value={linkArea}
                          onChange={(e) => setLinkArea(e.target.value as CrmArea)}
                        >
                          <option value="formato">Formato</option>
                          <option value="ventas">Ventas</option>
                        </select>
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={busy || !linkTarget}
                          onClick={() => void handleSaveUnlinkedItem()}
                        >
                          <BookmarkPlus size={14} />
                          Guardar en ficha
                        </Button>
                      </div>
                    </div>
                  </div>
                )}

                {/* Quick Reply Form right inside the floating bubble */}
                {selectedItem.channel !== 'calendar' && (
                  <form onSubmit={handlePrepareReply} className="space-y-3 border-t pt-3">
                    <div className="flex items-center justify-between gap-2">
                      <h4 className="text-xs font-bold uppercase text-muted-foreground">
                        Responder por {channelNames[selectedItem.channel]}
                      </h4>
                      <select
                        className="field h-7 w-28 text-xs py-0"
                        aria-label="Sector de la respuesta"
                        value={replyArea}
                        onChange={(e) => setReplyArea(e.target.value as CrmArea)}
                      >
                        <option value="formato">Formato</option>
                        <option value="ventas">Ventas</option>
                      </select>
                    </div>

                    <div className="grid grid-cols-1 gap-2">
                      <input
                        className="field h-9 text-xs"
                        value={replyTo}
                        onChange={(e) => setReplyTo(e.target.value)}
                        placeholder={
                          selectedItem.channel === 'email'
                            ? 'Correo destinatario…'
                            : selectedItem.channel === 'whatsapp'
                              ? 'WhatsApp destinatario (+54 9 11…)…'
                              : 'Usuario / ID Instagram…'
                        }
                      />
                      {selectedItem.channel === 'email' && (
                        <input
                          className="field h-9 text-xs"
                          value={replySubject}
                          onChange={(e) => setReplySubject(e.target.value)}
                          placeholder="Asunto…"
                        />
                      )}
                      <textarea
                        className="field h-20 text-xs"
                        value={replyBody}
                        onChange={(e) => setReplyBody(e.target.value)}
                        placeholder={`Escribí tu respuesta por ${channelNames[selectedItem.channel]}…`}
                      />
                    </div>

                    <MediaAttachmentPicker
                      items={replyAttachments}
                      onChange={setReplyAttachments}
                      allowExternalLink={selectedItem.channel !== 'email'}
                    />

                    <div className="flex flex-wrap items-center justify-end gap-2">
                      {socialDirectUrl && (
                        <a
                          href={socialDirectUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-semibold hover:bg-secondary"
                        >
                          Abrir {selectedItem.channel === 'whatsapp' ? 'WhatsApp Web' : 'Instagram'}
                          <ExternalLink size={12} />
                        </a>
                      )}
                      <Button type="submit" size="sm" disabled={busy}>
                        {busy ? (
                          <LoaderCircle size={14} className="animate-spin" />
                        ) : (
                          <Send size={14} />
                        )}
                        {selectedItem.channel === 'email'
                          ? 'Enviar por Gmail'
                          : selectedItem.channel === 'whatsapp' &&
                              serverChannelStatus?.whatsappApiReady
                            ? 'Enviar WhatsApp'
                            : selectedItem.channel === 'instagram' &&
                                serverChannelStatus?.instagramApiReady
                              ? 'Enviar Instagram'
                              : 'Responder y guardar'}
                      </Button>
                    </div>
                  </form>
                )}
              </div>
            </div>
          ) : (
            <>
              {/* Channel Filter Tabs */}
              <div className="px-3 py-2 border-b flex items-center gap-1 overflow-x-auto bg-background">
                {(
                  [
                    ['all', 'Todos', unreadCounts.total],
                    ['email', 'Mail', unreadCounts.email],
                    ['whatsapp', 'WhatsApp', unreadCounts.whatsapp],
                    ['instagram', 'Instagram', unreadCounts.instagram],
                    ['calendar', 'Calendar', unreadCounts.calendar],
                  ] as const
                ).map(([key, label, count]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setTab(key)}
                    className={`px-2.5 py-1.5 rounded-md text-xs font-semibold whitespace-nowrap shrink-0 flex items-center gap-1.5 transition-colors ${
                      tab === key
                        ? 'bg-primary text-primary-foreground'
                        : 'text-muted-foreground hover:bg-secondary hover:text-foreground'
                    }`}
                  >
                    <span>{label}</span>
                    {count > 0 && (
                      <span
                        className={`text-[10px] font-bold tabular-nums px-1.5 py-0.2 rounded-full ${
                          tab === key
                            ? 'bg-primary-foreground/20 text-primary-foreground'
                            : 'bg-primary text-primary-foreground'
                        }`}
                      >
                        {count}
                      </span>
                    )}
                  </button>
                ))}
              </div>

              {/* Sub-bar with mark all read */}
              {unreadCounts.total > 0 && (
                <div className="px-4 py-1.5 border-b flex items-center justify-between text-[11px] bg-secondary/20">
                  <span className="text-muted-foreground font-medium">
                    Mostrando {filteredItems.length} evento(s)
                  </span>
                  <button
                    type="button"
                    onClick={() => markAllFeedRead(tab)}
                    className="inline-flex items-center gap-1 text-primary font-semibold hover:underline"
                  >
                    <CheckCheck size={13} />
                    Marcar todo leído
                  </button>
                </div>
              )}

              {/* Feed list */}
              <div className="flex-1 overflow-y-auto divide-y">
                {filteredItems.length === 0 ? (
                  <div className="p-8 text-center space-y-2">
                    <p className="text-sm font-semibold">No hay novedades en este canal</p>
                    <p className="text-xs text-muted-foreground">
                      Cuando recibas correos, WhatsApp, mensajes de Instagram o reuniones próximas de
                      Calendar aparecerán aquí al instante.
                    </p>
                  </div>
                ) : (
                  filteredItems.slice(0, 60).map((item) => (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => openBubbleItem(item.id)}
                      className={`w-full text-left px-4 py-3 hover:bg-secondary/40 transition-colors flex items-start gap-3 ${
                        item.unread ? 'bg-accent/35' : ''
                      }`}
                    >
                      <div className="mt-0.5 relative">
                        {channelIcon(item.channel, 17)}
                        {item.unread && (
                          <span
                            aria-label="Sin leer"
                            className="absolute -top-1 -right-1 size-2 rounded-full bg-primary"
                          />
                        )}
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold truncate">{item.title}</span>
                          <span className="text-[11px] text-muted-foreground tabular-nums shrink-0">
                            {dateLabel(item.occurredAt, true)}
                          </span>
                        </div>
                        <p className="text-[11px] text-muted-foreground truncate mt-0.5">
                          {item.subtitle}
                        </p>
                        <p className="text-xs text-foreground/90 line-clamp-2 mt-1">
                          {item.preview}
                        </p>
                      </div>
                    </button>
                  ))
                )}
              </div>
            </>
          )}
        </section>
      )}

      <ConfirmDialog
        open={!!pendingGmailConfirm}
        onClose={() => setPendingGmailConfirm(null)}
        onConfirm={confirmSendGmailReply}
        title="Confirmar envío de respuesta por Gmail"
        description={`Se enviará este correo real desde ${access.email} hacia ${pendingGmailConfirm?.to ?? ''}.`}
        confirmLabel="Enviar ahora"
        busy={busy}
      >
        {pendingGmailConfirm && (
          <div className="bg-secondary rounded-md p-3 text-xs space-y-1.5">
            <p>
              <strong>Para:</strong> {pendingGmailConfirm.to}
            </p>
            <p>
              <strong>Sector:</strong> {areaNames[pendingGmailConfirm.area]}
            </p>
            <p>
              <strong>Asunto:</strong> {pendingGmailConfirm.subject}
            </p>
            {pendingGmailConfirm.attachments.length > 0 && (
              <p>
                <strong>Adjuntos ({pendingGmailConfirm.attachments.length}):</strong>{' '}
                {pendingGmailConfirm.attachments.map((a) => a.fileName).join(', ')}
              </p>
            )}
            <p className="whitespace-pre-wrap border-t pt-2">{pendingGmailConfirm.body}</p>
          </div>
        )}
      </ConfirmDialog>
    </>
  );
}
