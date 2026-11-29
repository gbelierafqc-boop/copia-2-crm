import { useEffect, useRef, useState } from 'react';
import {
  FileText,
  Film,
  Image as ImageIcon,
  Link2,
  LoaderCircle,
  Mic,
  Paperclip,
  Plus,
  Square,
  Trash2,
  Volume2,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  blobToPreparedAttachment,
  formatFileSize,
  prepareUploadAttachment,
  type PendingAttachment,
} from '../../lib/crm/media';
import { generateId, safeExternalUrl } from '../../lib/crm/model';
import { Button } from './Common';

export function MediaAttachmentPicker({
  items,
  onChange,
  allowExternalLink = true,
  hint,
}: {
  items: PendingAttachment[];
  onChange: (next: PendingAttachment[]) => void;
  allowExternalLink?: boolean;
  hint?: string;
}) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const chunksRef = useRef<BlobPart[]>([]);
  const streamRef = useRef<MediaStream | null>(null);

  const [processing, setProcessing] = useState(false);
  const [recording, setRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkName, setLinkName] = useState('');
  const [linkUrl, setLinkUrl] = useState('');

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(() => setRecordSeconds((s) => s + 1), 1000);
    return () => window.clearInterval(timer);
  }, [recording]);

  useEffect(() => {
    return () => {
      if (recorderRef.current && recorderRef.current.state !== 'inactive') {
        recorderRef.current.stop();
      }
      streamRef.current?.getTracks().forEach((t) => t.stop());
    };
  }, []);

  async function handleFileSelect(files: FileList | null) {
    if (!files || files.length === 0) return;
    setProcessing(true);
    try {
      const prepared: PendingAttachment[] = [];
      let oversizedCount = 0;

      for (const file of Array.from(files).slice(0, 8)) {
        const item = await prepareUploadAttachment(file);
        if (item.oversized) oversizedCount++;
        prepared.push(item);
      }

      onChange([...items, ...prepared]);
      if (oversizedCount > 0) {
        toast.info(
          'Algún archivo de audio/documento supera 460 KB para guardado directo; se adjuntó su referencia (podés agregar también un enlace externo si querés compartirlo).',
        );
      }
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo procesar el archivo.');
    } finally {
      setProcessing(false);
      if (fileInputRef.current) fileInputRef.current.value = '';
    }
  }

  async function startRecording() {
    if (!navigator.mediaDevices || typeof MediaRecorder === 'undefined') {
      toast.error('Tu navegador no admite grabación directa de audio; podés subir un archivo de audio.');
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      chunksRef.current = [];
      const recorder = new MediaRecorder(stream);
      recorderRef.current = recorder;

      recorder.ondataavailable = (ev) => {
        if (ev.data.size > 0) chunksRef.current.push(ev.data);
      };

      recorder.onstop = async () => {
        stream.getTracks().forEach((t) => t.stop());
        streamRef.current = null;
        const blob = new Blob(chunksRef.current, { type: recorder.mimeType || 'audio/webm' });
        if (blob.size < 200) return;
        const stamp = new Date().toISOString().slice(11, 19).replace(/:/g, '-');
        const ext = (blob.type.includes('ogg') ? 'ogg' : blob.type.includes('mp4') ? 'm4a' : 'webm');
        const prepared = await blobToPreparedAttachment(blob, `nota-voz-${stamp}.${ext}`);
        onChange([...items, prepared]);
        if (prepared.oversized) {
          toast.info('El audio grabado fue demasiado largo (>460 KB); se guardó solo la referencia.');
        } else {
          toast.success('Audio adjuntado al mensaje.');
        }
      };

      setRecordSeconds(0);
      setRecording(true);
      recorder.start();
    } catch {
      toast.error('No se pudo acceder al micrófono. Verificá los permisos del navegador.');
    }
  }

  function stopRecording() {
    if (recorderRef.current && recorderRef.current.state !== 'inactive') {
      recorderRef.current.stop();
    }
    setRecording(false);
  }

  function handleAddExternalLink() {
    const safe = safeExternalUrl(linkUrl);
    if (!safe) {
      toast.error('Ingresá una URL válida (https://…).');
      return;
    }
    const cleanName = linkName.trim() || safe.replace(/^https?:\/\//, '').slice(0, 60);
    onChange([
      ...items,
      {
        id: generateId(),
        fileName: cleanName.slice(0, 255),
        mimeType: 'text/uri-list',
        fileSize: 0,
        mediaKind: 'file',
        dataUrl: null,
        externalUrl: safe,
      },
    ]);
    setLinkName('');
    setLinkUrl('');
    setLinkOpen(false);
  }

  const mm = String(Math.floor(recordSeconds / 60)).padStart(2, '0');
  const ss = String(recordSeconds % 60).padStart(2, '0');

  return (
    <div className="space-y-2.5">
      <div className="flex flex-wrap items-center gap-2">
        <input
          ref={fileInputRef}
          type="file"
          multiple
          className="hidden"
          accept="image/*,audio/*,video/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip"
          onChange={(e) => void handleFileSelect(e.target.files)}
        />

        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={processing || recording}
          onClick={() => fileInputRef.current?.click()}
        >
          {processing ? <LoaderCircle size={14} className="animate-spin" /> : <Paperclip size={14} />}
          Imagen, audio o archivo
        </Button>

        {!recording ? (
          <Button
            type="button"
            variant="outline"
            size="sm"
            disabled={processing}
            onClick={() => void startRecording()}
          >
            <Mic size={14} />
            Grabar audio
          </Button>
        ) : (
          <Button type="button" variant="destructive" size="sm" onClick={stopRecording}>
            <Square size={13} />
            Detener ({mm}:{ss})
          </Button>
        )}

        {allowExternalLink && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            disabled={processing || recording}
            onClick={() => setLinkOpen((v) => !v)}
          >
            <Link2 size={14} />
            Enlace externo
          </Button>
        )}
      </div>

      {hint && <p className="text-[11px] text-muted-foreground">{hint}</p>}

      {linkOpen && (
        <div className="p-3 rounded-lg border bg-secondary/40 grid sm:grid-cols-[1fr_1fr_auto] gap-2 items-end">
          <div>
            <label className="field-label text-[11px]" htmlFor="att-link-name">
              Nombre del recurso
            </label>
            <input
              id="att-link-name"
              className="field h-8 text-xs"
              value={linkName}
              onChange={(e) => setLinkName(e.target.value)}
              placeholder="Ej: Audio WhatsApp / Video / PDF"
            />
          </div>
          <div>
            <label className="field-label text-[11px]" htmlFor="att-link-url">
              Enlace (https://…)
            </label>
            <input
              id="att-link-url"
              className="field h-8 text-xs"
              value={linkUrl}
              onChange={(e) => setLinkUrl(e.target.value)}
              placeholder="https://drive.google.com/…"
            />
          </div>
          <Button type="button" size="sm" onClick={handleAddExternalLink}>
            <Plus size={14} />
            Agregar
          </Button>
        </div>
      )}

      {items.length > 0 && (
        <div className="space-y-2 pt-1">
          {items.map((att) => (
            <div
              key={att.id}
              className="p-2.5 rounded-lg border bg-secondary/30 flex flex-wrap items-center justify-between gap-3"
            >
              <div className="flex items-center gap-3 min-w-0 flex-1">
                {att.mediaKind === 'image' && att.dataUrl ? (
                  <img
                    src={att.dataUrl}
                    alt={att.fileName}
                    className="size-12 rounded object-cover border shrink-0"
                  />
                ) : att.mediaKind === 'image' ? (
                  <ImageIcon size={18} className="text-primary shrink-0" />
                ) : att.mediaKind === 'audio' ? (
                  <Volume2 size={18} className="text-primary shrink-0" />
                ) : att.mediaKind === 'video' ? (
                  <Film size={18} className="text-primary shrink-0" />
                ) : (
                  <FileText size={18} className="text-primary shrink-0" />
                )}

                <div className="min-w-0 flex-1">
                  <p className="text-xs font-semibold truncate">{att.fileName}</p>
                  <p className="text-[11px] text-muted-foreground">
                    {att.fileSize > 0 ? formatFileSize(att.fileSize) : 'Enlace'}
                    {att.oversized ? ' · Solo referencia (>460 KB)' : ''}
                  </p>
                  {att.mediaKind === 'audio' && att.dataUrl && (
                    <audio controls src={att.dataUrl} className="mt-1.5 h-8 w-full max-w-xs" />
                  )}
                </div>
              </div>

              <button
                type="button"
                aria-label={`Quitar ${att.fileName}`}
                onClick={() => onChange(items.filter((x) => x.id !== att.id))}
                className="p-1.5 rounded hover:bg-secondary text-muted-foreground hover:text-destructive"
              >
                <Trash2 size={14} />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
