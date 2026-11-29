import { useMemo, useState } from 'react';
import {
  ArrowUpRight,
  Building2,
  Download,
  FileSpreadsheet,
  LoaderCircle,
  Pencil,
  Plus,
  Search,
  SlidersHorizontal,
  Trash2,
  Upload,
  UsersRound,
} from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { importBatchRecords, removeRecord } from '../../lib/crm/db';
import {
  exportSheet,
  exportTemplate,
  importPayload,
  readSheet,
} from '../../lib/crm/files';
import {
  brandFields,
  dateLabel,
  investorFields,
  money,
  type JsonValue,
  type RecordData,
} from '../../lib/crm/model';
import {
  Button,
  ConfirmDialog,
  Empty,
  EntityMark,
  Loading,
  Modal,
  PageTitle,
  Pager,
  Status,
} from './Common';
import { EditorModal } from './EditorModal';

export function Records({ kind }: { kind: 'brands' | 'investors' }) {
  const { access, data, loading, navigate, refreshTables } = useCrm();
  const [salesSubTab, setSalesSubTab] = useState<'investors' | 'brands_in_sales'>('investors');
  const [page, setPage] = useState(0);
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('');
  const [province, setProvince] = useState('');
  const [sector, setSector] = useState('');
  const [minBranches, setMinBranches] = useState('');
  const [contactFrom, setContactFrom] = useState('');
  const [contactTo, setContactTo] = useState('');
  const [onlySales, setOnlySales] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);

  const [editor, setEditor] = useState<RecordData | null | false>(false);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  const [importOpen, setImportOpen] = useState(false);
  const [rows, setRows] = useState<Record<string, string>[]>([]);
  const [mapping, setMapping] = useState<Record<string, string>>({});
  const [mode, setMode] = useState<'skip' | 'update'>('skip');
  const [format, setFormat] = useState<'csv' | 'xlsx'>('xlsx');

  const isBrand = kind === 'brands';
  const showingTransferredBrands = !isBrand && salesSubTab === 'brands_in_sales';
  const effectiveTable: 'brands' | 'investors' =
    isBrand || showingTransferredBrands ? 'brands' : 'investors';
  const fields = effectiveTable === 'brands' ? brandFields : investorFields;

  const stages = useMemo(
    () => data.stages.filter((s) => s.kind === (effectiveTable === 'brands' ? 'brand' : 'investor')),
    [data.stages, effectiveTable],
  );

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    const prov = province.trim().toLowerCase();
    const sec = sector.trim().toLowerCase();
    const sourceList = effectiveTable === 'brands' ? data.brands : data.investors;

    return sourceList.filter((r) => {
      if (showingTransferredBrands && !r.in_sales) return false;
      if (isBrand && onlySales && !r.in_sales) return false;
      if (q && !(r.name ?? '').toLowerCase().includes(q)) return false;
      if (status && r.status !== status) return false;
      if (prov && !(r.province ?? '').toLowerCase().includes(prov)) return false;
      if (effectiveTable === 'brands') {
        if (sec && !(r.sector ?? '').toLowerCase().includes(sec)) return false;
        if (minBranches && Number(r.own_branches ?? 0) < Number(minBranches)) return false;
        if (contactFrom && (!r.first_contact || r.first_contact < contactFrom)) return false;
        if (contactTo && (!r.first_contact || r.first_contact > contactTo)) return false;
      }
      return true;
    });
  }, [
    data.brands,
    data.investors,
    effectiveTable,
    showingTransferredBrands,
    isBrand,
    onlySales,
    search,
    status,
    province,
    sector,
    minBranches,
    contactFrom,
    contactTo,
  ]);

  const pageRows = filtered.slice(page * 50, page * 50 + 50);

  async function handleExport() {
    setBusy(true);
    try {
      await exportSheet(
        filtered,
        fields,
        effectiveTable === 'brands' ? 'marcas-300' : 'inversores-300',
        format,
      );
      toast.success('Exportación descargada.');
    } catch {
      toast.error('No se pudo exportar.');
    } finally {
      setBusy(false);
    }
  }

  async function chooseFile(file: File | undefined) {
    if (!file) return;
    setBusy(true);
    try {
      const parsed = await readSheet(file);
      if (!parsed.length) throw new Error('El archivo está vacío.');
      if (parsed.length > 2000) {
        throw new Error('Dividí el archivo en lotes de hasta 2.000 filas.');
      }
      setRows(parsed);
      const columns = Object.keys(parsed[0] ?? {});
      const nextMap: Record<string, string> = {};
      fields.forEach((f) => {
        nextMap[f.key] =
          columns.find(
            (c) => c.toLowerCase() === f.label.toLowerCase() || c.toLowerCase() === f.key,
          ) ?? '';
      });
      setMapping(nextMap);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo leer el archivo.');
    } finally {
      setBusy(false);
    }
  }

  const validation = useMemo(
    () =>
      rows.map((r, i) => {
        try {
          return { row: i + 2, payload: importPayload(r, fields, mapping), error: '' };
        } catch (err) {
          return {
            row: i + 2,
            payload: null as Record<string, JsonValue> | null,
            error: err instanceof Error ? err.message : 'Fila inválida',
          };
        }
      }),
    [rows, fields, mapping],
  );

  const importErrors = validation.filter((v) => v.error);

  async function runImport() {
    if (importErrors.length > 0 || rows.length === 0) return;
    setBusy(true);
    try {
      const validRows = validation.map((v) => v.payload!).filter(Boolean);
      const res = await importBatchRecords(access, effectiveTable, validRows, mode);
      await refreshTables([effectiveTable, 'audit_logs']);
      toast.success(
        `Importación lista: ${res.inserted} nuevas, ${res.updated} actualizadas, ${res.skipped} omitidas.`,
      );
      setImportOpen(false);
      setRows([]);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'Error al importar.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, effectiveTable, removing.id);
      await refreshTables([effectiveTable, 'audit_logs']);
      setRemoving(null);
      toast.success('Registro eliminado.');
    } catch {
      toast.error('No se pudo eliminar el registro.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <Loading />;

  return (
    <>
      <PageTitle
        eyebrow={isBrand ? 'ÁREA DE FORMATO' : 'ÁREA DE VENTAS'}
        title={isBrand ? 'Marcas y franquicias' : 'Inversores y comercialización'}
        description={
          isBrand
            ? 'Base independiente de marcas candidatas, desarrollo de formato y derivación a Ventas.'
            : 'Inversores interesados y marcas listas para comercializar sin duplicación.'
        }
        actions={
          <>
            {!showingTransferredBrands && (
              <>
                <Button variant="outline" onClick={() => setImportOpen(true)}>
                  <Upload size={16} />
                  Importar
                </Button>
                <div className="flex">
                  <select
                    aria-label="Formato de exportación"
                    className="field rounded-r-none w-24"
                    value={format}
                    onChange={(e) => setFormat(e.target.value as 'csv' | 'xlsx')}
                  >
                    <option value="xlsx">Excel</option>
                    <option value="csv">CSV</option>
                  </select>
                  <Button
                    variant="outline"
                    className="rounded-l-none border-l-0"
                    onClick={handleExport}
                    disabled={busy}
                  >
                    <Download size={16} />
                    Exportar
                  </Button>
                </div>
              </>
            )}
            <Button onClick={() => setEditor(null)}>
              <Plus size={16} />
              {effectiveTable === 'brands' ? 'Nueva marca' : 'Nuevo inversor'}
            </Button>
          </>
        }
      />

      {!isBrand && (
        <div className="flex gap-2 mb-5">
          <Button
            variant={salesSubTab === 'investors' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => {
              setSalesSubTab('investors');
              setStatus('');
              setPage(0);
            }}
          >
            <UsersRound size={15} />
            Inversores ({data.investors.length})
          </Button>
          <Button
            variant={salesSubTab === 'brands_in_sales' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => {
              setSalesSubTab('brands_in_sales');
              setStatus('');
              setPage(0);
            }}
          >
            <Building2 size={15} />
            Marcas en Ventas ({data.brands.filter((b) => b.in_sales).length})
          </Button>
        </div>
      )}

      <div className="panel p-4 mb-5 space-y-3">
        <div className="grid md:grid-cols-[1fr_220px_auto] gap-3">
          <div className="relative">
            <Search
              size={16}
              className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
            />
            <input
              className="field pl-9"
              placeholder={
                effectiveTable === 'brands'
                  ? 'Buscar por nombre de marca…'
                  : 'Buscar por nombre y apellido…'
              }
              value={search}
              onChange={(e) => {
                setSearch(e.target.value);
                setPage(0);
              }}
            />
          </div>

          <select
            className="field"
            aria-label="Filtrar por estado"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Todos los estados</option>
            {stages.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </select>

          <Button variant="outline" onClick={() => setFiltersOpen((v) => !v)}>
            <SlidersHorizontal size={16} />
            Más filtros
          </Button>
        </div>

        {filtersOpen && (
          <div className="grid sm:grid-cols-2 lg:grid-cols-5 gap-3 pt-3 border-t">
            <div>
              <label className="field-label">Provincia</label>
              <input
                className="field"
                placeholder="Ej: Córdoba"
                value={province}
                onChange={(e) => {
                  setProvince(e.target.value);
                  setPage(0);
                }}
              />
            </div>

            {effectiveTable === 'brands' && (
              <>
                <div>
                  <label className="field-label">Rubro</label>
                  <input
                    className="field"
                    placeholder="Ej: Gastronomía"
                    value={sector}
                    onChange={(e) => {
                      setSector(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">Sucursales propias (mín.)</label>
                  <input
                    className="field"
                    type="number"
                    min={0}
                    value={minBranches}
                    onChange={(e) => {
                      setMinBranches(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">1er contacto desde</label>
                  <input
                    className="field"
                    type="date"
                    value={contactFrom}
                    onChange={(e) => {
                      setContactFrom(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
                <div>
                  <label className="field-label">1er contacto hasta</label>
                  <input
                    className="field"
                    type="date"
                    value={contactTo}
                    onChange={(e) => {
                      setContactTo(e.target.value);
                      setPage(0);
                    }}
                  />
                </div>
              </>
            )}

            {isBrand && (
              <label className="flex items-center gap-2 text-sm pt-2 cursor-pointer">
                <input
                  type="checkbox"
                  className="accent-primary size-4"
                  checked={onlySales}
                  onChange={(e) => {
                    setOnlySales(e.target.checked);
                    setPage(0);
                  }}
                />
                Solo derivadas a Ventas
              </label>
            )}
          </div>
        )}
      </div>

      <div className="panel overflow-hidden">
        {!filtered.length ? (
          <Empty
            title={
              showingTransferredBrands
                ? 'Todavía no hay marcas derivadas a Ventas'
                : effectiveTable === 'brands'
                  ? 'No hay marcas que coincidan'
                  : 'No hay inversores que coincidan'
            }
            action={!showingTransferredBrands ? () => setEditor(null) : undefined}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>{effectiveTable === 'brands' ? 'Marca' : 'Inversor'}</th>
                  <th>{effectiveTable === 'brands' ? 'Rubro' : 'Ubicación'}</th>
                  <th>
                    {effectiveTable === 'brands' ? 'Sucursales / Franq.' : 'Capital disponible'}
                  </th>
                  <th>Estado</th>
                  <th>{effectiveTable === 'brands' ? '1er contacto' : 'Ingreso'}</th>
                  <th>Acciones</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => {
                  const detailRoute =
                    effectiveTable === 'brands'
                      ? `/marcas/${r.id}${showingTransferredBrands ? '?area=ventas' : ''}`
                      : `/inversores/${r.id}`;
                  return (
                    <tr key={r.id}>
                      <td>
                        <button
                          type="button"
                          onClick={() => navigate(detailRoute)}
                          className="flex items-center gap-3 text-left group"
                        >
                          <EntityMark name={r.name} />
                          <div>
                            <p className="font-semibold group-hover:text-primary flex items-center gap-1">
                              {r.name}
                              <ArrowUpRight size={14} className="opacity-50" />
                            </p>
                            {effectiveTable === 'brands' && r.in_sales && (
                              <span className="text-[11px] text-primary font-semibold">
                                Activa en Formato y Ventas
                              </span>
                            )}
                          </div>
                        </button>
                      </td>
                      <td className="text-muted-foreground">
                        {effectiveTable === 'brands'
                          ? [r.sector, r.province].filter(Boolean).join(' · ') || 'Sin especificar'
                          : [r.city, r.province].filter(Boolean).join(' · ') || 'Sin especificar'}
                      </td>
                      <td>
                        {effectiveTable === 'brands'
                          ? `${r.own_branches ?? 0} propias · ${r.franchises ?? 0} franq.`
                          : money(r.capital)}
                      </td>
                      <td>
                        <Status value={r.status} />
                      </td>
                      <td className="text-muted-foreground whitespace-nowrap">
                        {dateLabel(
                          effectiveTable === 'brands'
                            ? r.first_contact
                            : String(r.details?.entry_date ?? r.created_at ?? ''),
                        )}
                      </td>
                      <td>
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Editar"
                            aria-label={`Editar ${r.name}`}
                            onClick={() => setEditor(r)}
                          >
                            <Pencil size={15} />
                          </Button>
                          <Button
                            variant="ghost"
                            size="icon"
                            title="Eliminar"
                            aria-label={`Eliminar ${r.name}`}
                            onClick={() => setRemoving(r)}
                          >
                            <Trash2 size={15} />
                          </Button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} count={filtered.length} onChange={setPage} />
      </div>

      {editor !== false && (
        <EditorModal
          table={effectiveTable}
          {...(editor ? { record: editor } : {})}
          open
          onClose={() => setEditor(false)}
        />
      )}

      <Modal
        open={importOpen}
        onClose={() => !busy && setImportOpen(false)}
        title={`Importar ${effectiveTable === 'brands' ? 'marcas' : 'inversores'}`}
        description="Subí un archivo CSV o Excel (.xlsx) con encabezados. Máximo 2.000 filas por lote."
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-md bg-secondary/60">
            <span className="text-xs text-muted-foreground">
              Fechas en formato <strong>AAAA-MM-DD</strong> y números sin símbolos de moneda.
            </span>
            <Button
              variant="outline"
              size="sm"
              onClick={() =>
                void exportTemplate(
                  fields,
                  effectiveTable === 'brands' ? 'marcas' : 'inversores',
                  'xlsx',
                )
              }
            >
              <FileSpreadsheet size={14} />
              Descargar plantilla Excel
            </Button>
          </div>

          <input
            type="file"
            accept=".csv,.xlsx"
            className="field pt-1.5"
            onChange={(e) => void chooseFile(e.target.files?.[0])}
          />

          {rows.length > 0 && (
            <>
              <div className="grid sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto border rounded-md p-3">
                {fields.map((f) => (
                  <div key={f.key}>
                    <label className="field-label text-xs">
                      {f.label}
                      {f.required ? ' *' : ''}
                    </label>
                    <select
                      className="field h-9 text-xs"
                      value={mapping[f.key] ?? ''}
                      onChange={(e) => setMapping((m) => ({ ...m, [f.key]: e.target.value }))}
                    >
                      <option value="">(Omitir columna)</option>
                      {Object.keys(rows[0] ?? {}).map((col) => (
                        <option key={col} value={col}>
                          {col}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>

              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="text-xs">
                  <strong>{rows.length}</strong> filas detectadas ·{' '}
                  <span className={importErrors.length ? 'text-destructive font-semibold' : 'text-success'}>
                    {importErrors.length} errores
                  </span>
                </div>
                <select
                  className="field w-auto h-9 text-xs"
                  value={mode}
                  onChange={(e) => setMode(e.target.value as 'skip' | 'update')}
                >
                  <option value="skip">Omitir duplicados por nombre</option>
                  <option value="update">Actualizar duplicados por nombre</option>
                </select>
              </div>

              {importErrors.length > 0 && (
                <div className="bg-accent text-destructive text-xs p-3 rounded-md max-h-32 overflow-y-auto space-y-1">
                  {importErrors.slice(0, 10).map((err) => (
                    <p key={err.row}>
                      Fila {err.row}: {err.error}
                    </p>
                  ))}
                </div>
              )}

              <div className="flex justify-end gap-2 border-t pt-4">
                <Button variant="outline" onClick={() => setImportOpen(false)}>
                  Cancelar
                </Button>
                <Button
                  onClick={runImport}
                  disabled={busy || importErrors.length > 0}
                >
                  {busy && <LoaderCircle size={15} className="animate-spin" />}
                  Confirmar importación
                </Button>
              </div>
            </>
          )}
        </div>
      </Modal>

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={confirmRemove}
        title={`¿Eliminar ${removing?.name}?`}
        description="El registro será eliminado y la acción quedará guardada en la auditoría."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
