import { useMemo, useState, type FormEvent } from 'react';
import { CalendarDays, LoaderCircle, Save } from 'lucide-react';
import { toast } from 'sonner';
import { localDateKey } from '../../lib/crm/availability';
import { upsertGoogleCalendarEvent } from '../../lib/crm/calendar';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  saveBrand,
  saveContact,
  saveInvestor,
  saveMeeting,
  saveTask,
} from '../../lib/crm/db';
import {
  brandFields,
  fieldValue,
  investorFields,
  type CrmArea,
  type JsonValue,
  type RecordData,
} from '../../lib/crm/model';
import { Button, ConfirmDialog, Modal } from './Common';
import { LiveAvailabilityBoard } from './LiveAvailabilityBoard';

function localDateInput(val: string | undefined | null): string {
  if (!val) return '';
  if (val.length === 16) return val;
  const d = new Date(val);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function defaultMeetingSlot(): { start: string; end: string } {
  const now = new Date();
  now.setMinutes(0, 0, 0);
  now.setHours(now.getHours() + 1);
  const end = new Date(now.getTime() + 60 * 60 * 1000);
  return {
    start: localDateInput(now.toISOString()),
    end: localDateInput(end.toISOString()),
  };
}

export function EditorModal({
  table,
  record,
  relation = {},
  initialMeetingStart,
  initialMeetingEnd,
  initialAssigneeId,
  open,
  onClose,
}: {
  table: 'brands' | 'investors' | 'contacts' | 'tasks' | 'meetings';
  record?: RecordData;
  relation?: { brand_id?: string | null; investor_id?: string | null };
  initialMeetingStart?: string;
  initialMeetingEnd?: string;
  initialAssigneeId?: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const {
    access,
    data,
    gmailToken,
    connectGmail,
    clearWorkspaceToken,
    syncMyCalendarSnapshot,
    myChannels,
    refreshTables,
  } = useCrm();
  const [busy, setBusy] = useState(false);

  const initialSlot = useMemo(() => defaultMeetingSlot(), []);
  const [meetingStart, setMeetingStart] = useState<string>(
    record?.starts_at
      ? localDateInput(record.starts_at)
      : initialMeetingStart ?? (table === 'meetings' ? initialSlot.start : ''),
  );
  const [meetingEnd, setMeetingEnd] = useState<string>(
    record?.ends_at
      ? localDateInput(record.ends_at)
      : initialMeetingEnd ?? (table === 'meetings' ? initialSlot.end : ''),
  );
  const [assigneeId, setAssigneeId] = useState<string>(
    record?.assignee_id ?? (initialAssigneeId !== undefined ? initialAssigneeId ?? '' : access.uid),
  );

  const selectedDateStr = useMemo(() => {
    if (meetingStart && /^\d{4}-\d{2}-\d{2}/.test(meetingStart)) {
      return meetingStart.slice(0, 10);
    }
    return localDateKey(new Date());
  }, [meetingStart]);

  const parsedSlotRange = useMemo(() => {
    if (!meetingStart) return { start: null, end: null };
    const s = new Date(meetingStart);
    if (Number.isNaN(s.getTime())) return { start: null, end: null };
    let e = meetingEnd ? new Date(meetingEnd) : null;
    if (!e || Number.isNaN(e.getTime()) || e.getTime() <= s.getTime()) {
      e = new Date(s.getTime() + 60 * 60 * 1000);
    }
    return { start: s, end: e };
  }, [meetingEnd, meetingStart]);

  const [pendingCalendarMeeting, setPendingCalendarMeeting] = useState<{
    id: string | null;
    brand_id: string | null;
    investor_id: string | null;
    title: string;
    description: string;
    location: string;
    starts_at: string;
    ends_at: string | null;
    status: string;
    area: CrmArea;
    assignee_id: string | null;
    google_event_id: string | null;
    google_calendar_email: string | null;
  } | null>(null);

  const label =
    table === 'brands'
      ? 'marca'
      : table === 'investors'
        ? 'inversor'
        : table === 'contacts'
          ? 'contacto'
          : table === 'tasks'
            ? 'tarea'
            : 'reunión';

  const fields =
    table === 'brands'
      ? brandFields
      : table === 'investors'
        ? investorFields
        : table === 'contacts'
          ? [
              { key: 'name', label: 'Nombre y apellido', required: true, main: true },
              { key: 'position', label: 'Cargo', main: true },
              { key: 'email', label: 'Correo electrónico', type: 'email' as const, main: true },
              { key: 'phone', label: 'Teléfono / WhatsApp', main: true },
            ]
          : [
              { key: 'title', label: 'Título', required: true, main: true },
              ...(table === 'meetings'
                ? [{ key: 'location', label: 'Lugar o enlace', main: true }]
                : []),
              {
                key: 'description',
                label: 'Descripción',
                type: 'textarea' as const,
                main: true,
              },
            ];

  const brandStages = data.stages.filter((s) => s.kind === 'brand');
  const investorStages = data.stages.filter((s) => s.kind === 'investor');

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const id = record?.id ?? null;

      if (table === 'brands') {
        const payload: Record<string, unknown> = {};
        const details: Record<string, JsonValue> = { ...(record?.details ?? {}) };
        fields.forEach((field) => {
          const raw = String(f.get(field.key) ?? '').trim();
          const val =
            field.type === 'number'
              ? Number(raw || 0)
              : field.type === 'date'
                ? raw || null
                : raw;
          if (field.main) payload[field.key] = val;
          else if (val !== '' && val !== null) details[field.key] = val;
          else delete details[field.key];
        });
        payload.details = details;
        payload.status = String(f.get('status') ?? 'Nueva candidata');
        payload.in_sales =
          f.get('in_sales') === 'on' || payload.status === 'Derivada al área de Ventas';
        await saveBrand(access, id, payload);
        await refreshTables(['brands', 'audit_logs']);
      } else if (table === 'investors') {
        const payload: Record<string, unknown> = {};
        const details: Record<string, JsonValue> = { ...(record?.details ?? {}) };
        fields.forEach((field) => {
          const raw = String(f.get(field.key) ?? '').trim();
          const val =
            field.type === 'number'
              ? Number(raw || 0)
              : field.type === 'date'
                ? raw || null
                : raw;
          if (field.main) payload[field.key] = val;
          else if (val !== '' && val !== null) details[field.key] = val;
          else delete details[field.key];
        });
        payload.details = details;
        payload.status = String(f.get('status') ?? 'Nuevo interesado');
        payload.advisor_id = String(f.get('advisor_id') ?? '').trim() || null;
        await saveInvestor(access, id, payload);
        await refreshTables(['investors', 'audit_logs']);
      } else if (table === 'contacts') {
        await saveContact(access, id, {
          brand_id: relation.brand_id ?? record?.brand_id ?? null,
          investor_id: relation.investor_id ?? record?.investor_id ?? null,
          name: String(f.get('name') ?? '').trim(),
          position: String(f.get('position') ?? '').trim(),
          email: String(f.get('email') ?? '').trim(),
          phone: String(f.get('phone') ?? '').trim(),
        });
        await refreshTables(['contacts', 'audit_logs']);
      } else if (table === 'tasks') {
        const related = String(f.get('related') ?? '');
        const brand_id =
          relation.brand_id ??
          (related.startsWith('b:') ? related.slice(2) : null) ??
          record?.brand_id ??
          null;
        const investor_id =
          relation.investor_id ??
          (related.startsWith('i:') ? related.slice(2) : null) ??
          record?.investor_id ??
          null;
        const rawDate = String(f.get('date') ?? '');
        const rawRemind = String(f.get('remind_at') ?? '');
        await saveTask(access, id, {
          brand_id,
          investor_id,
          title: String(f.get('title') ?? '').trim(),
          description: String(f.get('description') ?? '').trim(),
          due_at: rawDate ? new Date(rawDate).toISOString() : new Date().toISOString(),
          remind_at: rawRemind ? new Date(rawRemind).toISOString() : null,
          priority: String(f.get('priority') ?? 'Media'),
          status: String(f.get('status') ?? 'Pendiente'),
          assignee_id: String(f.get('assignee_id') ?? '').trim() || null,
        });
        await refreshTables(['tasks', 'audit_logs']);
      } else {
        const related = String(f.get('related') ?? '');
        const brand_id =
          relation.brand_id ??
          (related.startsWith('b:') ? related.slice(2) : null) ??
          record?.brand_id ??
          null;
        const investor_id =
          relation.investor_id ??
          (related.startsWith('i:') ? related.slice(2) : null) ??
          record?.investor_id ??
          null;
        const rawDate = String(f.get('date') ?? '');
        const rawEnd = String(f.get('ends_at') ?? '');
        const rawArea = String(f.get('area') ?? '');
        const area: CrmArea =
          rawArea === 'ventas' || rawArea === 'formato'
            ? rawArea
            : investor_id && !brand_id
              ? 'ventas'
              : myChannels.defaultArea;

        const meetingPayload = {
          brand_id,
          investor_id,
          title: String(f.get('title') ?? '').trim(),
          description: String(f.get('description') ?? '').trim(),
          location: String(f.get('location') ?? '').trim(),
          starts_at: rawDate ? new Date(rawDate).toISOString() : new Date().toISOString(),
          ends_at: rawEnd ? new Date(rawEnd).toISOString() : null,
          status: String(f.get('status') ?? 'Pendiente'),
          area,
          assignee_id: String(f.get('assignee_id') ?? '').trim() || null,
          google_event_id: record?.google_event_id ?? null,
          google_calendar_email: record?.google_calendar_email ?? null,
        };

        const wantsGoogleSync = f.get('sync_google') === 'on';
        if (wantsGoogleSync) {
          setPendingCalendarMeeting({ id, ...meetingPayload });
          setBusy(false);
          return;
        }

        await saveMeeting(access, id, meetingPayload);
        await refreshTables(['meetings', 'audit_logs']);
      }

      toast.success(`Registro de ${label} guardado.`);
      onClose();
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar el registro.');
    } finally {
      setBusy(false);
    }
  }

  async function confirmMeetingAndSyncGoogle() {
    if (!pendingCalendarMeeting) return;
    setBusy(true);
    try {
      let token = gmailToken;
      if (!token) {
        token = await connectGmail();
      }
      if (!token) {
        setBusy(false);
        return;
      }

      const savedId = await saveMeeting(access, pendingCalendarMeeting.id, pendingCalendarMeeting);
      const relatedLabel = pendingCalendarMeeting.brand_id
        ? data.brands.find((b) => b.id === pendingCalendarMeeting.brand_id)?.name
        : pendingCalendarMeeting.investor_id
          ? data.investors.find((i) => i.id === pendingCalendarMeeting.investor_id)?.name
          : null;

      let syncRes: { googleEventId: string; htmlLink?: string };
      try {
        syncRes = await upsertGoogleCalendarEvent(token, {
          googleEventId:
            pendingCalendarMeeting.google_calendar_email === access.email.toLowerCase()
              ? pendingCalendarMeeting.google_event_id
              : null,
          crmMeetingId: savedId,
          title: pendingCalendarMeeting.title,
          description: pendingCalendarMeeting.description,
          location: pendingCalendarMeeting.location,
          startsAt: pendingCalendarMeeting.starts_at,
          endsAt: pendingCalendarMeeting.ends_at,
          area: pendingCalendarMeeting.area,
          status: pendingCalendarMeeting.status,
          relatedLabel,
        });
      } catch (err) {
        if (
          err instanceof Error &&
          (err.message === 'CALENDAR_AUTH_EXPIRED' || err.message === 'CALENDAR_MISSING_SCOPES')
        ) {
          const missingScopes = err.message === 'CALENDAR_MISSING_SCOPES';
          if (!missingScopes) clearWorkspaceToken();
          const freshToken = await connectGmail(missingScopes);
          if (!freshToken) {
            await refreshTables(['meetings', 'audit_logs']);
            toast.warning(
              'La reunión se guardó en el CRM, pero necesitás autorizar Google Calendar para sincronizarla.',
            );
            setPendingCalendarMeeting(null);
            onClose();
            return;
          }
          syncRes = await upsertGoogleCalendarEvent(freshToken, {
            googleEventId:
              pendingCalendarMeeting.google_calendar_email === access.email.toLowerCase()
                ? pendingCalendarMeeting.google_event_id
                : null,
            crmMeetingId: savedId,
            title: pendingCalendarMeeting.title,
            description: pendingCalendarMeeting.description,
            location: pendingCalendarMeeting.location,
            startsAt: pendingCalendarMeeting.starts_at,
            endsAt: pendingCalendarMeeting.ends_at,
            area: pendingCalendarMeeting.area,
            status: pendingCalendarMeeting.status,
            relatedLabel,
          });
        } else {
          throw err;
        }
      }

      await saveMeeting(access, savedId, {
        ...pendingCalendarMeeting,
        google_event_id: syncRes.googleEventId,
        google_calendar_email: access.email.toLowerCase(),
      });
      await refreshTables(['meetings', 'audit_logs']);
      void syncMyCalendarSnapshot(token);
      toast.success('Reunión guardada y sincronizada con tu Google Calendar.');
      setPendingCalendarMeeting(null);
      onClose();
    } catch (err) {
      toast.error(
        err instanceof Error
          ? err.message
          : 'No se pudo sincronizar la reunión con Google Calendar.',
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <Modal
      open={open}
      onClose={() => !busy && onClose()}
      title={record ? `Editar ${label}` : `Nueva ficha de ${label}`}
      description={`Información de ${label} · 300 ARGENTINA`}
      maxWidth={table === 'meetings' ? 'max-w-4xl' : 'max-w-3xl'}
    >
      <form onSubmit={submit} className="space-y-5">
        <div className="grid sm:grid-cols-2 gap-4">
          {fields.map((f) => (
            <div key={f.key} className={f.type === 'textarea' ? 'sm:col-span-2' : ''}>
              <label className="field-label" htmlFor={`f-${f.key}`}>
                {f.label}
                {f.required ? ' *' : ''}
              </label>
              {f.type === 'textarea' ? (
                <textarea
                  className="field"
                  id={`f-${f.key}`}
                  name={f.key}
                  defaultValue={record ? fieldValue(record, f.key) : ''}
                />
              ) : (
                <input
                  className="field"
                  id={`f-${f.key}`}
                  name={f.key}
                  type={f.type ?? 'text'}
                  required={f.required ?? false}
                  min={f.type === 'number' ? 0 : undefined}
                  defaultValue={record ? fieldValue(record, f.key) : ''}
                />
              )}
            </div>
          ))}

          {(table === 'brands' || table === 'investors') && (
            <div>
              <label className="field-label" htmlFor="f-status">
                Estado de la oportunidad
              </label>
              <select
                className="field"
                id="f-status"
                name="status"
                defaultValue={
                  record?.status ?? (table === 'brands' ? 'Nueva candidata' : 'Nuevo interesado')
                }
              >
                {(table === 'brands' ? brandStages : investorStages).map((s) => (
                  <option key={s.id} value={s.name}>
                    {s.name}
                  </option>
                ))}
              </select>
            </div>
          )}

          {table === 'brands' && (
            <label className="flex gap-2 items-center text-sm pt-6 cursor-pointer">
              <input
                type="checkbox"
                name="in_sales"
                className="accent-primary size-4"
                defaultChecked={Boolean(record?.in_sales)}
              />
              Disponible simultáneamente en el área de Ventas
            </label>
          )}

          {table === 'investors' && (
            <div>
              <label className="field-label" htmlFor="advisor">
                Asesor responsable
              </label>
              <select
                className="field"
                id="advisor"
                name="advisor_id"
                defaultValue={record?.advisor_id ?? access.uid}
              >
                <option value="">Sin asignar</option>
                {data.profiles.map((p) => (
                  <option key={p.uid ?? p.id} value={p.uid ?? p.id}>
                    {p.display_name || p.email}
                  </option>
                ))}
              </select>
            </div>
          )}

          {(table === 'tasks' || table === 'meetings') && (
            <>
              <div>
                <label className="field-label" htmlFor="date">
                  {table === 'tasks' ? 'Vencimiento' : 'Fecha y hora'} *
                </label>
                {table === 'meetings' ? (
                  <input
                    className="field"
                    id="date"
                    name="date"
                    type="datetime-local"
                    required
                    value={meetingStart}
                    onChange={(e) => setMeetingStart(e.target.value)}
                  />
                ) : (
                  <input
                    className="field"
                    id="date"
                    name="date"
                    type="datetime-local"
                    required
                    defaultValue={localDateInput(record?.due_at ?? record?.starts_at)}
                  />
                )}
              </div>

              <div>
                <label className="field-label" htmlFor="assignee">
                  Responsable
                </label>
                <select
                  className="field"
                  id="assignee"
                  name="assignee_id"
                  value={assigneeId}
                  onChange={(e) => setAssigneeId(e.target.value)}
                >
                  <option value="">Sin asignar</option>
                  {data.profiles.map((p) => (
                    <option key={p.uid ?? p.id} value={p.uid ?? p.id}>
                      {p.display_name || p.email}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="field-label" htmlFor="event-status">
                  Estado
                </label>
                <select
                  className="field"
                  id="event-status"
                  name="status"
                  defaultValue={record?.status ?? 'Pendiente'}
                >
                  {(table === 'tasks'
                    ? ['Pendiente', 'En curso', 'Completada']
                    : ['Pendiente', 'Realizada', 'Cancelada']
                  ).map((s) => (
                    <option key={s}>{s}</option>
                  ))}
                </select>
              </div>

              {!relation.brand_id && !relation.investor_id && (
                <div>
                  <label className="field-label" htmlFor="related">
                    Marca o inversor relacionado
                  </label>
                  <select
                    className="field"
                    id="related"
                    name="related"
                    defaultValue={
                      record?.brand_id
                        ? `b:${record.brand_id}`
                        : record?.investor_id
                          ? `i:${record.investor_id}`
                          : ''
                    }
                  >
                    <option value="">Sin relación</option>
                    <optgroup label="Marcas">
                      {data.brands.map((r) => (
                        <option key={r.id} value={`b:${r.id}`}>
                          {r.name}
                        </option>
                      ))}
                    </optgroup>
                    <optgroup label="Inversores">
                      {data.investors.map((r) => (
                        <option key={r.id} value={`i:${r.id}`}>
                          {r.name}
                        </option>
                      ))}
                    </optgroup>
                  </select>
                </div>
              )}

              {table === 'tasks' && (
                <>
                  <div>
                    <label className="field-label" htmlFor="priority">
                      Prioridad
                    </label>
                    <select
                      className="field"
                      id="priority"
                      name="priority"
                      defaultValue={record?.priority ?? 'Media'}
                    >
                      <option>Alta</option>
                      <option>Media</option>
                      <option>Baja</option>
                    </select>
                  </div>
                  <div>
                    <label className="field-label" htmlFor="remind">
                      Recordatorio interno
                    </label>
                    <input
                      className="field"
                      id="remind"
                      name="remind_at"
                      type="datetime-local"
                      defaultValue={localDateInput(record?.remind_at)}
                    />
                  </div>
                </>
              )}
              {table === 'meetings' && (
                <>
                  <div>
                    <label className="field-label" htmlFor="meeting-ends">
                      Fin (opcional)
                    </label>
                    <input
                      className="field"
                      id="meeting-ends"
                      name="ends_at"
                      type="datetime-local"
                      value={meetingEnd}
                      onChange={(e) => setMeetingEnd(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="field-label" htmlFor="meeting-area">
                      Sector
                    </label>
                    <select
                      className="field"
                      id="meeting-area"
                      name="area"
                      defaultValue={
                        record?.area === 'ventas' || record?.area === 'formato'
                          ? record.area
                          : (relation.investor_id ?? record?.investor_id) &&
                              !(relation.brand_id ?? record?.brand_id)
                            ? 'ventas'
                            : myChannels.defaultArea
                      }
                    >
                      <option value="formato">Formato</option>
                      <option value="ventas">Ventas</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2 pt-1">
                    <label className="flex items-center gap-2 text-sm cursor-pointer">
                      <input
                        type="checkbox"
                        name="sync_google"
                        className="accent-primary size-4"
                        defaultChecked={Boolean(record?.google_event_id)}
                      />
                      <CalendarDays size={15} className="text-primary shrink-0" />
                      <span>
                        Sincronizar con mi Google Calendar ({access.email})
                      </span>
                    </label>
                    {record?.google_event_id && (
                      <p className="text-xs text-muted-foreground mt-1 pl-6">
                        Ya vinculada a Google Calendar
                        {record.google_calendar_email ? ` (${record.google_calendar_email})` : ''}.
                      </p>
                    )}
                  </div>

                  <div className="sm:col-span-2">
                    <LiveAvailabilityBoard
                      mode="modal"
                      dateStr={selectedDateStr}
                      slotStart={parsedSlotRange.start}
                      slotEnd={parsedSlotRange.end}
                      assigneeId={assigneeId || null}
                      onPickSlot={(nextStart, nextEnd) => {
                        setMeetingStart(nextStart);
                        setMeetingEnd(nextEnd);
                      }}
                    />
                  </div>
                </>
              )}
            </>
          )}
        </div>

        <div className="flex justify-end gap-2 border-t pt-4">
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancelar
          </Button>
          <Button type="submit" disabled={busy}>
            {busy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            Guardar {label}
          </Button>
        </div>
      </form>

      <ConfirmDialog
        open={Boolean(pendingCalendarMeeting)}
        onClose={() => !busy && setPendingCalendarMeeting(null)}
        onConfirm={() => void confirmMeetingAndSyncGoogle()}
        title="¿Confirmás sincronizar esta reunión con Google Calendar?"
        description={
          pendingCalendarMeeting
            ? `Se guardará en el CRM y se ${
                pendingCalendarMeeting.google_event_id &&
                pendingCalendarMeeting.google_calendar_email === access.email.toLowerCase()
                  ? 'actualizará'
                  : 'creará'
              } el evento «${pendingCalendarMeeting.title}» (${
                pendingCalendarMeeting.area === 'ventas' ? 'Ventas' : 'Formato'
              }) en tu Google Calendar (${access.email}).`
            : ''
        }
        confirmLabel="Confirmar y sincronizar"
        busy={busy}
      />
    </Modal>
  );
}
