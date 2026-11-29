import { useEffect, useState, type ReactNode } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Download,
  ExternalLink,
  FileText,
  Film,
  Image as ImageIcon,
  Instagram,
  LoaderCircle,
  Mail,
  MessageCircle,
  Paperclip,
  Volume2,
  X,
} from 'lucide-react';
import { toast } from 'sonner';
import { fetchProtectedChannelMediaDataUrl } from '../../lib/crm/channelSync';
import { useCrm } from '../../lib/crm/CrmContext';
import { fetchGmailAttachmentDataUrl } from '../../lib/crm/gmail';
import { formatFileSize } from '../../lib/crm/media';
import {
  areaNames,
  channelNames,
  dateLabel,
  messageTypeLabels,
  safeExternalUrl,
  type Channel,
  type CrmArea,
  type MediaKind,
  type RecordData,
} from '../../lib/crm/model';
import { Button } from './Common';

export interface DisplayAttachment {
  id: string;
  fileName: string;
  mimeType: string;
  fileSize: number;
  mediaKind: MediaKind;
  dataUrl?: string | null;
  externalUrl?: string | null;
  gmailMessageId?: string | null;
  gmailAttachmentId?: string | null;
}

function channelIcon(ch: Channel) {
  if (ch === 'whatsapp') return <MessageCircle size={13} />;
  if (ch === 'instagram') return <Instagram size={13} />;
  return <Mail size={13} />;
}

function AttachmentRenderer({
  att,
  onOpenImage,
}: {
  att: DisplayAttachment;
  onOpenImage: (src: string, title: string) => void;
}) {
  const { gmailToken, connectGmail, clearWorkspaceToken } = useCrm();
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(att.dataUrl || null);
  const [loadingGmail, setLoadingGmail] = useState(false);

  const canFetchFromGmail =
    !resolvedUrl && Boolean(att.gmailMessageId && att.gmailAttachmentId);

  useEffect(() => {
    setResolvedUrl(att.dataUrl || null);
  }, [att.dataUrl]);

  useEffect(() => {
    let active = true;
    if (
      canFetchFromGmail &&
      gmailToken &&
      (att.mediaKind === 'image' || att.mediaKind === 'audio') &&
      att.fileSize <= 2_500_000
    ) {
      setLoadingGmail(true);
      fetchGmailAttachmentDataUrl(
        gmailToken,
        att.gmailMessageId!,
        att.gmailAttachmentId!,
        att.mimeType,
      )
        .then((url) => {
          if (active) setResolvedUrl(url);
        })
        .catch((err) => {
          if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
            clearWorkspaceToken();
          }
        })
        .finally(() => {
          if (active) setLoadingGmail(false);
        });
    }
    return () => {
      active = false;
    };
  }, [
    canFetchFromGmail,
    gmailToken,
    att.gmailMessageId,
    att.gmailAttachmentId,
    att.mimeType,
    att.mediaKind,
    att.fileSize,
    clearWorkspaceToken,
  ]);

  async function loadFromGmailManual(): Promise<string | null> {
    if (!att.gmailMessageId || !att.gmailAttachmentId) return null;
    let token = gmailToken;
    if (!token) {
      token = await connectGmail();
      if (!token) return null;
    }
    setLoadingGmail(true);
    try {
      const url = await fetchGmailAttachmentDataUrl(
        token,
        att.gmailMessageId,
        att.gmailAttachmentId,
        att.mimeType,
      );
      setResolvedUrl(url);
      return url;
    } catch (err) {
      if (err instanceof Error && err.message === 'GMAIL_AUTH_EXPIRED') {
        clearWorkspaceToken();
        const refreshed = await connectGmail();
        if (refreshed) {
          const url = await fetchGmailAttachmentDataUrl(
            refreshed,
            att.gmailMessageId,
            att.gmailAttachmentId,
            att.mimeType,
          );
          setResolvedUrl(url);
          return url;
        }
      }
      toast.error(err instanceof Error ? err.message : 'No se pudo cargar el adjunto desde Gmail.');
      return null;
    } finally {
      setLoadingGmail(false);
    }
  }

  async function handleDownloadGmail() {
    const url = resolvedUrl || (await loadFromGmailManual());
    if (!url) return;
    const a = document.createElement('a');
    a.href = url;
    a.download = att.fileName || 'adjunto';
    a.click();
  }

  const isProtectedWaMedia = Boolean(
    att.externalUrl?.startsWith('/api/channels/whatsapp-media/'),
  );

  useEffect(() => {
    let active = true;
    if (!resolvedUrl && isProtectedWaMedia && att.externalUrl) {
      setLoadingGmail(true);
      fetchProtectedChannelMediaDataUrl(att.externalUrl)
        .then((url) => {
          if (active && url) setResolvedUrl(url);
        })
        .finally(() => {
          if (active) setLoadingGmail(false);
        });
    }
    return () => {
      active = false;
    };
  }, [resolvedUrl, isProtectedWaMedia, att.externalUrl]);

  const safeExt = isProtectedWaMedia ? null : safeExternalUrl(att.externalUrl);

  if (att.mediaKind === 'image') {
    if (resolvedUrl) {
      return (
        <div className="rounded-lg border bg-card overflow-hidden max-w-xs">
          <button
            type="button"
            onClick={() => onOpenImage(resolvedUrl, att.fileName)}
            className="block w-full text-left group relative"
            title="Ampliar imagen"
          >
            <img
              src={resolvedUrl}
              alt={att.fileName}
              className="w-full max-h-56 object-cover group-hover:opacity-95 transition-opacity"
            />
          </button>
          <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] bg-secondary/40">
            <span className="truncate font-medium">{att.fileName}</span>
            <a
              href={resolvedUrl}
              download={att.fileName}
              className="text-primary font-semibold inline-flex items-center gap-1 shrink-0 hover:underline"
            >
              <Download size={12} />
              Bajar
            </a>
          </div>
        </div>
      );
    }

    return (
      <div className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border bg-secondary/40 text-xs">
        <ImageIcon size={15} className="text-primary shrink-0" />
        <span className="font-medium truncate max-w-[200px]">{att.fileName}</span>
        {att.fileSize > 0 && (
          <span className="text-muted-foreground">({formatFileSize(att.fileSize)})</span>
        )}
        {canFetchFromGmail && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingGmail}
            onClick={() => void loadFromGmailManual()}
          >
            {loadingGmail ? <LoaderCircle size={13} className="animate-spin" /> : null}
            Ver imagen
          </Button>
        )}
        {safeExt && (
          <a
            href={safeExt}
            target="_blank"
            rel="noopener noreferrer"
            className="text-primary font-semibold inline-flex items-center gap-1 hover:underline"
          >
            Abrir
            <ExternalLink size={12} />
          </a>
        )}
      </div>
    );
  }

  if (att.mediaKind === 'audio') {
    return (
      <div className="rounded-lg border bg-secondary/35 p-3 max-w-md space-y-2">
        <div className="flex items-center justify-between gap-2 text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold min-w-0">
            <Volume2 size={15} className="text-primary shrink-0" />
            <span className="truncate">{att.fileName}</span>
          </span>
          {att.fileSize > 0 && (
            <span className="text-[11px] text-muted-foreground shrink-0">
              {formatFileSize(att.fileSize)}
            </span>
          )}
        </div>

        {resolvedUrl ? (
          <div className="flex items-center gap-2">
            <audio controls preload="metadata" src={resolvedUrl} className="h-9 w-full" />
            <a
              href={resolvedUrl}
              download={att.fileName}
              title="Descargar audio"
              className="p-2 rounded border bg-card hover:bg-secondary shrink-0"
            >
              <Download size={14} />
            </a>
          </div>
        ) : canFetchFromGmail ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={loadingGmail}
            onClick={() => void loadFromGmailManual()}
          >
            {loadingGmail ? <LoaderCircle size={13} className="animate-spin" /> : <Volume2 size={13} />}
            Cargar y reproducir audio
          </Button>
        ) : safeExt ? (
          <a
            href={safeExt}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1 text-xs text-primary font-semibold hover:underline"
          >
            Escuchar enlace de audio
            <ExternalLink size={12} />
          </a>
        ) : (
          <span className="text-[11px] text-muted-foreground">Solo referencia guardada</span>
        )}
      </div>
    );
  }

  if (att.mediaKind === 'video' && resolvedUrl) {
    return (
      <div className="rounded-lg border bg-card overflow-hidden max-w-sm">
        <video controls preload="metadata" src={resolvedUrl} className="w-full max-h-56 bg-black" />
        <div className="px-2.5 py-1.5 flex items-center justify-between gap-2 text-[11px] bg-secondary/40">
          <span className="truncate font-medium inline-flex items-center gap-1">
            <Film size={12} className="text-primary" />
            {att.fileName}
          </span>
          <a
            href={resolvedUrl}
            download={att.fileName}
            className="text-primary font-semibold inline-flex items-center gap-1 shrink-0 hover:underline"
          >
            <Download size={12} />
            Bajar
          </a>
        </div>
      </div>
    );
  }

  return (
    <div className="inline-flex items-center gap-2.5 px-3 py-2 rounded-lg border bg-secondary/40 text-xs">
      {att.mediaKind === 'video' ? (
        <Film size={15} className="text-primary shrink-0" />
      ) : (
        <FileText size={15} className="text-primary shrink-0" />
      )}
      <div className="min-w-0">
        <p className="font-semibold truncate max-w-[240px]">{att.fileName}</p>
        {att.fileSize > 0 && (
          <p className="text-[11px] text-muted-foreground">{formatFileSize(att.fileSize)}</p>
        )}
      </div>
      {resolvedUrl ? (
        <a
          href={resolvedUrl}
          download={att.fileName}
          className="inline-flex items-center gap-1 px-2 py-1 rounded border bg-card font-semibold text-primary hover:bg-secondary"
        >
          <Download size={12} />
          Descargar
        </a>
      ) : canFetchFromGmail ? (
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={loadingGmail}
          onClick={() => void handleDownloadGmail()}
        >
          {loadingGmail ? <LoaderCircle size={12} className="animate-spin" /> : <Download size={12} />}
          Descargar
        </Button>
      ) : safeExt ? (
        <a
          href={safeExt}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 px-2 py-1 rounded border bg-card font-semibold text-primary hover:bg-secondary"
        >
          Abrir
          <ExternalLink size={12} />
        </a>
      ) : null}
    </div>
  );
}

export function MessageItemCard({
  channel,
  direction,
  area,
  occurredAt,
  subject,
  content,
  authorLabel,
  senderAccount,
  verifiedGmail,
  messageType,
  legacyAttachmentName,
  attachments,
  entityLinks,
  contactName,
  actions,
}: {
  channel: Channel;
  direction: 'sent' | 'received';
  area?: CrmArea | null;
  occurredAt?: string;
  subject?: string;
  content: string;
  authorLabel?: string;
  senderAccount?: string;
  verifiedGmail?: boolean;
  messageType?: string;
  legacyAttachmentName?: string | null;
  attachments: DisplayAttachment[];
  entityLinks?: ReactNode;
  contactName?: string | null;
  actions?: ReactNode;
}) {
  const [lightbox, setLightbox] = useState<{ src: string; title: string } | null>(null);
  const sent = direction === 'sent';
  const typeLabel =
    messageType && messageType !== 'text'
      ? messageTypeLabels[messageType] ?? 'Multimedia'
      : attachments.length > 0
        ? messageTypeLabels[attachments[0].mediaKind] ?? 'Multimedia'
        : 'Texto';

  return (
    <>
      <article
        className={`p-5 transition-colors ${
          sent ? 'bg-card' : 'bg-secondary/20'
        }`}
      >
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2 text-xs">
              <span className="badge" data-tone={sent ? 'primary' : 'success'}>
                {sent ? <ArrowUpRight size={13} /> : <ArrowDownLeft size={13} />}
                {sent ? 'Enviado' : 'Recibido'}
              </span>

              <span className="badge inline-flex items-center gap-1">
                {channelIcon(channel)}
                {channelNames[channel] ?? channel}
              </span>

              {area && (
                <span className="badge" data-tone={area === 'ventas' ? 'primary' : ''}>
                  Sector: {areaNames[area]}
                </span>
              )}

              <span className="badge">{typeLabel}</span>

              {verifiedGmail && (
                <span className="badge" data-tone="success">
                  Gmail verificado
                </span>
              )}

              {occurredAt && (
                <span className="text-muted-foreground">{dateLabel(occurredAt, true)}</span>
              )}

              {contactName && (
                <span className="text-muted-foreground">· Contacto: {contactName}</span>
              )}

              {(authorLabel || senderAccount) && (
                <span className="text-muted-foreground">
                  · {authorLabel || 'Cuenta'}
                  {senderAccount ? ` (${senderAccount})` : ''}
                </span>
              )}
            </div>

            {entityLinks && <div className="flex flex-wrap items-center gap-3 mt-2">{entityLinks}</div>}

            {subject && <p className="text-sm font-bold mt-2">{subject}</p>}

            <p className="text-sm whitespace-pre-wrap break-words mt-2">{content}</p>

            {attachments.length > 0 ? (
              <div className="flex flex-wrap gap-3 mt-3">
                {attachments.map((att) => (
                  <AttachmentRenderer
                    key={att.id}
                    att={att}
                    onOpenImage={(src, title) => setLightbox({ src, title })}
                  />
                ))}
              </div>
            ) : (
              legacyAttachmentName && (
                <p className="inline-flex items-center gap-1.5 text-xs text-muted-foreground mt-2 bg-secondary px-2.5 py-1 rounded">
                  <Paperclip size={13} />
                  {legacyAttachmentName}
                </p>
              )
            )}
          </div>

          {actions && <div className="flex items-center gap-1 shrink-0">{actions}</div>}
        </div>
      </article>

      {lightbox && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          style={{ backgroundColor: 'rgba(15, 23, 42, 0.8)' }}
          onClick={() => setLightbox(null)}
        >
          <div
            className="bg-card rounded-xl max-w-4xl w-full max-h-[90vh] overflow-hidden shadow-2xl border"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="px-4 py-3 border-b flex items-center justify-between gap-3">
              <p className="text-sm font-semibold truncate">{lightbox.title}</p>
              <div className="flex items-center gap-2">
                <a
                  href={lightbox.src}
                  download={lightbox.title}
                  className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-md border text-xs font-semibold hover:bg-secondary"
                >
                  <Download size={14} />
                  Descargar
                </a>
                <Button variant="ghost" size="icon" onClick={() => setLightbox(null)} aria-label="Cerrar">
                  <X size={16} />
                </Button>
              </div>
            </div>
            <div className="p-4 flex items-center justify-center bg-black/5 max-h-[78vh] overflow-auto">
              <img
                src={lightbox.src}
                alt={lightbox.title}
                className="max-w-full max-h-[72vh] object-contain rounded"
              />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function mapStoredAttachments(
  rows: RecordData[],
  messageId: string,
): DisplayAttachment[] {
  return rows
    .filter((a) => a.message_id === messageId)
    .map((a) => ({
      id: a.id,
      fileName: a.file_name || 'archivo',
      mimeType: a.mime_type || 'application/octet-stream',
      fileSize: Number(a.file_size ?? 0),
      mediaKind:
        a.media_kind === 'image' ||
        a.media_kind === 'audio' ||
        a.media_kind === 'video'
          ? a.media_kind
          : 'file',
      dataUrl: a.data_url ?? null,
      externalUrl: a.external_url ?? null,
      gmailMessageId: a.gmail_message_id ?? null,
      gmailAttachmentId: a.gmail_attachment_id ?? null,
    }));
}
