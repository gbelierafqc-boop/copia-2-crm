import { useEffect, useMemo, useState, type FormEvent } from 'react';
import {
  Copy,
  ExternalLink,
  Instagram,
  LoaderCircle,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  RefreshCw,
  Reply,
  Send,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  deleteMessageAttachment,
  ensureConversation,
  removeRecord,
  saveMessage,
} from '../../lib/crm/db';
import { fetchGmailMessagesForAddresses, sendGmailEmail } from '../../lib/crm/gmail';
import {
  classifyMediaKind,
  computeMessageType,
  type PendingAttachment,
} from '../../lib/crm/media';
import {
  areaNames,
  belongsTo,
  channelNames,
  generateId,
  safeExternalUrl,
  type Channel,
  type CrmArea,
  type RecordData,
} from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, Modal, Pager } from './Common';
import { MediaAttachmentPicker } from './MediaAttachmentPicker';
import { mapStoredAttachments, MessageItemCard } from './MessageItemCard';

function localDateTime(val?: string | null): string {
  const d = val ? new Date(val) : new Date();
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function Communications({
  kind,
  id,
  entityRecord,
  channel,
  onChannel,
}: {
  kind: 'brands' | 'investors';
  id: string;
  entityRecord: RecordData;
  channel: Channel;
  onChannel: (channel: Channel) => void;
}) {
  const {
    access,
    data,
    gmailToken,
    connectGmail,
    refreshTables,
    authorName,
    myChannels,
    queryArea,
    navigate,
    openBubbleItem,
  } = useCrm();

  const defaultArea: CrmArea =
    queryArea ?? (kind === 'investors' ? 'ventas' : myChannels.defaultArea);

  const [areaFilter, setAreaFilter] = useState<'all' | CrmArea>('all');
  const [directionFilter, setDirectionFilter] = useState<'all' | 'sent' | 'received'>('all');
  const [mediaFilter, setMediaFilter] = useState<'all' | 'text' | 'image' | 'audio' | 'other'>('all');
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<RecordData | null | false>(false);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [gmailAttachments, setGmailAttachments] = useState<PendingAttachment[]>([]);
  const [socialComposeOpen, setSocialComposeOpen] = useState<'whatsapp' | 'instagram' | null>(null);
  const [socialDraft, setSocialDraft] = useState({
    area: defaultArea as CrmArea,
    contact_id: '',
    brand_id: kind === 'brands' ? id : '',
    target: '',
    body: '',
  });
  const [socialAttachments, setSocialAttachments] = useState<PendingAttachment[]>([]);
  const [manualAttachments, setManualAttachments] = useState<PendingAttachment[]>([]);
  const [pendingSend, setPendingSend] = useState<{
    to: string;
    subject: string;
    body: string;
    contact_id: string | null;
    area: CrmArea;
    linkedBrandId: string | null;
    attachments: PendingAttachment[];
  } | null>(null);
  const [syncArea, setSyncArea] = useState<CrmArea>(defaultArea);
  const [syncing, setSyncing] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setSyncArea(defaultArea);
  }, [defaultArea, id]);

  const entityContacts = useMemo(
    () => data.contacts.filter((c) => belongsTo(c, kind, id)),
    [data.contacts, kind, id],
  );

  // When inside an investor card, allow tagging any linked brand so the brand sees the Ventas history too
  const linkedBrandsForInvestor = useMemo(() => {
    if (kind !== 'investors') return [];
    const linkedIds = new Set(
      data.brand_investors.filter((l) => l.investor_id === id).map((l) => l.brand_id),
    );
    return data.brands.filter((b) => linkedIds.has(b.id));
  }, [kind, id, data.brand_investors, data.brands]);

  const allChannelMessages = useMemo(() => {
    return data.messages
      .filter((m) => belongsTo(m, kind, id) && m.channel === channel)
      .sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
  }, [data.messages, kind, id, channel]);

  const formatoCount = useMemo(
    () => allChannelMessages.filter((m) => (m.area ?? 'formato') === 'formato').length,
    [allChannelMessages],
  );

  const ventasCount = useMemo(
    () => allChannelMessages.filter((m) => m.area === 'ventas').length,
    [allChannelMessages],
  );

  const sentCount = useMemo(
    () => allChannelMessages.filter((m) => m.direction === 'sent').length,
    [allChannelMessages],
  );

  const receivedCount = useMemo(
    () => allChannelMessages.filter((m) => m.direction === 'received').length,
    [allChannelMessages],
  );

  const channelMessages = useMemo(() => {
    return allChannelMessages.filter((m) => {
      if (areaFilter !== 'all' && (m.area ?? 'formato') !== areaFilter) return false;
      if (directionFilter !== 'all' && m.direction !== directionFilter) return false;
      if (mediaFilter !== 'all') {
        const atts = data.message_attachments.filter((a) => a.message_id === m.id);
        const msgType = m.message_type || (atts.length ? 'mixed' : m.attachment_name ? 'file' : 'text');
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
  }, [allChannelMessages, areaFilter, directionFilter, mediaFilter, data.message_attachments]);

  const pageRows = channelMessages.slice(page * 50, page * 50 + 50);

  const entityEmail = String(entityRecord.details?.email ?? '').trim();
  const defaultToEmail = entityEmail || entityContacts.find((c) => c.email)?.email || '';

  const whatsappDigits = String(
    entityRecord.details?.whatsapp ?? entityRecord.details?.phone ?? '',
  ).replace(/\D/g, '');
  const whatsappUrl = whatsappDigits ? `https://wa.me/${whatsappDigits}` : 'https://web.whatsapp.com';
  const igHandle = String(entityRecord.details?.instagram ?? '')
    .trim()
    .replace(/^@/, '');
  const igUrl = igHandle
    ? safeExternalUrl(`https://instagram.com/${igHandle}`)
    : 'https://www.instagram.com/direct/inbox/';

  function mySenderLabel(ch: Channel): string {
    if (ch === 'email') return myChannels.email;
    if (ch === 'whatsapp') return myChannels.whatsapp || access.email;
    return myChannels.instagram ? `@${myChannels.instagram}` : access.email;
  }

  async function handleSyncGmail() {
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }

    const addresses = [
      entityEmail,
      ...entityContacts.map((c) => c.email ?? ''),
    ].filter((a) => a.includes('@'));

    if (addresses.length === 0) {
      toast.error('Agregá un correo electrónico en la ficha o en Contactos para sincronizar.');
      return;
    }

    setSyncing(true);
    try {
      const fetched = await fetchGmailMessagesForAddresses(token, addresses, access.email, 15);
      if (fetched.length === 0) {
        toast.info('No se encontraron correos recientes en Gmail para esta ficha.');
        return;
      }

      const convId = await ensureConversation(access, kind, id, 'email');
      const existingExtIds = new Set(
        data.messages
          .filter((m) => belongsTo(m, kind, id) && m.external_id)
          .map((m) => m.external_id),
      );

      let importedCount = 0;
      for (const msg of fetched) {
        if (existingExtIds.has(msg.externalId)) continue;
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
          brand_id: kind === 'brands' ? id : null,
          investor_id: kind === 'investors' ? id : null,
          channel: 'email',
          contact_id: null,
          direction: msg.direction,
          subject: msg.subject,
          content: msg.content,
          external_id: msg.externalId,
          occurred_at: msg.occurredAt,
          attachment_name: gmailAtts.map((a) => a.fileName).join(', ') || null,
          attachments: gmailAtts,
          message_type: computeMessageType(gmailAtts),
          area: syncArea,
          sender_account: msg.direction === 'sent' ? access.email : msg.from.slice(0, 200),
        });
        importedCount++;
      }

      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      toast.success(
        importedCount > 0
          ? `Se sincronizaron ${importedCount} correo(s) en el sector ${areaNames[syncArea]}.`
          : 'El historial ya está al día con Gmail.',
      );
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        toast.error('La autorización de Gmail venció. Volvé a conectar Gmail.');
        await connectGmail();
      } else {
        toast.error(err instanceof Error ? err.message : 'No se pudo sincronizar Gmail.');
      }
    } finally {
      setSyncing(false);
    }
  }

  function handlePrepareGmailSend(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const f = new FormData(e.currentTarget);
    const to = String(f.get('to') ?? '').trim();
    const subject = String(f.get('subject') ?? '').trim();
    const body = String(f.get('body') ?? '').trim();
    const contact_id = String(f.get('contact_id') ?? '').trim() || null;
    const area = (String(f.get('area') ?? defaultArea) === 'ventas'
      ? 'ventas'
      : 'formato') as CrmArea;
    const linkedBrandId =
      kind === 'brands' ? id : String(f.get('linked_brand_id') ?? '').trim() || null;

    if (!to || !to.includes('@')) {
      toast.error('Indicá un correo electrónico de destino válido.');
      return;
    }
    if (!subject || (!body && gmailAttachments.length === 0)) {
      toast.error('Completá el asunto y el mensaje (o adjuntá un archivo).');
      return;
    }
    setPendingSend({
      to,
      subject,
      body: body || 'Adjunto archivo(s).',
      contact_id,
      area,
      linkedBrandId,
      attachments: gmailAttachments,
    });
  }

  async function confirmSendGmail() {
    if (!pendingSend) return;
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return;
    }

    setBusy(true);
    try {
      const mimeAttachments = pendingSend.attachments
        .filter((a) => a.dataUrl)
        .map((a) => ({
          fileName: a.fileName,
          mimeType: a.mimeType,
          dataUrl: a.dataUrl!,
        }));

      const { externalId } = await sendGmailEmail(token, {
        to: pendingSend.to,
        subject: pendingSend.subject,
        body: pendingSend.body,
        attachments: mimeAttachments,
      });

      const convId = await ensureConversation(access, kind, id, 'email');
      await saveMessage(access, null, {
        conversation_id: convId,
        brand_id: kind === 'brands' ? id : pendingSend.linkedBrandId,
        investor_id: kind === 'investors' ? id : null,
        channel: 'email',
        contact_id: pendingSend.contact_id,
        direction: 'sent',
        subject: pendingSend.subject,
        content: pendingSend.body,
        external_id: externalId,
        occurred_at: new Date().toISOString(),
        attachments: pendingSend.attachments,
        area: pendingSend.area,
        sender_account: access.email,
      });

      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      setPendingSend(null);
      setGmailAttachments([]);
      setComposeOpen(false);
      toast.success('Correo enviado por Gmail y guardado en el historial.');
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        toast.error('La autorización de Gmail venció. Reconectá Gmail e intentá nuevamente.');
        await connectGmail();
      } else {
        toast.error(err instanceof Error ? err.message : 'No se pudo enviar el correo.');
      }
    } finally {
      setBusy(false);
    }
  }

  function openSocialComposer(mode: 'whatsapp' | 'instagram') {
    setSocialDraft({
      area: defaultArea,
      contact_id: '',
      brand_id: kind === 'brands' ? id : linkedBrandsForInvestor[0]?.id ?? '',
      target: mode === 'whatsapp' ? whatsappDigits : igHandle,
      body: '',
    });
    setSocialAttachments([]);
    setSocialComposeOpen(mode);
  }

  async function saveSocialMessageAndTrack(copyTextFirst: boolean) {
    if (!socialComposeOpen) return;
    const text = socialDraft.body.trim();
    if (!text && socialAttachments.length === 0) {
      toast.error('Escribí un mensaje o adjuntá una imagen, audio o archivo.');
      return;
    }
    if (copyTextFirst && text && navigator.clipboard) {
      await navigator.clipboard.writeText(text).catch(() => undefined);
    }
    setBusy(true);
    try {
      const convId = await ensureConversation(access, kind, id, socialComposeOpen);
      await saveMessage(access, null, {
        conversation_id: convId,
        brand_id: kind === 'brands' ? id : socialDraft.brand_id || null,
        investor_id: kind === 'investors' ? id : null,
        channel: socialComposeOpen,
        contact_id: socialDraft.contact_id || null,
        direction: 'sent',
        subject: '',
        content: text,
        occurred_at: new Date().toISOString(),
        attachments: socialAttachments,
        area: socialDraft.area,
        sender_account: mySenderLabel(socialComposeOpen),
      });
      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      setSocialComposeOpen(null);
      setSocialAttachments([]);
      toast.success(
        copyTextFirst
          ? 'Mensaje copiado y registrado en el historial.'
          : 'Mensaje registrado en el historial.',
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo registrar el mensaje.');
    } finally {
      setBusy(false);
    }
  }

  async function submitManualMessage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const current = editing || null;
      const convId =
        current?.conversation_id ?? (await ensureConversation(access, kind, id, channel));
      const rawOccurred = String(f.get('occurred_at') ?? '');
      const area = (String(f.get('area') ?? defaultArea) === 'ventas'
        ? 'ventas'
        : 'formato') as CrmArea;
      const senderAccount = String(f.get('sender_account') ?? mySenderLabel(channel)).trim();
      const linkedBrandId =
        kind === 'brands' ? id : String(f.get('linked_brand_id') ?? '').trim() || null;

      const existingCount = current
        ? data.message_attachments.filter((a) => a.message_id === current.id).length
        : 0;

      await saveMessage(access, current?.id ?? null, {
        conversation_id: convId,
        brand_id: linkedBrandId,
        investor_id: kind === 'investors' ? id : current?.investor_id ?? null,
        channel,
        contact_id: String(f.get('contact_id') ?? '').trim() || null,
        direction: (String(f.get('direction') ?? 'sent') === 'received'
          ? 'received'
          : 'sent') as 'sent' | 'received',
        subject: String(f.get('subject') ?? '').trim(),
        content: String(f.get('content') ?? '').trim(),
        occurred_at: rawOccurred ? new Date(rawOccurred).toISOString() : new Date().toISOString(),
        attachment_name: String(f.get('attachment_name') ?? '').trim() || null,
        attachments: manualAttachments,
        existing_attachment_count: existingCount,
        area,
        sender_account: senderAccount || mySenderLabel(channel),
      });

      await refreshTables(['conversations', 'messages', 'message_attachments', 'audit_logs']);
      setManualAttachments([]);
      setEditing(false);
      toast.success('Mensaje registrado en el historial.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el mensaje.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmDeleteMessage() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, 'messages', removing.id);
      await refreshTables(['messages', 'message_attachments', 'audit_logs']);
      setRemoving(null);
      toast.success('Mensaje eliminado.');
    } catch {
      toast.error('No se pudo eliminar el mensaje.');
    } finally {
      setBusy(false);
    }
  }

  const channels: Array<{ id: Channel; label: string; icon: typeof Mail }> = [
    { id: 'email', label: 'Correo electrónico', icon: Mail },
    { id: 'instagram', label: 'Instagram', icon: Instagram },
    { id: 'whatsapp', label: 'WhatsApp Business', icon: MessageCircle },
  ];

  const isGmail = channel === 'email';
  const waTargetDigits = socialDraft.target.replace(/\D/g, '');
  const waLaunchUrl = waTargetDigits
    ? `https://wa.me/${waTargetDigits}?text=${encodeURIComponent(socialDraft.body.trim())}`
    : `https://web.whatsapp.com/send?text=${encodeURIComponent(socialDraft.body.trim())}`;
  const igTargetClean = socialDraft.target.trim().replace(/^@/, '');
  const igLaunchUrl = igTargetClean
    ? safeExternalUrl(`https://ig.me/m/${igTargetClean}`) ?? 'https://www.instagram.com/direct/inbox/'
    : 'https://www.instagram.com/direct/inbox/';

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap gap-2">
          {channels.map((ch) => (
            <Button
              key={ch.id}
              variant={channel === ch.id ? 'primary' : 'outline'}
              size="sm"
              onClick={() => {
                onChannel(ch.id);
                setPage(0);
              }}
            >
              <ch.icon size={15} />
              {ch.label}
            </Button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isGmail ? (
            <span className="badge" data-tone={gmailToken ? 'success' : 'warning'}>
              <span className="size-1.5 rounded-full bg-current" />
              {gmailToken ? `Gmail: ${myChannels.email}` : `Gmail pendiente (${myChannels.email})`}
            </span>
          ) : channel === 'whatsapp' ? (
            <span className="badge" data-tone={myChannels.whatsapp ? 'success' : 'warning'}>
              <span className="size-1.5 rounded-full bg-current" />
              {myChannels.whatsapp
                ? `Tu WhatsApp: ${myChannels.whatsapp}`
                : 'Configurá tu WhatsApp en Mis canales'}
            </span>
          ) : (
            <span className="badge" data-tone={myChannels.instagram ? 'success' : 'warning'}>
              <span className="size-1.5 rounded-full bg-current" />
              {myChannels.instagram
                ? `Tu Instagram: @${myChannels.instagram}`
                : 'Configurá tu Instagram en Mis canales'}
            </span>
          )}
        </div>
      </div>

      {/* Filtros unificados: Sector + Dirección (Enviados / Recibidos) + Tipo de contenido */}
      <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-muted-foreground">Sector:</span>
          <Button
            size="sm"
            variant={areaFilter === 'all' ? 'secondary' : 'ghost'}
            onClick={() => {
              setAreaFilter('all');
              setPage(0);
            }}
          >
            Todos ({allChannelMessages.length})
          </Button>
          <Button
            size="sm"
            variant={areaFilter === 'formato' ? 'secondary' : 'ghost'}
            onClick={() => {
              setAreaFilter('formato');
              setPage(0);
            }}
          >
            Formato ({formatoCount})
          </Button>
          <Button
            size="sm"
            variant={areaFilter === 'ventas' ? 'secondary' : 'ghost'}
            onClick={() => {
              setAreaFilter('ventas');
              setPage(0);
            }}
          >
            Ventas ({ventasCount})
          </Button>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Button
            size="sm"
            variant={directionFilter === 'all' ? 'secondary' : 'ghost'}
            onClick={() => {
              setDirectionFilter('all');
              setPage(0);
            }}
          >
            Todos ({allChannelMessages.length})
          </Button>
          <Button
            size="sm"
            variant={directionFilter === 'received' ? 'secondary' : 'ghost'}
            onClick={() => {
              setDirectionFilter('received');
              setPage(0);
            }}
          >
            Recibidos ({receivedCount})
          </Button>
          <Button
            size="sm"
            variant={directionFilter === 'sent' ? 'secondary' : 'ghost'}
            onClick={() => {
              setDirectionFilter('sent');
              setPage(0);
            }}
          >
            Enviados ({sentCount})
          </Button>

          <select
            aria-label="Filtrar por tipo de mensaje"
            className="field h-8 w-auto text-xs"
            value={mediaFilter}
            onChange={(e) => {
              setMediaFilter(e.target.value as 'all' | 'text' | 'image' | 'audio' | 'other');
              setPage(0);
            }}
          >
            <option value="all">Todo tipo (Texto y media)</option>
            <option value="text">Solo texto</option>
            <option value="image">Con imágenes</option>
            <option value="audio">Con audios</option>
            <option value="other">Otros archivos / videos</option>
          </select>
        </div>

        {!isGmail && ((channel === 'whatsapp' && !myChannels.whatsapp) || (channel === 'instagram' && !myChannels.instagram)) && (
          <button
            type="button"
            onClick={() => navigate('/comunicaciones')}
            className="text-xs text-primary font-semibold hover:underline"
          >
            Configurar mi {channel === 'whatsapp' ? 'WhatsApp Business' : 'Instagram'} →
          </button>
        )}
      </div>

      <div className="panel p-4 mb-4 flex flex-wrap items-center justify-between gap-3 bg-secondary/40">
        <div className="text-xs text-muted-foreground max-w-xl">
          {isGmail ? (
            gmailToken ? (
              <span>
                Operando desde tu correo <strong>{access.email}</strong>. Todo lo hablado queda
                guardado en esta ficha con indicación de sector (Formato o Ventas).
              </span>
            ) : (
              <span>
                Conectá tu cuenta <strong>{access.email}</strong> para leer y enviar correos reales, o
                registrá intercambios manualmente.
              </span>
            )
          ) : channel === 'whatsapp' ? (
            <span>
              Redirección directa con tu sesión de WhatsApp Business (
              <strong>{myChannels.whatsapp || 'número pendiente en Mis canales'}</strong>) y registro
              simultáneo en el historial por sector.
            </span>
          ) : (
            <span>
              Acceso directo a Instagram Direct desde tu cuenta (
              <strong>
                {myChannels.instagram ? `@${myChannels.instagram}` : 'usuario pendiente en Mis canales'}
              </strong>
              ) y registro de mensajes por sector.
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {isGmail && (
            <>
              <select
                aria-label="Sector para sincronización de Gmail"
                className="field h-8 w-auto text-xs"
                value={syncArea}
                onChange={(e) => setSyncArea(e.target.value as CrmArea)}
              >
                <option value="formato">Etiquetar: Formato</option>
                <option value="ventas">Etiquetar: Ventas</option>
              </select>
              <Button
                variant="outline"
                size="sm"
                onClick={handleSyncGmail}
                disabled={syncing}
              >
                {syncing ? (
                  <LoaderCircle size={15} className="animate-spin" />
                ) : (
                  <RefreshCw size={15} />
                )}
                {gmailToken ? 'Sincronizar Gmail' : 'Conectar y sincronizar'}
              </Button>
              <Button size="sm" onClick={() => setComposeOpen(true)}>
                <Send size={15} />
                Enviar por Gmail
              </Button>
            </>
          )}

          {channel === 'whatsapp' && (
            <>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border bg-card text-xs font-semibold hover:bg-secondary"
              >
                Abrir WhatsApp
                <ExternalLink size={13} />
              </a>
              <Button size="sm" onClick={() => openSocialComposer('whatsapp')}>
                <Send size={15} />
                Escribir y registrar
              </Button>
            </>
          )}

          {channel === 'instagram' && (
            <>
              <a
                href={igUrl ?? 'https://www.instagram.com/direct/inbox/'}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 h-8 px-3 rounded-md border bg-card text-xs font-semibold hover:bg-secondary"
              >
                Abrir Instagram
                <ExternalLink size={13} />
              </a>
              <Button size="sm" onClick={() => openSocialComposer('instagram')}>
                <Send size={15} />
                Redactar y registrar
              </Button>
            </>
          )}

          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setManualAttachments([]);
              setEditing(null);
            }}
          >
            <Plus size={15} />
            Registrar manual
          </Button>
        </div>
      </div>

      <div className="panel">
        {!channelMessages.length ? (
          <Empty title={`Sin mensajes en ${channelNames[channel]}`}>
            <span>
              {isGmail
                ? 'Sincronizá tu bandeja de Gmail o registrá el primer mensaje.'
                : 'Usá el botón para escribir y abrir tu canal, o registrá manualmente lo conversado.'}
            </span>
          </Empty>
        ) : (
          <div className="divide-y">
            {pageRows.map((m) => {
              const contact = entityContacts.find((c) => c.id === m.contact_id);
              const msgArea: CrmArea = m.area === 'ventas' ? 'ventas' : 'formato';
              const linkedInvestor =
                kind === 'brands' && m.investor_id
                  ? data.investors.find((inv) => inv.id === m.investor_id)
                  : null;
              const linkedBrand =
                kind === 'investors' && m.brand_id
                  ? data.brands.find((b) => b.id === m.brand_id)
                  : null;
              const attachments = mapStoredAttachments(data.message_attachments, m.id);

              return (
                <MessageItemCard
                  key={m.id}
                  channel={channel}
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
                  contactName={contact?.name ?? null}
                  entityLinks={
                    (linkedInvestor || linkedBrand) && (
                      <>
                        {linkedInvestor && (
                          <button
                            type="button"
                            onClick={() => navigate(`/inversores/${linkedInvestor.id}`)}
                            className="text-xs text-primary font-semibold hover:underline"
                          >
                            Conversación de Ventas con inversor: {linkedInvestor.name}
                          </button>
                        )}
                        {linkedBrand && (
                          <button
                            type="button"
                            onClick={() => navigate(`/marcas/${linkedBrand.id}?area=ventas`)}
                            className="text-xs text-primary font-semibold hover:underline"
                          >
                            Marca tratada: {linkedBrand.name}
                          </button>
                        )}
                      </>
                    )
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
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Editar registro"
                        aria-label="Editar mensaje"
                        onClick={() => {
                          setManualAttachments([]);
                          setEditing(m);
                        }}
                      >
                        <Pencil size={15} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Eliminar mensaje"
                        aria-label="Eliminar mensaje"
                        onClick={() => setRemoving(m)}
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
        <Pager page={page} count={channelMessages.length} onChange={setPage} />
      </div>

      {/* Compose real Gmail message */}
      <Modal
        open={composeOpen}
        onClose={() => !busy && setComposeOpen(false)}
        title="Enviar correo por Gmail"
        description={`Se enviará desde tu cuenta conectada (${access.email}) y quedará guardado en la ficha.`}
      >
        <form onSubmit={handlePrepareGmailSend} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="gmail-area">
                Sector que realiza la gestión *
              </label>
              <select
                id="gmail-area"
                name="area"
                className="field"
                defaultValue={defaultArea}
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="gmail-to">
                Para (correo electrónico) *
              </label>
              <input
                id="gmail-to"
                name="to"
                type="email"
                className="field"
                required
                defaultValue={defaultToEmail}
                placeholder="contacto@marca.com"
              />
            </div>
          </div>

          {kind === 'investors' && linkedBrandsForInvestor.length > 0 && (
            <div>
              <label className="field-label" htmlFor="gmail-linked-brand">
                Asociar también al historial de la marca (opcional)
              </label>
              <select
                id="gmail-linked-brand"
                name="linked_brand_id"
                className="field"
                defaultValue={linkedBrandsForInvestor[0]?.id ?? ''}
              >
                <option value="">Solo ficha del inversor</option>
                {linkedBrandsForInvestor.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {entityContacts.length > 0 && (
            <div>
              <label className="field-label" htmlFor="gmail-contact">
                Contacto asociado (opcional)
              </label>
              <select id="gmail-contact" name="contact_id" className="field" defaultValue="">
                <option value="">Sin especificar</option>
                {entityContacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} {c.email ? `(${c.email})` : ''}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="gmail-subject">
              Asunto *
            </label>
            <input
              id="gmail-subject"
              name="subject"
              className="field"
              required
              placeholder={`300 ARGENTINA · Seguimiento ${entityRecord.name ?? ''}`}
            />
          </div>

          <div>
            <label className="field-label" htmlFor="gmail-body">
              Mensaje *
            </label>
            <textarea
              id="gmail-body"
              name="body"
              className="field h-32"
              placeholder="Escribí el cuerpo del correo..."
            />
          </div>

          <div>
            <span className="field-label">Adjuntar imágenes, audios o archivos (opcional)</span>
            <MediaAttachmentPicker
              items={gmailAttachments}
              onChange={setGmailAttachments}
              allowExternalLink={false}
              hint="Los adjuntos cargados se enviarán dentro del correo de Gmail y quedarán guardados en el historial."
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setComposeOpen(false);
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

      {/* Compose WhatsApp / Instagram with direct user-account launch + CRM recording */}
      <Modal
        open={socialComposeOpen !== null}
        onClose={() => !busy && setSocialComposeOpen(null)}
        title={
          socialComposeOpen === 'whatsapp'
            ? 'Enviar por WhatsApp Business y registrar'
            : 'Redactar mensaje de Instagram y registrar'
        }
        description={
          socialComposeOpen === 'whatsapp'
            ? `Se abrirá WhatsApp Web / App desde tu sesión (${myChannels.whatsapp || access.displayName}) y quedará guardado en el CRM.`
            : `Se copiará el texto al portapapeles para pegarlo desde tu Instagram (${myChannels.instagram ? '@' + myChannels.instagram : access.displayName}) y quedará guardado en el CRM.`
        }
      >
        {socialComposeOpen && (
          <div className="space-y-4">
            <div className="grid sm:grid-cols-2 gap-4">
              <div>
                <label className="field-label" htmlFor="soc-area">
                  Sector *
                </label>
                <select
                  id="soc-area"
                  className="field"
                  value={socialDraft.area}
                  onChange={(e) =>
                    setSocialDraft((s) => ({ ...s, area: e.target.value as CrmArea }))
                  }
                >
                  <option value="formato">Formato</option>
                  <option value="ventas">Ventas</option>
                </select>
              </div>
              <div>
                <label className="field-label" htmlFor="soc-target">
                  {socialComposeOpen === 'whatsapp' ? 'WhatsApp de destino' : 'Usuario de Instagram'}
                </label>
                <input
                  id="soc-target"
                  className="field"
                  value={socialDraft.target}
                  onChange={(e) => setSocialDraft((s) => ({ ...s, target: e.target.value }))}
                  placeholder={socialComposeOpen === 'whatsapp' ? '54911...' : '@marca'}
                />
              </div>
            </div>

            {kind === 'investors' && linkedBrandsForInvestor.length > 0 && (
              <div>
                <label className="field-label" htmlFor="soc-brand">
                  Asociar también al historial de la marca (opcional)
                </label>
                <select
                  id="soc-brand"
                  className="field"
                  value={socialDraft.brand_id}
                  onChange={(e) => setSocialDraft((s) => ({ ...s, brand_id: e.target.value }))}
                >
                  <option value="">Solo ficha del inversor</option>
                  {linkedBrandsForInvestor.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {entityContacts.length > 0 && (
              <div>
                <label className="field-label" htmlFor="soc-contact">
                  Contacto involucrado (opcional)
                </label>
                <select
                  id="soc-contact"
                  className="field"
                  value={socialDraft.contact_id}
                  onChange={(e) => setSocialDraft((s) => ({ ...s, contact_id: e.target.value }))}
                >
                  <option value="">Sin especificar</option>
                  {entityContacts.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="field-label" htmlFor="soc-body">
                Mensaje (texto o nota de contexto)
              </label>
              <textarea
                id="soc-body"
                className="field h-28"
                value={socialDraft.body}
                onChange={(e) => setSocialDraft((s) => ({ ...s, body: e.target.value }))}
                placeholder="Escribí el mensaje para enviar y registrar..."
              />
            </div>

            <div>
              <span className="field-label">Adjuntar imagen, audio / nota de voz o archivo</span>
              <MediaAttachmentPicker
                items={socialAttachments}
                onChange={setSocialAttachments}
                hint="Si enviás imágenes, audios o PDFs desde WhatsApp/Instagram, subilos o grabá el audio acá para que todo el equipo pueda verlos o escucharlos."
              />
            </div>

            <div className="flex flex-wrap justify-end gap-2 border-t pt-4">
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  setSocialComposeOpen(null);
                  setSocialAttachments([]);
                }}
                disabled={busy}
              >
                Cancelar
              </Button>
              <Button
                type="button"
                variant="outline"
                disabled={busy || (!socialDraft.body.trim() && socialAttachments.length === 0)}
                onClick={() => void saveSocialMessageAndTrack(false)}
              >
                Solo registrar en CRM
              </Button>
              {(socialDraft.body.trim() || socialAttachments.length > 0) && (
                <a
                  href={socialComposeOpen === 'whatsapp' ? waLaunchUrl : igLaunchUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  onClick={() => void saveSocialMessageAndTrack(socialComposeOpen === 'instagram')}
                  className="inline-flex items-center justify-center gap-2 h-10 px-4 rounded-md bg-primary text-primary-foreground text-sm font-semibold hover:opacity-90"
                >
                  {socialComposeOpen === 'whatsapp' ? (
                    <>
                      <ExternalLink size={15} />
                      Abrir WhatsApp y guardar
                    </>
                  ) : (
                    <>
                      <Copy size={15} />
                      Copiar, abrir Instagram y guardar
                    </>
                  )}
                </a>
              )}
            </div>
          </div>
        )}
      </Modal>

      {/* Mandatory user confirmation before sending real Gmail */}
      <ConfirmDialog
        open={!!pendingSend}
        onClose={() => setPendingSend(null)}
        onConfirm={confirmSendGmail}
        title="Confirmar envío de correo por Gmail"
        description={`Se enviará este correo real desde ${access.email} hacia ${pendingSend?.to ?? ''} (Sector: ${pendingSend ? areaNames[pendingSend.area] : ''}).`}
        confirmLabel="Enviar correo ahora"
        busy={busy}
      >
        {pendingSend && (
          <div className="bg-secondary rounded-md p-3.5 text-xs space-y-2">
            <p>
              <strong>Para:</strong> {pendingSend.to}
            </p>
            <p>
              <strong>Sector:</strong> {areaNames[pendingSend.area]}
            </p>
            <p>
              <strong>Asunto:</strong> {pendingSend.subject}
            </p>
            {pendingSend.attachments.length > 0 && (
              <p>
                <strong>Adjuntos ({pendingSend.attachments.length}):</strong>{' '}
                {pendingSend.attachments.map((a) => a.fileName).join(', ')}
              </p>
            )}
            <p className="whitespace-pre-wrap border-t pt-2">{pendingSend.body}</p>
          </div>
        )}
      </ConfirmDialog>

      {/* Manual message registration modal */}
      <Modal
        open={editing !== false}
        onClose={() => !busy && setEditing(false)}
        title={
          editing
            ? `Editar mensaje de ${channelNames[channel]}`
            : `Registrar mensaje manual · ${channelNames[channel]}`
        }
        description="Guardá manualmente un intercambio enviado o recibido indicando el sector y tu cuenta."
      >
        <form onSubmit={submitManualMessage} className="space-y-4">
          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="msg-area">
                Sector que realizó la gestión
              </label>
              <select
                id="msg-area"
                name="area"
                className="field"
                defaultValue={editing ? editing.area ?? defaultArea : defaultArea}
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="msg-account">
                Cuenta / canal del usuario
              </label>
              <input
                id="msg-account"
                name="sender_account"
                className="field"
                defaultValue={editing ? editing.sender_account ?? mySenderLabel(channel) : mySenderLabel(channel)}
                placeholder="Ej: tu mail, WhatsApp o @instagram"
              />
            </div>
          </div>

          <div className="grid sm:grid-cols-2 gap-4">
            <div>
              <label className="field-label" htmlFor="msg-dir">
                Dirección
              </label>
              <select
                id="msg-dir"
                name="direction"
                className="field"
                defaultValue={editing ? editing.direction ?? 'sent' : 'sent'}
              >
                <option value="sent">Enviado</option>
                <option value="received">Recibido</option>
              </select>
            </div>
            <div>
              <label className="field-label" htmlFor="msg-date">
                Fecha y hora
              </label>
              <input
                id="msg-date"
                name="occurred_at"
                type="datetime-local"
                className="field"
                defaultValue={localDateTime(editing ? editing.occurred_at : null)}
              />
            </div>
          </div>

          {kind === 'investors' && linkedBrandsForInvestor.length > 0 && (
            <div>
              <label className="field-label" htmlFor="msg-brand">
                Asociar también a marca (opcional)
              </label>
              <select
                id="msg-brand"
                name="linked_brand_id"
                className="field"
                defaultValue={editing ? editing.brand_id ?? '' : ''}
              >
                <option value="">Solo ficha del inversor</option>
                {linkedBrandsForInvestor.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {entityContacts.length > 0 && (
            <div>
              <label className="field-label" htmlFor="msg-contact">
                Contacto involucrado
              </label>
              <select
                id="msg-contact"
                name="contact_id"
                className="field"
                defaultValue={editing ? editing.contact_id ?? '' : ''}
              >
                <option value="">Sin especificar</option>
                {entityContacts.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {channel === 'email' && (
            <div>
              <label className="field-label" htmlFor="msg-subject">
                Asunto (opcional)
              </label>
              <input
                id="msg-subject"
                name="subject"
                className="field"
                defaultValue={editing ? editing.subject ?? '' : ''}
              />
            </div>
          )}

          <div>
            <label className="field-label" htmlFor="msg-content">
              Contenido del mensaje (opcional si adjuntás archivos)
            </label>
            <textarea
              id="msg-content"
              name="content"
              className="field h-28"
              defaultValue={editing ? editing.content ?? '' : ''}
              placeholder="Escribí el texto enviado o recibido…"
            />
          </div>

          {editing &&
            data.message_attachments.filter((a) => a.message_id === editing.id).length > 0 && (
              <div>
                <span className="field-label">Adjuntos ya guardados</span>
                <div className="space-y-1.5">
                  {data.message_attachments
                    .filter((a) => a.message_id === editing.id)
                    .map((att) => (
                      <div
                        key={att.id}
                        className="flex items-center justify-between gap-2 px-3 py-1.5 rounded border bg-secondary/40 text-xs"
                      >
                        <span className="truncate font-medium">{att.file_name}</span>
                        <button
                          type="button"
                          className="text-destructive font-semibold hover:underline"
                          onClick={async () => {
                            try {
                              await deleteMessageAttachment(access, att.id);
                              await refreshTables(['message_attachments']);
                              toast.success('Adjunto quitado.');
                            } catch {
                              toast.error('No se pudo quitar el adjunto.');
                            }
                          }}
                        >
                          Quitar
                        </button>
                      </div>
                    ))}
                </div>
              </div>
            )}

          <div>
            <span className="field-label">Imágenes, audios / notas de voz u otros archivos</span>
            <MediaAttachmentPicker
              items={manualAttachments}
              onChange={setManualAttachments}
              hint="Podés subir capturas/fotos, audios recibidos o enviados de WhatsApp/Instagram, grabarlos en el momento, o adjuntar PDFs."
            />
          </div>

          <div>
            <label className="field-label" htmlFor="msg-att">
              Nota o nombre de referencia adicional (opcional)
            </label>
            <input
              id="msg-att"
              name="attachment_name"
              className="field"
              placeholder="Ej: presentacion-franquicia-2026.pdf"
              defaultValue={editing ? editing.attachment_name ?? '' : ''}
            />
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              onClick={() => {
                setEditing(false);
                setManualAttachments([]);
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

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={confirmDeleteMessage}
        title="¿Eliminar mensaje del historial?"
        description="El registro de esta eliminación quedará en la auditoría."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
