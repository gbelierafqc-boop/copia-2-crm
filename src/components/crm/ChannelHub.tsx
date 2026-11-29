import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  BookmarkPlus,
  ExternalLink,
  Instagram,
  Layers,
  LoaderCircle,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  Save,
  Search,
  Send,
  Settings2,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { ensureConversation, removeRecord, saveMessage } from '../../lib/crm/db';
import {
  fetchRecentGmailMessages,
  sendGmailEmail,
  type GmailMessageSummary,
} from '../../lib/crm/gmail';
import {
  classifyMediaKind,
  computeMessageType,
  type PendingAttachment,
} from '../../lib/crm/media';
import {
  areaNames,
  channelNames,
  generateId,
  type Channel,
  type CrmArea,
  type RecordData,
} from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, Loading, Modal, PageTitle, Pager } from './Common';
import { MediaAttachmentPicker } from './MediaAttachmentPicker';
import {
  mapStoredAttachments,
  MessageItemCard,
  type DisplayAttachment,
} from './MessageItemCard';

function localDateTime(val?: string | null): string {
  const d = val ? new Date(val) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function ChannelHub() {
  const {
    access,
    data,
    loading,
    gmailToken,
    connectGmail,
    clearWorkspaceToken,
    myChannels,
    authorName,
    navigate,
    refreshTables,
    openBubbleItem,
    liveInboxEmails,
    liveWebhookMessages,
    syncAllNow,
    syncingLive,
    lastSyncedAt,
    serverChannelStatus,
    connectMeta,
    metaSetupRequired,
  } = useCrm();

  const [waInput, setWaInput] = useState(myChannels.whatsapp);
  const [igInput, setIgInput] = useState(myChannels.instagram);
  const [areaInput, setAreaInput] = useState<CrmArea>(myChannels.defaultArea);
  const [saving, setSaving] = useState(false);
  const [showConfig, setShowConfig] = useState(
    !myChannels.whatsapp && !myChannels.instagram,
  );

  // Channel & filters
  const [channelFilter, setChannelFilter] = useState<'all' | Channel>('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'sent' | 'received'>('all');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'text' | 'image' | 'audio' | 'other'>('all');
  const [sectorFilter, setSectorFilter] = useState<'all' | CrmArea>('all');
  const [onlyMine, setOnlyMine] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(0);

  // Live Gmail view inside Email channel
  const [emailSource, setEmailSource] = useState<'crm' | 'live_gmail'>('crm');
  const [liveGmailItems, setLiveGmailItems] = useState<GmailMessageSummary[]>([]);
  const [liveGmailBusy, setLiveGmailBusy] = useState(false);
  const [liveGmailQuery, setLiveGmailQuery] = useState('');
  const [linkGmailItem, setLinkGmailItem] = useState<GmailMessageSummary | null>(null);
  const [linkEntity, setLinkEntity] = useState('');
  const [linkArea, setLinkArea] = useState<CrmArea>(myChannels.defaultArea);
  const [linkingBusy, setLinkingBusy] = useState(false);

  // Register / Edit message modal right from ChannelHub
  const [registerOpen, setRegisterOpen] = useState<RecordData | null | false>(false);
  const [regChannel, setRegChannel] = useState<Channel>('whatsapp');
  const [regEntity, setRegEntity] = useState('');
  const [regAttachments, setRegAttachments] = useState<PendingAttachment[]>([]);
  const [removingMsg, setRemovingMsg] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  // Compose & send real Gmail from ChannelHub
  const [gmailComposeOpen, setGmailComposeOpen] = useState(false);
  const [gmailEntity, setGmailEntity] = useState('');
  const [gmailAttachments, setGmailAttachments] = useState<PendingAttachment[]>([]);
  const [pendingGmailSend, setPendingGmailSend] = useState<{
    to: string;
    subject: string;
    body: string;
    area: CrmArea;
    entity: string;
    attachments: PendingAttachment[];
  } | null>(null);

  useEffect(() => {
    setWaInput(myChannels.whatsapp);
    setIgInput(myChannels.instagram);
    setAreaInput(myChannels.defaultArea);
    setLinkArea(myChannels.defaultArea);
  }, [myChannels]);

  async function savePersonalChannels(e: FormEvent) {
    e.preventDefault();
    setSaving(true);
    try {
      const { updateMyProfileChannels } = await import('../../lib/crm/db');
      await updateMyProfileChannels(access, {
        displayName: authorName(access.uid),
        defaultArea: areaInput,
        whatsappNumber: waInput,
        instagramHandle: igInput,
      });
      await refreshTables(['profiles']);
      toast.success('Tus canales personales fueron guardados.');
      setShowConfig(false);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron guardar tus canales.');
    } finally {
      setSaving(false);
    }
  }

  async function handleLoadLiveGmail(overrideQuery?: string) {
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }

    setLiveGmailBusy(true);
    setEmailSource('live_gmail');
    try {
      const label =
        directionFilter === 'sent'
          ? 'SENT'
          : directionFilter === 'received'
            ? 'INBOX'
            : 'ALL';
      const rows = await fetchRecentGmailMessages(token, access.email, {
        label,
        query: overrideQuery ?? liveGmailQuery,
        maxResults: 25,
      });
      setLiveGmailItems(rows);
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        clearWorkspaceToken();
        const fresh = await connectGmail();
        if (fresh) {
          const rows = await fetchRecentGmailMessages(fresh, access.email, {
            label:
              directionFilter === 'sent'
                ? 'SENT'
                : directionFilter === 'received'
                  ? 'INBOX'
                  : 'ALL',
            query: overrideQuery ?? liveGmailQuery,
            maxResults: 25,
          });
          setLiveGmailItems(rows);
          return;
        }
      }
      toast.error(err instanceof Error ? err.message : 'No se pudieron leer tus correos de Gmail.');
    } finally {
      setLiveGmailBusy(false);
    }
  }

  async function handleConfirmLinkGmail(e: FormEvent) {
    e.preventDefault();
    if (!linkGmailItem || !linkEntity) {
      toast.error('Elegí una marca o inversor para guardar este correo.');
      return;
    }
    const [prefix, entityId] = linkEntity.split(':');
    const kind = prefix === 'i' ? 'investors' : 'brands';
    setLinkingBusy(true);
    try {
      const convId = await ensureConversation(access, kind, entityId, 'email');
      const atts: PendingAttachment[] = linkGmailItem.attachments.map((a) => ({
        id: generateId(),
        fileName: a.fileName,
        mimeType: a.mimeType,
        fileSize: a.size,
        mediaKind: classifyMediaKind(a.mimeType, a.fileName),
        dataUrl: null,
        gmailMessageId: linkGmailItem.externalId,
        gmailAttachmentId: a.attachmentId,
      }));
      await saveMessage(access, null, {
        conversation_id: convId,
        brand_id: kind === 'brands' ? entityId : null,
        investor_id: kind === 'investors' ? entityId : null,
        channel: 'email',
        contact_id: null,
        direction: linkGmailItem.direction,
        subject: linkGmailItem.subject,
        content: linkGmailItem.content,
        external_id: linkGmailItem.externalId,
        occurred_at: linkGmailItem.occurredAt,
        attachment_name: atts.map((a) => a.fileName).join(', ') || null,
        attachments: atts,
        message_type: computeMessageType(atts),
        area: linkArea,
        sender_account:
          linkGmailItem.direction === 'sent'
            ? access.email
            : linkGmailItem.from.slice(0, 200),
      });
      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      setLinkGmailItem(null);
      toast.success('Correo guardado en el historial de la ficha.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el correo.');
    } finally {
      setLinkingBusy(false);
    }
  }

  function openNewMessageModal(defaultChannel?: Channel) {
    const ch = defaultChannel ?? (channelFilter === 'all' ? 'whatsapp' : channelFilter);
    setRegChannel(ch);
    const firstBrand = data.brands[0]?.id ? `b:${data.brands[0].id}` : '';
    const firstInvestor = data.investors[0]?.id ? `i:${data.investors[0].id}` : '';
    setRegEntity(firstBrand || firstInvestor);
    setRegAttachments([]);
    setRegisterOpen(null);
  }

  function openEditMessageModal(msg: RecordData) {
    const ch = (
      msg.channel === 'whatsapp' || msg.channel === 'instagram' ? msg.channel : 'email'
    ) as Channel;
    setRegChannel(ch);
    setRegEntity(
      msg.brand_id ? `b:${msg.brand_id}` : msg.investor_id ? `i:${msg.investor_id}` : '',
    );
    setRegAttachments([]);
    setRegisterOpen(msg);
  }

  async function handleSaveChannelMessage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!regEntity) {
      toast.error('Seleccioná la marca o inversor al que pertenece este mensaje.');
      return;
    }
    const [prefix, entityId] = regEntity.split(':');
    const kind = prefix === 'i' ? 'investors' : 'brands';
    const current = registerOpen || null;

    setBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const direction = (String(f.get('direction') ?? 'sent') === 'received'
        ? 'received'
        : 'sent') as 'sent' | 'received';
      const area = (String(f.get('area') ?? myChannels.defaultArea) === 'ventas'
        ? 'ventas'
        : 'formato') as CrmArea;
      const rawOccurred = String(f.get('occurred_at') ?? '');
      const senderDefault =
        regChannel === 'email'
          ? myChannels.email
          : regChannel === 'whatsapp'
            ? myChannels.whatsapp || access.email
            : myChannels.instagram
              ? `@${myChannels.instagram}`
              : access.email;
      const senderAccount = String(f.get('sender_account') ?? senderDefault).trim();
      const convId =
        current?.conversation_id ?? (await ensureConversation(access, kind, entityId, regChannel));

      const existingCount = current
        ? data.message_attachments.filter((a) => a.message_id === current.id).length
        : 0;

      await saveMessage(access, current?.id ?? null, {
        conversation_id: convId,
        brand_id: kind === 'brands' ? entityId : null,
        investor_id: kind === 'investors' ? entityId : null,
        channel: regChannel,
        contact_id: null,
        direction,
        subject: String(f.get('subject') ?? '').trim(),
        content: String(f.get('content') ?? '').trim(),
        occurred_at: rawOccurred ? new Date(rawOccurred).toISOString() : new Date().toISOString(),
        attachment_name: String(f.get('attachment_name') ?? '').trim() || null,
        attachments: regAttachments,
        existing_attachment_count: existingCount,
        area,
        sender_account: senderAccount || senderDefault,
      });

      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      setRegisterOpen(false);
      setRegAttachments([]);
      toast.success('Mensaje guardado en el canal.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el mensaje.');
    } finally {
      setBusy(false);
    }
  }

  async function handleConfirmDelete() {
    if (!removingMsg) return;
    setBusy(true);
    try {
      await removeRecord(access, 'messages', removingMsg.id);
      await refreshTables(['messages', 'message_attachments', 'audit_logs']);
      setRemovingMsg(null);
      toast.success('Mensaje eliminado.');
    } catch {
      toast.error('No se pudo eliminar el mensaje.');
    } finally {
      setBusy(false);
    }
  }

  function handlePrepareGmailSend(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!gmailEntity) {
      toast.error('Seleccioná la marca o inversor para guardar el envío.');
      return;
    }
    const f = new FormData(e.currentTarget);
    const to = String(f.get('to') ?? '').trim();
    const subject = String(f.get('subject') ?? '').trim();
    const body = String(f.get('body') ?? '').trim();
    const area = (String(f.get('area') ?? myChannels.defaultArea) === 'ventas'
      ? 'ventas'
      : 'formato') as CrmArea;

    if (!to || !to.includes('@')) {
      toast.error('Indicá un correo de destino válido.');
      return;
    }
    if (!subject || (!body && gmailAttachments.length === 0)) {
      toast.error('Completá el asunto y el mensaje (o adjuntá un archivo).');
      return;
    }
    setPendingGmailSend({
      to,
      subject,
      body: body || 'Adjunto archivo(s).',
      area,
      entity: gmailEntity,
      attachments: gmailAttachments,
    });
  }

  async function confirmSendGmail() {
    if (!pendingGmailSend) return;
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }

    const [prefix, entityId] = pendingGmailSend.entity.split(':');
    const kind = prefix === 'i' ? 'investors' : 'brands';
    setBusy(true);
    try {
      const mimeAttachments = pendingGmailSend.attachments
        .filter((a) => a.dataUrl)
        .map((a) => ({
          fileName: a.fileName,
          mimeType: a.mimeType,
          dataUrl: a.dataUrl!,
        }));
      const { externalId } = await sendGmailEmail(token, {
        to: pendingGmailSend.to,
        subject: pendingGmailSend.subject,
        body: pendingGmailSend.body,
        attachments: mimeAttachments,
      });
      const convId = await ensureConversation(access, kind, entityId, 'email');
      await saveMessage(access, null, {
        conversation_id: convId,
        brand_id: kind === 'brands' ? entityId : null,
        investor_id: kind === 'investors' ? entityId : null,
        channel: 'email',
        contact_id: null,
        direction: 'sent',
        subject: pendingGmailSend.subject,
        content: pendingGmailSend.body,
        external_id: externalId,
        occurred_at: new Date().toISOString(),
        attachments: pendingGmailSend.attachments,
        area: pendingGmailSend.area,
        sender_account: access.email,
      });
      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      setPendingGmailSend(null);
      setGmailAttachments([]);
      setGmailComposeOpen(false);
      toast.success('Correo enviado por Gmail y guardado en el CRM.');
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        clearWorkspaceToken();
        toast.error('La autorización de Gmail venció. Reconectá Gmail e intentá de nuevo.');
      } else {
        toast.error(err instanceof Error ? err.message : 'No se pudo enviar el correo.');
      }
    } finally {
      setBusy(false);
    }
  }

  // Channel stats
  const channelStats = useMemo(() => {
    const base = {
      all: { total: 0, sent: 0, received: 0 },
      email: { total: 0, sent: 0, received: 0 },
      whatsapp: { total: 0, sent: 0, received: 0 },
      instagram: { total: 0, sent: 0, received: 0 },
    };
    for (const m of data.messages) {
      const ch = (
        m.channel === 'whatsapp' || m.channel === 'instagram' ? m.channel : 'email'
      ) as Channel;
      base.all.total++;
      base[ch].total++;
      if (m.direction === 'received') {
        base.all.received++;
        base[ch].received++;
      } else {
        base.all.sent++;
        base[ch].sent++;
      }
    }
    return base;
  }, [data.messages]);

  const channelScopedMessages = useMemo(() => {
    const q = search.trim().toLowerCase();
    return data.messages
      .filter((m) => {
        const msgArea: CrmArea = m.area === 'ventas' ? 'ventas' : 'formato';
        if (channelFilter !== 'all' && m.channel !== channelFilter) return false;
        if (sectorFilter !== 'all' && msgArea !== sectorFilter) return false;
        if (onlyMine && m.created_by !== access.uid) return false;
        if (!q) return true;
        const brandName = m.brand_id
          ? data.brands.find((b) => b.id === m.brand_id)?.name ?? ''
          : '';
        const investorName = m.investor_id
          ? data.investors.find((i) => i.id === m.investor_id)?.name ?? ''
          : '';
        return (
          brandName.toLowerCase().includes(q) ||
          investorName.toLowerCase().includes(q) ||
          (m.subject ?? '').toLowerCase().includes(q) ||
          (m.content ?? '').toLowerCase().includes(q) ||
          (m.sender_account ?? '').toLowerCase().includes(q) ||
          (m.attachment_name ?? '').toLowerCase().includes(q)
        );
      })
      .sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
  }, [
    data.messages,
    data.brands,
    data.investors,
    channelFilter,
    sectorFilter,
    onlyMine,
    access.uid,
    search,
  ]);

  const directionCounts = useMemo(() => {
    let sent = 0;
    let received = 0;
    for (const m of channelScopedMessages) {
      if (m.direction === 'received') received++;
      else sent++;
    }
    return { total: channelScopedMessages.length, sent, received };
  }, [channelScopedMessages]);

  const enrichedMessages = useMemo(() => {
    return channelScopedMessages.filter((m) => {
      if (directionFilter !== 'all' && m.direction !== directionFilter) return false;
      if (mediaFilter !== 'all') {
        const atts = data.message_attachments.filter((a) => a.message_id === m.id);
        const msgType =
          m.message_type || (atts.length ? 'mixed' : m.attachment_name ? 'file' : 'text');
        if (mediaFilter === 'text') {
          if (atts.length > 0 || msgType !== 'text') return false;
        } else if (mediaFilter === 'image') {
          if (!atts.some((a) => a.media_kind === 'image') && msgType !== 'image') return false;
        } else if (mediaFilter === 'audio') {
          if (!atts.some((a) => a.media_kind === 'audio') && msgType !== 'audio') return false;
        } else if (mediaFilter === 'other') {
          const hasOther =
            atts.some((a) => a.media_kind === 'video' || a.media_kind === 'file') ||
            msgType === 'video' ||
            msgType === 'file' ||
            (atts.length === 0 && Boolean(m.attachment_name));
          if (!hasOther) return false;
        }
      }
      return true;
    });
  }, [channelScopedMessages, directionFilter, mediaFilter, data.message_attachments]);

  const filteredLiveGmail = useMemo(() => {
    const q = search.trim().toLowerCase();
    return liveGmailItems.filter((item) => {
      if (directionFilter !== 'all' && item.direction !== directionFilter) return false;
      if (mediaFilter !== 'all') {
        if (mediaFilter === 'text' && item.attachments.length > 0) return false;
        if (mediaFilter === 'image' && !item.attachments.some((a) => a.mediaKind === 'image')) {
          return false;
        }
        if (mediaFilter === 'audio' && !item.attachments.some((a) => a.mediaKind === 'audio')) {
          return false;
        }
        if (
          mediaFilter === 'other' &&
          !item.attachments.some((a) => a.mediaKind === 'video' || a.mediaKind === 'file')
        ) {
          return false;
        }
      }
      if (!q) return true;
      return (
        item.subject.toLowerCase().includes(q) ||
        item.content.toLowerCase().includes(q) ||
        item.from.toLowerCase().includes(q) ||
        item.to.toLowerCase().includes(q) ||
        item.attachments.some((a) => a.fileName.toLowerCase().includes(q))
      );
    });
  }, [liveGmailItems, directionFilter, mediaFilter, search]);

  if (loading) return <Loading />;

  const pageRows = enrichedMessages.slice(page * 50, page * 50 + 50);

  return (
    <>
      <PageTitle
        eyebrow="COMUNICACIONES"
        title="Canales y mensajes"
        description="Elegí un canal para ver todos los mensajes enviados y recibidos: textos, imágenes, audios, videos y archivos."
        actions={
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setShowConfig((v) => !v)}>
              <Settings2 size={15} />
              {showConfig ? 'Ocultar configuración' : 'Configurar mis cuentas'}
            </Button>
            <Button
              variant="outline"
              size="sm"
              onClick={() => {
                const firstBrand = data.brands[0]?.id ? `b:${data.brands[0].id}` : '';
                const firstInvestor = data.investors[0]?.id ? `i:${data.investors[0].id}` : '';
                setGmailEntity(firstBrand || firstInvestor);
                setGmailAttachments([]);
                setGmailComposeOpen(true);
              }}
            >
              <Send size={15} />
              Enviar por Gmail
            </Button>
            <Button size="sm" onClick={() => openNewMessageModal()}>
              <Plus size={15} />
              Registrar mensaje / multimedia
            </Button>
          </div>
        }
      />

      {/* Barra de sincronización automática omnicanal */}
      <div className="panel px-4 py-3 mb-4 flex flex-wrap items-center justify-between gap-3 bg-secondary/35">
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="font-semibold">Sincronización automática:</span>
          <span className="badge" data-tone={gmailToken ? 'success' : 'warning'}>
            Gmail y Calendar: {gmailToken ? 'Sincronizando en vivo' : 'Activar sesión Google'}
          </span>
          <span
            className="badge"
            data-tone={serverChannelStatus?.whatsappApiReady ? 'success' : 'warning'}
          >
            WhatsApp: {serverChannelStatus?.whatsappApiReady ? 'En tiempo real (API Meta)' : 'Webhook listo · falta token Meta'}
          </span>
          <span
            className="badge"
            data-tone={serverChannelStatus?.instagramApiReady ? 'success' : 'warning'}
          >
            Instagram: {serverChannelStatus?.instagramApiReady ? 'En tiempo real (API Meta)' : 'Webhook listo · falta token Meta'}
          </span>
          {lastSyncedAt && (
            <span className="text-[11px] text-muted-foreground">
              Última lectura:{' '}
              {new Date(lastSyncedAt).toLocaleTimeString('es-AR', {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {!gmailToken && (
            <Button size="sm" variant="outline" onClick={() => void connectGmail()}>
              Activar Google en esta pestaña
            </Button>
          )}
          {(!serverChannelStatus?.whatsappApiReady || !serverChannelStatus?.instagramApiReady) && (
            <Button size="sm" variant="outline" onClick={() => void connectMeta()}>
              Conectar Meta (WhatsApp / IG)
            </Button>
          )}
          <Button size="sm" variant="outline" onClick={() => void syncAllNow()} disabled={syncingLive}>
            {syncingLive ? (
              <LoaderCircle size={14} className="animate-spin" />
            ) : (
              <RefreshCw size={14} />
            )}
            Actualizar
          </Button>
        </div>
      </div>

      {metaSetupRequired && (
        <div className="panel px-4 py-3 mb-4 border-primary/40 bg-accent/50 text-xs flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="font-semibold">
              Para conectar WhatsApp e Instagram con tu App de Meta:
            </p>
            <p className="text-muted-foreground mt-0.5">
              1) Entrá a Meta for Developers → <strong>Configuración → Básica</strong> para copiar tu{' '}
              <code>META_APP_ID</code> y <code>META_APP_SECRET</code>. 2) Cargalos en{' '}
              <strong>AI Studio (⚙️ Settings → Secrets)</strong> junto con{' '}
              <code>META_WEBHOOK_VERIFY_TOKEN</code> y recargá el CRM.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <a
              href="https://developers.facebook.com/apps/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border bg-card font-semibold hover:bg-secondary transition-colors"
            >
              <ExternalLink size={13} />
              Ir a Meta for Developers
            </a>
            <Button size="sm" variant="outline" onClick={() => navigate('/configuracion')}>
              Ver URLs en Configuración
            </Button>
          </div>
        </div>
      )}

      {/* Opciones de canales interactivas */}
      <div className="grid sm:grid-cols-2 lg:grid-cols-4 gap-3 mb-5">
        <button
          type="button"
          onClick={() => {
            setChannelFilter('all');
            setEmailSource('crm');
            setPage(0);
          }}
          className={`panel p-4 text-left transition-all ${
            channelFilter === 'all' ? 'ring-2 ring-primary border-primary' : 'hover:bg-secondary/30'
          }`}
        >
          <div className="flex items-center justify-between gap-2 mb-1.5">
            <span className="inline-flex items-center gap-2 font-semibold text-sm">
              <Layers size={16} className="text-primary" />
              Todos los canales
            </span>
            <span className="badge">{channelStats.all.total}</span>
          </div>
          <p className="text-xs text-muted-foreground">
            {channelStats.all.received} recibidos · {channelStats.all.sent} enviados
          </p>
        </button>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setChannelFilter('email');
            setPage(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              setChannelFilter('email');
              setPage(0);
            }
          }}
          className={`panel p-4 text-left cursor-pointer transition-all flex flex-col justify-between gap-3 ${
            channelFilter === 'email'
              ? 'ring-2 ring-primary border-primary'
              : 'hover:bg-secondary/30'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-sm">
                <Mail size={16} className="text-primary" />
                Correo (Gmail)
              </span>
              <span className="badge" data-tone={gmailToken ? 'success' : 'warning'}>
                {channelStats.email.total} msgs
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate">{myChannels.email}</p>
            <p className="text-xs text-muted-foreground mt-1">
              {channelStats.email.received} recibidos · {channelStats.email.sent} enviados
            </p>
          </div>
          <div
            className="flex flex-wrap gap-2"
            onClick={(e) => e.stopPropagation()}
          >
            <Button
              size="sm"
              variant="outline"
              onClick={() => {
                setChannelFilter('email');
                void handleLoadLiveGmail();
              }}
            >
              {gmailToken ? 'Ver bandeja Gmail' : 'Conectar Gmail'}
            </Button>
            <a
              href="https://mail.google.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-semibold hover:bg-secondary"
            >
              Gmail
              <ExternalLink size={12} />
            </a>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setChannelFilter('whatsapp');
            setEmailSource('crm');
            setPage(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              setChannelFilter('whatsapp');
              setEmailSource('crm');
              setPage(0);
            }
          }}
          className={`panel p-4 text-left cursor-pointer transition-all flex flex-col justify-between gap-3 ${
            channelFilter === 'whatsapp'
              ? 'ring-2 ring-primary border-primary'
              : 'hover:bg-secondary/30'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-sm">
                <MessageCircle size={16} className="text-primary" />
                WhatsApp Business
              </span>
              <span className="badge" data-tone={myChannels.whatsapp ? 'success' : 'warning'}>
                {channelStats.whatsapp.total} msgs
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              {myChannels.whatsapp || 'Configurá tu número comercial'}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {channelStats.whatsapp.received} recibidos · {channelStats.whatsapp.sent} enviados
            </p>
          </div>
          <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => openNewMessageModal('whatsapp')}
            >
              + Cargar msg / audio
            </Button>
            <a
              href="https://web.whatsapp.com"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-semibold hover:bg-secondary"
            >
              Web
              <ExternalLink size={12} />
            </a>
          </div>
        </div>

        <div
          role="button"
          tabIndex={0}
          onClick={() => {
            setChannelFilter('instagram');
            setEmailSource('crm');
            setPage(0);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              setChannelFilter('instagram');
              setEmailSource('crm');
              setPage(0);
            }
          }}
          className={`panel p-4 text-left cursor-pointer transition-all flex flex-col justify-between gap-3 ${
            channelFilter === 'instagram'
              ? 'ring-2 ring-primary border-primary'
              : 'hover:bg-secondary/30'
          }`}
        >
          <div>
            <div className="flex items-center justify-between gap-2 mb-1">
              <span className="inline-flex items-center gap-2 font-semibold text-sm">
                <Instagram size={16} className="text-primary" />
                Instagram
              </span>
              <span className="badge" data-tone={myChannels.instagram ? 'success' : 'warning'}>
                {channelStats.instagram.total} msgs
              </span>
            </div>
            <p className="text-[11px] text-muted-foreground truncate">
              {myChannels.instagram ? `@${myChannels.instagram}` : 'Configurá tu @usuario'}
            </p>
            <p className="text-xs text-muted-foreground mt-1">
              {channelStats.instagram.received} recibidos · {channelStats.instagram.sent} enviados
            </p>
          </div>
          <div className="flex flex-wrap gap-2" onClick={(e) => e.stopPropagation()}>
            <Button
              size="sm"
              variant="outline"
              onClick={() => openNewMessageModal('instagram')}
            >
              + Cargar msg / media
            </Button>
            <a
              href="https://www.instagram.com/direct/inbox/"
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-md border text-xs font-semibold hover:bg-secondary"
            >
              Direct
              <ExternalLink size={12} />
            </a>
          </div>
        </div>
      </div>

      {/* Configuración rápida de mis cuentas (colapsable) */}
      {showConfig && (
        <form onSubmit={savePersonalChannels} className="panel p-5 mb-5">
          <h2 className="font-semibold text-sm mb-3">Configurar mis cuentas personales</h2>
          <div className="grid sm:grid-cols-2 lg:grid-cols-[1fr_1fr_180px_auto] gap-3 items-end">
            <div>
              <label className="field-label" htmlFor="hub-wa">
                Mi WhatsApp Business
              </label>
              <input
                id="hub-wa"
                className="field"
                value={waInput}
                onChange={(e) => setWaInput(e.target.value)}
                placeholder="+54 9 11 1234-5678"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="hub-ig">
                Mi usuario de Instagram
              </label>
              <input
                id="hub-ig"
                className="field"
                value={igInput}
                onChange={(e) => setIgInput(e.target.value)}
                placeholder="@usuario.300argentina"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="hub-area">
                Mi sector principal
              </label>
              <select
                id="hub-area"
                className="field"
                value={areaInput}
                onChange={(e) => setAreaInput(e.target.value as CrmArea)}
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
            </div>
            <Button type="submit" disabled={saving}>
              {saving ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              Guardar
            </Button>
          </div>
        </form>
      )}

      {/* Sub-barra de fuente en Correo (Gmail) */}
      {channelFilter === 'email' && (
        <div className="panel p-4 mb-4 flex flex-wrap items-center justify-between gap-3 bg-secondary/35">
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant={emailSource === 'crm' ? 'primary' : 'outline'}
              onClick={() => setEmailSource('crm')}
            >
              Historial en CRM ({channelStats.email.total})
            </Button>
            <Button
              size="sm"
              variant={emailSource === 'live_gmail' ? 'primary' : 'outline'}
              onClick={() => void handleLoadLiveGmail()}
              disabled={liveGmailBusy}
            >
              {liveGmailBusy ? (
                <LoaderCircle size={14} className="animate-spin" />
              ) : (
                <RefreshCw size={14} />
              )}
              Mi Gmail en vivo (Recibidos y Enviados)
            </Button>
          </div>

          {emailSource === 'live_gmail' && (
            <div className="flex flex-wrap items-center gap-2">
              <input
                className="field h-8 w-56 text-xs"
                value={liveGmailQuery}
                onChange={(e) => setLiveGmailQuery(e.target.value)}
                placeholder="Buscar en Gmail (ej: franquicia)…"
              />
              <Button
                size="sm"
                variant="outline"
                disabled={liveGmailBusy}
                onClick={() => void handleLoadLiveGmail(liveGmailQuery)}
              >
                Buscar en Gmail
              </Button>
            </div>
          )}
        </div>
      )}

      {/* Filtros de Dirección (Enviados / Recibidos), Tipo (Texto / Imagen / Audio / Otros) y Sector */}
      <div className="panel p-4 mb-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-muted-foreground mr-1">Dirección:</span>
            <Button
              size="sm"
              variant={directionFilter === 'all' ? 'primary' : 'outline'}
              onClick={() => {
                setDirectionFilter('all');
                setPage(0);
              }}
            >
              Todos ({emailSource === 'live_gmail' && channelFilter === 'email' ? liveGmailItems.length : directionCounts.total})
            </Button>
            <Button
              size="sm"
              variant={directionFilter === 'received' ? 'primary' : 'outline'}
              onClick={() => {
                setDirectionFilter('received');
                setPage(0);
              }}
            >
              Recibidos ({emailSource === 'live_gmail' && channelFilter === 'email' ? liveGmailItems.filter((i) => i.direction === 'received').length : directionCounts.received})
            </Button>
            <Button
              size="sm"
              variant={directionFilter === 'sent' ? 'primary' : 'outline'}
              onClick={() => {
                setDirectionFilter('sent');
                setPage(0);
              }}
            >
              Enviados ({emailSource === 'live_gmail' && channelFilter === 'email' ? liveGmailItems.filter((i) => i.direction === 'sent').length : directionCounts.sent})
            </Button>
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs font-semibold text-muted-foreground mr-1">Contenido:</span>
            {(
              [
                ['all', 'Todo'],
                ['text', 'Textos'],
                ['image', 'Imágenes'],
                ['audio', 'Audios'],
                ['other', 'Otros archivos'],
              ] as const
            ).map(([val, label]) => (
              <Button
                key={val}
                size="sm"
                variant={mediaFilter === val ? 'secondary' : 'ghost'}
                onClick={() => {
                  setMediaFilter(val);
                  setPage(0);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </div>

        <div className="grid sm:grid-cols-2 lg:grid-cols-[1fr_180px_auto] gap-3 items-center pt-2 border-t">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              className="field pl-9"
              placeholder="Buscar por marca, inversor, texto, adjunto o cuenta…"
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>

          <select
            className="field"
            aria-label="Filtrar por sector"
            value={sectorFilter}
            onChange={(e) => {
              setSectorFilter(e.target.value as 'all' | CrmArea);
              setPage(0);
            }}
          >
            <option value="all">Todos los sectores</option>
            <option value="formato">Sector: Formato</option>
            <option value="ventas">Sector: Ventas</option>
          </select>

          <label className="flex items-center gap-2 text-xs font-semibold cursor-pointer px-2">
            <input
              type="checkbox"
              className="accent-primary size-4"
              checked={onlyMine}
              onChange={(e) => {
                setOnlyMine(e.target.checked);
                setPage(0);
              }}
            />
            Solo mis mensajes
          </label>
        </div>
      </div>

      {/* Lista de mensajes */}
      {channelFilter === 'email' && emailSource === 'live_gmail' ? (
        <div className="panel">
          {liveGmailBusy ? (
            <div className="p-8 text-center">
              <LoaderCircle size={22} className="animate-spin mx-auto text-primary mb-2" />
              <p className="text-xs text-muted-foreground">Cargando mensajes de tu Gmail…</p>
            </div>
          ) : filteredLiveGmail.length === 0 ? (
            <Empty title="Sin correos para estos filtros">
              <span>Probá cambiando el filtro de dirección/tipo o haciendo clic en «Actualizar» para traer tus correos recientes de Gmail.</span>
            </Empty>
          ) : (
            <div className="divide-y">
              {filteredLiveGmail.map((item) => {
                const alreadySaved = data.messages.find((m) => m.external_id === item.externalId);
                const liveAtts: DisplayAttachment[] = item.attachments.map((att) => ({
                  id: `${item.externalId}_${att.attachmentId}`,
                  fileName: att.fileName,
                  mimeType: att.mimeType,
                  fileSize: att.size,
                  mediaKind: att.mediaKind,
                  gmailMessageId: item.externalId,
                  gmailAttachmentId: att.attachmentId,
                }));

                return (
                  <MessageItemCard
                    key={item.externalId}
                    channel="email"
                    direction={item.direction}
                    occurredAt={item.occurredAt}
                    subject={item.subject}
                    content={item.content}
                    authorLabel={item.direction === 'sent' ? access.email : item.from}
                    senderAccount={item.direction === 'sent' ? `Para: ${item.to}` : undefined}
                    verifiedGmail
                    messageType={computeMessageType(
                      item.attachments.map((a) => ({ mediaKind: a.mediaKind })),
                    )}
                    attachments={liveAtts}
                    actions={
                      <>
                        {item.direction === 'received' && (
                          <Button
                            size="sm"
                            onClick={() =>
                              openBubbleItem(
                                alreadySaved ? `msg:${alreadySaved.id}` : `gmail:${item.externalId}`,
                              )
                            }
                          >
                            <Reply size={14} />
                            Responder
                          </Button>
                        )}
                        {alreadySaved ? (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const target = alreadySaved.brand_id
                                ? `/marcas/${alreadySaved.brand_id}?tab=comunicaciones&channel=email`
                                : alreadySaved.investor_id
                                  ? `/inversores/${alreadySaved.investor_id}?tab=comunicaciones&channel=email`
                                  : '/comunicaciones';
                              navigate(target);
                            }}
                          >
                            Ya en CRM · Ver ficha
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const firstBrand = data.brands[0]?.id ? `b:${data.brands[0].id}` : '';
                              const firstInv = data.investors[0]?.id ? `i:${data.investors[0].id}` : '';
                              setLinkEntity(firstBrand || firstInv);
                              setLinkGmailItem(item);
                            }}
                          >
                            <BookmarkPlus size={14} />
                            Guardar en CRM
                          </Button>
                        )}
                      </>
                    }
                  />
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {(() => {
            const visibleWebhooks = liveWebhookMessages.filter((w) => {
              if (channelFilter !== 'all' && w.channel !== channelFilter) return false;
              if (directionFilter === 'sent') return false;
              const q = search.trim().toLowerCase();
              if (!q) return true;
              return (
                w.senderName.toLowerCase().includes(q) ||
                w.senderAccount.toLowerCase().includes(q) ||
                w.content.toLowerCase().includes(q)
              );
            });
            const visibleLiveGmail = liveInboxEmails.filter((g) => {
              if (channelFilter !== 'all' && channelFilter !== 'email') return false;
              if (directionFilter === 'sent') return false;
              if (data.messages.some((m) => m.external_id === g.externalId)) return false;
              const q = search.trim().toLowerCase();
              if (!q) return true;
              return (
                g.subject.toLowerCase().includes(q) ||
                g.from.toLowerCase().includes(q) ||
                g.content.toLowerCase().includes(q)
              );
            });
            const totalLivePending = visibleWebhooks.length + visibleLiveGmail.length;
            if (totalLivePending === 0) return null;
            return (
              <div className="panel">
                <div className="px-4 py-2.5 border-b bg-secondary/40 flex items-center justify-between gap-2">
                  <span className="text-xs font-bold">
                    Mensajes entrantes en vivo pendientes de asociar a ficha ({totalLivePending})
                  </span>
                  <span className="text-[11px] text-muted-foreground">
                    Los de contactos ya registrados se guardan automáticamente
                  </span>
                </div>
                <div className="divide-y">
                  {visibleWebhooks.map((w) => (
                    <MessageItemCard
                      key={`wh_${w.id}`}
                      channel={w.channel}
                      direction="received"
                      occurredAt={w.occurredAt}
                      content={w.content}
                      authorLabel={w.senderName}
                      senderAccount={w.senderAccount}
                      messageType={w.mediaKind}
                      attachments={w.attachments.map((att, idx) => ({
                        id: `${w.id}_${idx}`,
                        fileName: att.fileName,
                        mimeType: att.mimeType,
                        fileSize: 0,
                        mediaKind: att.mediaKind,
                        externalUrl: att.externalUrl,
                      }))}
                      actions={
                        <>
                          <Button size="sm" onClick={() => openBubbleItem(`wh:${w.id}`)}>
                            <Reply size={14} />
                            Responder / Asociar
                          </Button>
                        </>
                      }
                    />
                  ))}
                  {visibleLiveGmail.map((g) => (
                    <MessageItemCard
                      key={`live_${g.externalId}`}
                      channel="email"
                      direction="received"
                      occurredAt={g.occurredAt}
                      subject={g.subject}
                      content={g.content}
                      authorLabel={g.from}
                      verifiedGmail
                      messageType={computeMessageType(
                        g.attachments.map((a) => ({ mediaKind: a.mediaKind })),
                      )}
                      attachments={g.attachments.map((att) => ({
                        id: `${g.externalId}_${att.attachmentId}`,
                        fileName: att.fileName,
                        mimeType: att.mimeType,
                        fileSize: att.size,
                        mediaKind: att.mediaKind,
                        gmailMessageId: g.externalId,
                        gmailAttachmentId: att.attachmentId,
                      }))}
                      actions={
                        <>
                          <Button size="sm" onClick={() => openBubbleItem(`gmail:${g.externalId}`)}>
                            <Reply size={14} />
                            Responder
                          </Button>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() => {
                              const firstBrand = data.brands[0]?.id ? `b:${data.brands[0].id}` : '';
                              const firstInv = data.investors[0]?.id ? `i:${data.investors[0].id}` : '';
                              setLinkEntity(firstBrand || firstInv);
                              setLinkGmailItem(g);
                            }}
                          >
                            <BookmarkPlus size={14} />
                            Guardar en ficha
                          </Button>
                        </>
                      }
                    />
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="panel">
            {!enrichedMessages.length ? (
              <Empty
                title={`Sin mensajes guardados en ${channelFilter === 'all' ? 'estos canales' : channelNames[channelFilter]}`}
                action={() => openNewMessageModal()}
                actionLabel="Registrar mensaje / multimedia"
              >
                <span>
                  Registrá textos, imágenes, audios o archivos enviados y recibidos, o sincronizá Gmail.
                </span>
              </Empty>
            ) : (
            <div className="divide-y">
              {pageRows.map((m) => {
                const brand = m.brand_id ? data.brands.find((b) => b.id === m.brand_id) : null;
                const investor = m.investor_id
                  ? data.investors.find((i) => i.id === m.investor_id)
                  : null;
                const msgArea: CrmArea = m.area === 'ventas' ? 'ventas' : 'formato';
                const ch = (
                  m.channel === 'whatsapp' || m.channel === 'instagram' ? m.channel : 'email'
                ) as Channel;
                const targetUrl = brand
                  ? `/marcas/${brand.id}?tab=comunicaciones&channel=${ch}`
                  : investor
                    ? `/inversores/${investor.id}?tab=comunicaciones&channel=${ch}`
                    : '/dashboard';
                const attachments = mapStoredAttachments(data.message_attachments, m.id);

                return (
                  <MessageItemCard
                    key={m.id}
                    channel={ch}
                    direction={m.direction === 'received' ? 'received' : 'sent'}
                    area={msgArea}
                    occurredAt={m.occurred_at}
                    subject={m.subject}
                    content={m.content ?? ''}
                    authorLabel={authorName(m.created_by)}
                    senderAccount={m.sender_account}
                    verifiedGmail={Boolean(m.external_id)}
                    messageType={m.message_type}
                    legacyAttachmentName={m.attachment_name}
                    attachments={attachments}
                    entityLinks={
                      <>
                        {brand && (
                          <button
                            type="button"
                            onClick={() =>
                              navigate(`/marcas/${brand.id}?tab=comunicaciones&channel=${ch}`)
                            }
                            className="text-xs font-bold text-primary hover:underline"
                          >
                            Marca: {brand.name}
                          </button>
                        )}
                        {investor && (
                          <button
                            type="button"
                            onClick={() =>
                              navigate(
                                `/inversores/${investor.id}?tab=comunicaciones&channel=${ch}`,
                              )
                            }
                            className="text-xs font-semibold text-primary hover:underline"
                          >
                            Inversor: {investor.name}
                          </button>
                        )}
                      </>
                    }
                    actions={
                      <>
                        {m.direction === 'received' && (
                          <Button
                            size="sm"
                            onClick={() => openBubbleItem(`msg:${m.id}`)}
                          >
                            <Reply size={14} />
                            Responder
                          </Button>
                        )}
                        <Button size="sm" variant="outline" onClick={() => navigate(targetUrl)}>
                          Ver ficha
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Editar mensaje"
                          title="Editar mensaje"
                          onClick={() => openEditMessageModal(m)}
                        >
                          <Pencil size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Eliminar mensaje"
                          title="Eliminar mensaje"
                          onClick={() => setRemovingMsg(m)}
                        >
                          <Trash2 size={15} />
                        </Button>
                      </>
                    }
                  />
                );
              })}
            </div>
          )}
            <Pager page={page} count={enrichedMessages.length} onChange={setPage} />
          </div>
        </div>
      )}

      {/* Modal: Registrar / Editar mensaje con texto, imagen, audio u otro archivo */}
      <Modal
        open={registerOpen !== false}
        onClose={() => {
          if (!busy) {
            setRegisterOpen(false);
            setRegAttachments([]);
          }
        }}
        title={
          registerOpen
            ? 'Editar mensaje del canal'
            : 'Registrar mensaje enviado o recibido en canal'
        }
        description="Guardá textos, capturas/imágenes, notas de voz/audios, videos o documentos en el canal correspondiente."
      >
        <form onSubmit={handleSaveChannelMessage} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="hub-msg-channel">
                Canal *
              </label>
              <select
                id="hub-msg-channel"
                className="field"
                value={regChannel}
                disabled={Boolean(registerOpen)}
                onChange={(e) => setRegChannel(e.target.value as Channel)}
              >
                <option value="whatsapp">WhatsApp Business</option>
                <option value="instagram">Instagram</option>
                <option value="email">Correo electrónico</option>
              </select>
            </div>

            <div>
              <label className="field-label" htmlFor="hub-msg-dir">
                Dirección *
              </label>
              <select
                id="hub-msg-dir"
                name="direction"
                className="field"
                defaultValue={registerOpen ? registerOpen.direction ?? 'sent' : 'received'}
              >
                <option value="received">Recibido</option>
                <option value="sent">Enviado</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="hub-msg-entity">
                Marca o Inversor *
              </label>
              <select
                id="hub-msg-entity"
                className="field"
                value={regEntity}
                onChange={(e) => setRegEntity(e.target.value)}
                required
              >
                <option value="">Seleccioná una ficha…</option>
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
            </div>

            <div>
              <label className="field-label" htmlFor="hub-msg-area">
                Sector *
              </label>
              <select
                id="hub-msg-area"
                name="area"
                className="field"
                defaultValue={
                  registerOpen
                    ? registerOpen.area ?? myChannels.defaultArea
                    : regEntity.startsWith('i:')
                      ? 'ventas'
                      : myChannels.defaultArea
                }
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="hub-msg-account">
                Cuenta / usuario
              </label>
              <input
                id="hub-msg-account"
                name="sender_account"
                className="field"
                defaultValue={
                  registerOpen
                    ? registerOpen.sender_account ?? ''
                    : regChannel === 'email'
                      ? myChannels.email
                      : regChannel === 'whatsapp'
                        ? myChannels.whatsapp
                        : myChannels.instagram
                          ? `@${myChannels.instagram}`
                          : ''
                }
                placeholder="Ej: +54 9 11…, @usuario o email"
              />
            </div>

            <div>
              <label className="field-label" htmlFor="hub-msg-date">
                Fecha y hora
              </label>
              <input
                id="hub-msg-date"
                name="occurred_at"
                type="datetime-local"
                className="field"
                defaultValue={localDateTime(registerOpen ? registerOpen.occurred_at : null)}
              />
            </div>
          </div>

          {regChannel === 'email' && (
            <div>
              <label className="field-label" htmlFor="hub-msg-subject">
                Asunto (opcional)
              </label>
              <input
                id="hub-msg-subject"
                name="subject"
                className="field"
                defaultValue={registerOpen ? registerOpen.subject ?? '' : ''}
              />
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="hub-msg-content">
              Texto del mensaje (opcional si adjuntás imagen, audio o archivo)
            </label>
            <textarea
              id="hub-msg-content"
              name="content"
              className="field h-28"
              defaultValue={registerOpen ? registerOpen.content ?? '' : ''}
              placeholder="Escribí el mensaje enviado o recibido…"
            />
          </div>

          <div>
            <span className="field-label">Imágenes, audios / notas de voz u otros archivos</span>
            <MediaAttachmentPicker
              items={regAttachments}
              onChange={setRegAttachments}
              hint="Subí fotos/capturas, audios de WhatsApp/Instagram, grabá una nota de voz o adjuntá PDFs/videos."
            />
          </div>

          <div>
            <label className="field-label" htmlFor="hub-msg-att">
              Referencia adicional de archivo (opcional)
            </label>
            <input
              id="hub-msg-att"
              name="attachment_name"
              className="field"
              defaultValue={registerOpen ? registerOpen.attachment_name ?? '' : ''}
              placeholder="Ej: audio-reunion.ogg"
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={() => {
                setRegisterOpen(false);
                setRegAttachments([]);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit" disabled={busy}>
              {busy && <LoaderCircle size={15} className="animate-spin" />}
              Guardar mensaje
            </Button>
          </div>
        </form>
      </Modal>

      {/* Modal: Vincular correo de Gmail en vivo a una ficha del CRM */}
      <Modal
        open={!!linkGmailItem}
        onClose={() => !linkingBusy && setLinkGmailItem(null)}
        title="Guardar correo de Gmail en ficha CRM"
        description="Asociá este correo (con sus imágenes, audios y archivos adjuntos) a una Marca o Inversor."
      >
        {linkGmailItem && (
          <form onSubmit={handleConfirmLinkGmail} className="space-y-4">
            <div className="p-3 rounded-lg bg-secondary/40 text-xs space-y-1">
              <p className="font-bold">{linkGmailItem.subject}</p>
              <p className="text-muted-foreground">
                {linkGmailItem.direction === 'sent' ? `Para: ${linkGmailItem.to}` : `De: ${linkGmailItem.from}`}
              </p>
              {linkGmailItem.attachments.length > 0 && (
                <p className="text-primary font-semibold">
                  Incluye {linkGmailItem.attachments.length} adjunto(s):{' '}
                  {linkGmailItem.attachments.map((a) => a.fileName).join(', ')}
                </p>
              )}
            </div>

            <div>
              <label className="field-label" htmlFor="link-entity">
                Ficha de destino *
              </label>
              <select
                id="link-entity"
                className="field"
                value={linkEntity}
                onChange={(e) => setLinkEntity(e.target.value)}
                required
              >
                <option value="">Seleccioná Marca o Inversor…</option>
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
            </div>

            <div>
              <label className="field-label" htmlFor="link-area">
                Sector *
              </label>
              <select
                id="link-area"
                className="field"
                value={linkArea}
                onChange={(e) => setLinkArea(e.target.value as CrmArea)}
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
            </div>

            <div className="flex justify-end gap-2 border-t pt-4">
              <Button
                type="button"
                variant="outline"
                disabled={linkingBusy}
                onClick={() => setLinkGmailItem(null)}
              >
                Cancelar
              </Button>
              <Button type="submit" disabled={linkingBusy}>
                {linkingBusy && <LoaderCircle size={15} className="animate-spin" />}
                Guardar en ficha CRM
              </Button>
            </div>
          </form>
        )}
      </Modal>

      {/* Modal: Enviar correo real por Gmail desde Canales */}
      <Modal
        open={gmailComposeOpen}
        onClose={() => !busy && setGmailComposeOpen(false)}
        title="Enviar correo por Gmail"
        description={`Se enviará desde ${access.email} y quedará registrado en el historial del canal.`}
      >
        <form onSubmit={handlePrepareGmailSend} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="hub-gmail-entity">
                Ficha asociada *
              </label>
              <select
                id="hub-gmail-entity"
                className="field"
                value={gmailEntity}
                onChange={(e) => setGmailEntity(e.target.value)}
                required
              >
                <option value="">Seleccioná Marca o Inversor…</option>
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
            </div>
            <div>
              <label className="field-label" htmlFor="hub-gmail-area">
                Sector *
              </label>
              <select
                id="hub-gmail-area"
                name="area"
                className="field"
                defaultValue={myChannels.defaultArea}
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
            </div>
          </div>

          <div>
            <label className="field-label" htmlFor="hub-gmail-to">
              Para (correo electrónico) *
            </label>
            <input
              id="hub-gmail-to"
              name="to"
              type="email"
              className="field"
              required
              placeholder="contacto@empresa.com"
            />
          </div>

          <div>
            <label className="field-label" htmlFor="hub-gmail-subject">
              Asunto *
            </label>
            <input
              id="hub-gmail-subject"
              name="subject"
              className="field"
              required
              placeholder="300 ARGENTINA · Seguimiento"
            />
          </div>

          <div>
            <label className="field-label" htmlFor="hub-gmail-body">
              Mensaje
            </label>
            <textarea
              id="hub-gmail-body"
              name="body"
              className="field h-28"
              placeholder="Escribí el mensaje..."
            />
          </div>

          <div>
            <span className="field-label">Adjuntar imágenes, audios o archivos (opcional)</span>
            <MediaAttachmentPicker
              items={gmailAttachments}
              onChange={setGmailAttachments}
              allowExternalLink={false}
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setGmailComposeOpen(false);
                setGmailAttachments([]);
              }}
            >
              Cancelar
            </Button>
            <Button type="submit">
              <Send size={15} />
              Revisar y enviar
            </Button>
          </div>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!pendingGmailSend}
        onClose={() => setPendingGmailSend(null)}
        onConfirm={confirmSendGmail}
        title="Confirmar envío de correo por Gmail"
        description={`Se enviará este correo real desde ${access.email} hacia ${pendingGmailSend?.to ?? ''}.`}
        confirmLabel="Enviar correo ahora"
        busy={busy}
      >
        {pendingGmailSend && (
          <div className="bg-secondary rounded-md p-3.5 text-xs space-y-2">
            <p>
              <strong>Para:</strong> {pendingGmailSend.to}
            </p>
            <p>
              <strong>Sector:</strong> {areaNames[pendingGmailSend.area]}
            </p>
            <p>
              <strong>Asunto:</strong> {pendingGmailSend.subject}
            </p>
            {pendingGmailSend.attachments.length > 0 && (
              <p>
                <strong>Adjuntos ({pendingGmailSend.attachments.length}):</strong>{' '}
                {pendingGmailSend.attachments.map((a) => a.fileName).join(', ')}
              </p>
            )}
            <p className="whitespace-pre-wrap border-t pt-2">{pendingGmailSend.body}</p>
          </div>
        )}
      </ConfirmDialog>

      <ConfirmDialog
        open={!!removingMsg}
        onClose={() => setRemovingMsg(null)}
        onConfirm={handleConfirmDelete}
        title="¿Eliminar mensaje del canal?"
        description="Se eliminará el mensaje junto con sus adjuntos y quedará registro en el historial de actividad."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
