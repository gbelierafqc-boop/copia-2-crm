import { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ArrowRightLeft,
  ExternalLink,
  Instagram,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Trash2,
  Unlink,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { linkBrandInvestor, removeRecord, saveBrand } from '../../lib/crm/db';
import {
  areaNames,
  belongsTo,
  brandFields,
  dateLabel,
  entityRelation,
  fieldValue,
  investorFields,
  money,
  safeExternalUrl,
  type Channel,
  type RecordData,
} from '../../lib/crm/model';
import { Activity } from './Activity';
import { Button, ConfirmDialog, Empty, EntityMark, Loading, Status } from './Common';
import { Communications } from './Communications';
import { EditorModal } from './EditorModal';
import { Notes } from './Notes';

type DetailTab =
  | 'ficha'
  | 'contactos'
  | 'comunicaciones'
  | 'notas'
  | 'tareas'
  | 'reuniones'
  | 'vinculos'
  | 'historial';

export function RecordDetail({ kind, id }: { kind: 'brands' | 'investors'; id: string }) {
  const { access, data, loading, navigate, refreshTables } = useCrm();
  const [tab, setTab] = useState<DetailTab>('ficha');
  const [channel, setChannel] = useState<Channel>('email');
  const [editingMain, setEditingMain] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const qTab = params.get('tab');
    const qCh = params.get('channel');
    if (
      qTab === 'ficha' ||
      qTab === 'contactos' ||
      qTab === 'comunicaciones' ||
      qTab === 'notas' ||
      qTab === 'tareas' ||
      qTab === 'reuniones' ||
      qTab === 'vinculos' ||
      qTab === 'historial'
    ) {
      setTab(qTab);
    }
    if (qCh === 'email' || qCh === 'instagram' || qCh === 'whatsapp') {
      setChannel(qCh);
    }
  }, [id]);

  const record = useMemo(
    () => (kind === 'brands' ? data.brands : data.investors).find((r) => r.id === id),
    [data.brands, data.investors, kind, id],
  );

  if (loading) return <Loading />;

  if (!record) {
    return (
      <div className="panel p-8">
        <Empty title="Ficha no encontrada">
          <span>Esta ficha no existe o fue eliminada.</span>
        </Empty>
        <div className="text-center mt-4">
          <Button variant="outline" onClick={() => navigate(kind === 'brands' ? '/marcas' : '/inversores')}>
            <ArrowLeft size={16} />
            Volver al listado
          </Button>
        </div>
      </div>
    );
  }

  const fields = kind === 'brands' ? brandFields : investorFields;
  const advisor =
    kind === 'investors' && record.advisor_id
      ? data.profiles.find((p) => p.uid === record.advisor_id || p.id === record.advisor_id)
          ?.display_name || 'Asesor'
      : null;

  async function toggleInSales() {
    if (kind !== 'brands' || !record) return;
    setBusy(true);
    try {
      const nextVal = !record.in_sales;
      await saveBrand(access, record.id, {
        name: record.name,
        sector: record.sector,
        province: record.province,
        status: nextVal && record.status !== 'Derivada al área de Ventas' ? 'Derivada al área de Ventas' : record.status,
        own_branches: record.own_branches,
        franchises: record.franchises,
        first_contact: record.first_contact,
        in_sales: nextVal,
        details: record.details ?? {},
      });
      await refreshTables(['brands', 'audit_logs']);
      toast.success(
        nextVal
          ? 'Marca habilitada simultáneamente en Formato y Ventas.'
          : 'Marca quitada del listado activo de Ventas.',
      );
    } catch {
      toast.error('No se pudo actualizar el estado de transferencia.');
    } finally {
      setBusy(false);
    }
  }

  const tabs: Array<{ id: DetailTab; label: string }> = [
    { id: 'ficha', label: 'Ficha completa' },
    { id: 'contactos', label: 'Contactos' },
    { id: 'comunicaciones', label: 'Comunicaciones' },
    { id: 'notas', label: 'Notas internas' },
    { id: 'tareas', label: 'Tareas' },
    { id: 'reuniones', label: 'Reuniones' },
    { id: 'vinculos', label: kind === 'brands' ? 'Inversores vinculados' : 'Marcas de interés' },
    { id: 'historial', label: 'Historial' },
  ];

  const websiteUrl = safeExternalUrl(fieldValue(record, 'website'));

  return (
    <>
      <div className="mb-5">
        <button
          type="button"
          onClick={() => navigate(kind === 'brands' ? '/marcas' : '/inversores')}
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-muted-foreground hover:text-foreground mb-4"
        >
          <ArrowLeft size={14} />
          Volver a {kind === 'brands' ? 'Formato · Marcas' : 'Ventas · Inversores'}
        </button>

        <div className="panel p-6 flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-start gap-4">
            <EntityMark name={record.name} />
            <div>
              <p className="eyebrow">{kind === 'brands' ? 'MARCA / FORMATO' : 'INVERSOR / VENTAS'}</p>
              <h1 className="text-2xl font-bold mt-1">{record.name}</h1>
              <div className="flex flex-wrap items-center gap-2 mt-2">
                <Status value={record.status} />
                {kind === 'brands' && record.in_sales && (
                  <span className="badge" data-tone="primary">
                    Activa en Formato y Ventas
                  </span>
                )}
                {websiteUrl && (
                  <a
                    href={websiteUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 text-xs text-primary font-semibold hover:underline"
                  >
                    Sitio web
                    <ExternalLink size={12} />
                  </a>
                )}
              </div>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <Button
              variant="outline"
              size="icon"
              title="Correo electrónico"
              aria-label="Abrir comunicaciones por correo electrónico"
              onClick={() => {
                setChannel('email');
                setTab('comunicaciones');
              }}
            >
              <Mail size={16} />
            </Button>
            <Button
              variant="outline"
              size="icon"
              title="Instagram"
              aria-label="Abrir comunicaciones por Instagram"
              onClick={() => {
                setChannel('instagram');
                setTab('comunicaciones');
              }}
            >
              <Instagram size={16} />
            </Button>
            <Button
              variant="outline"
              size="icon"
              title="WhatsApp Business"
              aria-label="Abrir comunicaciones por WhatsApp Business"
              onClick={() => {
                setChannel('whatsapp');
                setTab('comunicaciones');
              }}
            >
              <MessageCircle size={16} />
            </Button>
            {kind === 'brands' && (
              <Button variant="outline" onClick={toggleInSales} disabled={busy}>
                <ArrowRightLeft size={15} />
                {record.in_sales ? 'Quitar de Ventas' : 'Derivar a Ventas'}
              </Button>
            )}
            <Button onClick={() => setEditingMain(true)}>
              <Pencil size={15} />
              Editar ficha
            </Button>
          </div>
        </div>
      </div>

      <div className="flex gap-5 border-b mb-6 overflow-x-auto">
        {tabs.map((t) => (
          <button
            key={t.id}
            type="button"
            className="detail-tab text-sm font-semibold text-muted-foreground hover:text-foreground"
            data-active={tab === t.id}
            onClick={() => setTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </div>

      {tab === 'ficha' && (
        <div className="panel p-6 grid sm:grid-cols-2 lg:grid-cols-3 gap-5">
          {fields.map((f) => {
            const raw = fieldValue(record, f.key);
            const display =
              f.key === 'capital' && raw
                ? money(Number(raw))
                : f.type === 'date' && raw
                  ? dateLabel(raw)
                  : raw || '—';
            return (
              <div key={f.key} className={f.type === 'textarea' ? 'sm:col-span-2 lg:col-span-3' : ''}>
                <p className="eyebrow mb-1">{f.label}</p>
                <p className="text-sm whitespace-pre-wrap break-words">{display}</p>
              </div>
            );
          })}
          {advisor && (
            <div>
              <p className="eyebrow mb-1">Asesor responsable</p>
              <p className="text-sm">{advisor}</p>
            </div>
          )}
        </div>
      )}

      {tab === 'contactos' && <RelatedList kind={kind} id={id} table="contacts" />}
      {tab === 'comunicaciones' && (
        <Communications
          kind={kind}
          id={id}
          entityRecord={record}
          channel={channel}
          onChannel={setChannel}
        />
      )}
      {tab === 'notas' && <Notes kind={kind} id={id} />}
      {tab === 'tareas' && <RelatedList kind={kind} id={id} table="tasks" />}
      {tab === 'reuniones' && <RelatedList kind={kind} id={id} table="meetings" />}
      {tab === 'vinculos' && <Relations kind={kind} id={id} />}
      {tab === 'historial' && <Activity recordId={id} />}

      {editingMain && (
        <EditorModal
          table={kind}
          record={record}
          open
          onClose={() => setEditingMain(false)}
        />
      )}
    </>
  );
}

function RelatedList({
  kind,
  id,
  table,
}: {
  kind: 'brands' | 'investors';
  id: string;
  table: 'contacts' | 'tasks' | 'meetings';
}) {
  const { access, data, refreshTables } = useCrm();
  const [editor, setEditor] = useState<RecordData | null | false>(false);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  const items = data[table].filter((r) => belongsTo(r, kind, id));
  const label = table === 'contacts' ? 'Contactos' : table === 'meetings' ? 'Reuniones' : 'Tareas';
  const singular =
    table === 'contacts' ? 'contacto' : table === 'meetings' ? 'reunión' : 'tarea';

  async function deleteItem() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, table, removing.id);
      await refreshTables([table, 'audit_logs']);
      setRemoving(null);
      toast.success('Registro eliminado.');
    } catch {
      toast.error('No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex justify-between items-center mb-4">
        <h2 className="font-semibold">{label}</h2>
        <Button size="sm" onClick={() => setEditor(null)}>
          <Plus size={15} />
          Agregar {singular}
        </Button>
      </div>

      <div className="panel">
        {!items.length ? (
          <Empty title={`Sin ${label.toLowerCase()} registrados`} />
        ) : (
          <div className="divide-y">
            {items.map((r) => (
              <div key={r.id} className="p-4 flex flex-wrap justify-between items-center gap-3">
                <div>
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold text-sm">{r.name ?? r.title}</p>
                    {table === 'meetings' && (
                      <span
                        className="badge"
                        data-tone={
                          (r.area ?? (r.investor_id && !r.brand_id ? 'ventas' : 'formato')) ===
                          'ventas'
                            ? 'primary'
                            : ''
                        }
                      >
                        {
                          areaNames[
                            r.area === 'ventas' || r.area === 'formato'
                              ? r.area
                              : r.investor_id && !r.brand_id
                                ? 'ventas'
                                : 'formato'
                          ]
                        }
                      </span>
                    )}
                    {table === 'meetings' && r.google_event_id && (
                      <span className="badge" data-tone="success">
                        Google Calendar
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-muted-foreground mt-1">
                    {table === 'contacts'
                      ? [r.position, r.email, r.phone].filter(Boolean).join(' · ') || 'Sin datos'
                      : dateLabel(r.starts_at ?? r.due_at, true)}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {r.status && <Status value={r.status} />}
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Editar ${singular}`}
                    onClick={() => setEditor(r)}
                  >
                    <Pencil size={15} />
                  </Button>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label={`Eliminar ${singular}`}
                    onClick={() => setRemoving(r)}
                  >
                    <Trash2 size={15} />
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>

      {editor !== false && (
        <EditorModal
          table={table}
          relation={entityRelation(kind, id)}
          {...(editor ? { record: editor } : {})}
          open
          onClose={() => setEditor(false)}
        />
      )}

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={deleteItem}
        title={`¿Eliminar ${singular}?`}
        description="Se conservará el registro de esta modificación en auditoría."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}

function Relations({ kind, id }: { kind: 'brands' | 'investors'; id: string }) {
  const { access, data, navigate, refreshTables } = useCrm();
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState('');
  const [busy, setBusy] = useState(false);

  const opposite = kind === 'brands' ? 'investors' : 'brands';
  const targets = data[opposite].filter(
    (r) => !search.trim() || (r.name ?? '').toLowerCase().includes(search.trim().toLowerCase()),
  );
  const links = data.brand_investors.filter((l) =>
    kind === 'brands' ? l.brand_id === id : l.investor_id === id,
  );

  async function handleLink() {
    if (!selected) return;
    setBusy(true);
    try {
      await linkBrandInvestor(
        access,
        kind === 'brands' ? id : selected,
        kind === 'brands' ? selected : id,
      );
      await refreshTables(['brand_investors', 'audit_logs']);
      setSelected('');
      toast.success('Fichas vinculadas sin duplicación.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo vincular.');
    } finally {
      setBusy(false);
    }
  }

  async function handleUnlink(linkId: string) {
    setBusy(true);
    try {
      await removeRecord(access, 'brand_investors', linkId);
      await refreshTables(['brand_investors', 'audit_logs']);
      toast.success('Vínculo eliminado.');
    } catch {
      toast.error('No se pudo desvincular.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <h2 className="font-semibold mb-4">
        {kind === 'brands' ? 'Inversores vinculados' : 'Marcas de interés'}
      </h2>

      <div className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 mb-5">
        <input
          className="field"
          aria-label="Buscar ficha para vincular"
          placeholder="Buscar por nombre…"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setSelected('');
          }}
        />
        <select
          className="field"
          aria-label="Ficha a vincular"
          value={selected}
          onChange={(e) => setSelected(e.target.value)}
        >
          <option value="">Seleccionar {opposite === 'brands' ? 'marca' : 'inversor'}</option>
          {targets.map((r) => (
            <option key={r.id} value={r.id}>
              {r.name}
            </option>
          ))}
        </select>
        <Button onClick={handleLink} disabled={!selected || busy}>
          <Plus size={16} />
          Vincular
        </Button>
      </div>

      <div className="panel">
        {!links.length ? (
          <Empty title="Sin fichas vinculadas" />
        ) : (
          <div className="divide-y">
            {links.map((link) => {
              const targetId = opposite === 'brands' ? link.brand_id : link.investor_id;
              const target = data[opposite].find((x) => x.id === targetId);
              return (
                <div key={link.id} className="p-4 flex justify-between items-center gap-3">
                  <div className="flex items-center gap-3">
                    <EntityMark name={target?.name} />
                    {targetId && (
                      <button
                        type="button"
                        onClick={() =>
                          navigate(
                            opposite === 'brands'
                              ? `/marcas/${targetId}`
                              : `/inversores/${targetId}`,
                          )
                        }
                        className="font-semibold text-sm hover:text-primary"
                      >
                        {target?.name ?? 'Ficha'}
                      </button>
                    )}
                    {target?.status && <Status value={target.status} />}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon"
                    aria-label="Desvincular ficha"
                    title="Desvincular ficha"
                    onClick={() => handleUnlink(link.id)}
                    disabled={busy}
                  >
                    <Unlink size={16} />
                  </Button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </>
  );
}
