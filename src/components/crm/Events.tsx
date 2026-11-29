import { useMemo, useState } from 'react';
import {
  CalendarClock,
  CalendarDays,
  CalendarPlus,
  Check,
  ChevronLeft,
  ChevronRight,
  CloudDownload,
  CloudUpload,
  List,
  LoaderCircle,
  Pencil,
  Plus,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { toast } from 'sonner';
import { localDateKey } from '../../lib/crm/availability';
import {
  deleteGoogleCalendarEvent,
  fetchGoogleCalendarEvents,
  GOOGLE_CALENDAR_API_CONSOLE_URL,
  upsertGoogleCalendarEvent,
  type GoogleCalendarEventItem,
} from '../../lib/crm/calendar';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  removeRecord,
  saveMeeting,
  saveTask,
  syncImportedCalendarMeetings,
} from '../../lib/crm/db';
import { areaNames, dateLabel, type CrmArea, type RecordData } from '../../lib/crm/model';
import { Button, ConfirmDialog, Empty, Loading, Modal, PageTitle, Pager, Status } from './Common';
import { EditorModal } from './EditorModal';
import { LiveAvailabilityBoard } from './LiveAvailabilityBoard';

function meetingArea(r: RecordData): CrmArea {
  if (r.area === 'ventas' || r.area === 'formato') return r.area;
  return r.investor_id && !r.brand_id ? 'ventas' : 'formato';
}

interface ImportDraftRow {
  event: GoogleCalendarEventItem;
  selected: boolean;
  area: CrmArea;
  assigneeId: string;
  related: string;
  alreadyLinked: boolean;
}

export function Events({ table }: { table: 'tasks' | 'meetings' }) {
  const {
    access,
    data,
    loading,
    gmailToken,
    connectGmail,
    clearWorkspaceToken,
    calendarSyncError,
    authorName,
    myChannels,
    navigate,
    refreshTables,
    syncMyCalendarSnapshot,
  } = useCrm();

  const [page, setPage] = useState(0);
  const [editor, setEditor] = useState<RecordData | null | false>(false);
  const [prefillSlot, setPrefillSlot] = useState<{
    start: string;
    end: string;
    assigneeId: string | null;
  } | null>(null);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [alsoDeleteGoogle, setAlsoDeleteGoogle] = useState(false);
  const [status, setStatus] = useState('');
  const [areaFilter, setAreaFilter] = useState<'' | CrmArea>('');
  const [userFilter, setUserFilter] = useState('');
  const [month, setMonth] = useState(() => new Date());
  const [liveDate, setLiveDate] = useState(() => localDateKey(new Date()));
  const [view, setView] = useState<'list' | 'month' | 'live'>('list');
  const [busy, setBusy] = useState(false);

  // Google Calendar Import / Push modals (all mutations require explicit confirmation)
  const [importModalOpen, setImportModalOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importDefaultArea, setImportDefaultArea] = useState<CrmArea>(myChannels.defaultArea);
  const [importRows, setImportRows] = useState<ImportDraftRow[]>([]);

  const [pushModalOpen, setPushModalOpen] = useState(false);
  const [pushBusy, setPushBusy] = useState(false);
  const [pushSelectedIds, setPushSelectedIds] = useState<string[]>([]);

  const [confirmSinglePush, setConfirmSinglePush] = useState<RecordData | null>(null);

  const isTask = table === 'tasks';

  const hasMyCalendarSnapshot = useMemo(
    () =>
      data.team_calendars.some(
        (c) =>
          c.id === access.uid ||
          String(c.email ?? '').toLowerCase() === access.email.toLowerCase(),
      ),
    [access.email, access.uid, data.team_calendars],
  );

  const filtered = useMemo(() => {
    const selectedProfile = userFilter
      ? data.profiles.find((p) => (p.uid ?? p.id) === userFilter)
      : undefined;
    const selectedEmail = selectedProfile?.email?.toLowerCase() ?? '';

    const items = data[table].filter((r) => {
      if (status && r.status !== status) return false;
      if (!isTask && areaFilter && meetingArea(r) !== areaFilter) return false;
      if (!isTask && userFilter) {
        const matchesAssignee = r.assignee_id === userFilter;
        const matchesCreator = !r.assignee_id && r.created_by === userFilter;
        const matchesGoogleOwner =
          Boolean(selectedEmail) &&
          String(r.google_calendar_email ?? '').toLowerCase() === selectedEmail;
        if (!matchesAssignee && !matchesCreator && !matchesGoogleOwner) return false;
      }
      return true;
    });

    if (view === 'month') {
      const start = new Date(month.getFullYear(), month.getMonth(), 1).toISOString();
      const end = new Date(month.getFullYear(), month.getMonth() + 1, 1).toISOString();
      return items.filter((r) => {
        const dt = r.due_at ?? r.starts_at ?? '';
        return dt >= start && dt < end;
      });
    }
    return items;
  }, [data, table, status, isTask, areaFilter, userFilter, view, month]);

  const pageRows = filtered.slice(page * 50, page * 50 + 50);

  const entityLabel = (r: RecordData) => {
    if (r.brand_id) {
      return data.brands.find((b) => b.id === r.brand_id)?.name ?? 'Marca';
    }
    if (r.investor_id) {
      return data.investors.find((i) => i.id === r.investor_id)?.name ?? 'Inversor';
    }
    return null;
  };

  async function ensureGoogleToken(): Promise<string | null> {
    if (gmailToken) return gmailToken;
    return await connectGmail();
  }

  async function complete(r: RecordData) {
    try {
      const nextStatus = isTask ? 'Completada' : 'Realizada';
      if (isTask) {
        await saveTask(access, r.id, { ...r, status: nextStatus });
      } else {
        await saveMeeting(access, r.id, { ...r, status: nextStatus });
      }
      await refreshTables([table, 'audit_logs']);
      toast.success('Estado actualizado.');
    } catch {
      toast.error('No se pudo actualizar.');
    }
  }

  async function confirmRemove() {
    if (!removing) return;
    setBusy(true);
    try {
      const canDeleteGoogle =
        !isTask &&
        alsoDeleteGoogle &&
        Boolean(removing.google_event_id) &&
        String(removing.google_calendar_email ?? '').toLowerCase() === access.email.toLowerCase();

      if (canDeleteGoogle && removing.google_event_id) {
        let token = gmailToken;
        if (!token) token = await connectGmail();
        if (token) {
          try {
            await deleteGoogleCalendarEvent(token, removing.google_event_id);
          } catch (err) {
            if (
              err instanceof Error &&
              (err.message === 'CALENDAR_AUTH_EXPIRED' || err.message === 'CALENDAR_MISSING_SCOPES')
            ) {
              const missingScopes = err.message === 'CALENDAR_MISSING_SCOPES';
              if (!missingScopes) clearWorkspaceToken();
              const fresh = await connectGmail(missingScopes);
              if (fresh) {
                await deleteGoogleCalendarEvent(fresh, removing.google_event_id);
              }
            } else {
              throw err;
            }
          }
        }
      }

      await removeRecord(access, table, removing.id);
      await refreshTables([table, 'audit_logs']);
      if (canDeleteGoogle) {
        void syncMyCalendarSnapshot();
      }
      setRemoving(null);
      setAlsoDeleteGoogle(false);
      toast.success('Registro eliminado.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  }

  async function handleOpenImportModal() {
    setImportBusy(true);
    try {
      let token = await ensureGoogleToken();
      if (!token) return;

      let events: GoogleCalendarEventItem[];
      try {
        events = await fetchGoogleCalendarEvents(token);
      } catch (err) {
        if (
          err instanceof Error &&
          (err.message === 'CALENDAR_AUTH_EXPIRED' || err.message === 'CALENDAR_MISSING_SCOPES')
        ) {
          const missingScopes = err.message === 'CALENDAR_MISSING_SCOPES';
          if (!missingScopes) clearWorkspaceToken();
          token = await connectGmail(missingScopes);
          if (!token) return;
          events = await fetchGoogleCalendarEvents(token);
        } else {
          throw err;
        }
      }

      const defaultArea: CrmArea = areaFilter || myChannels.defaultArea;
      setImportDefaultArea(defaultArea);

      const myLower = access.email.toLowerCase();
      const drafts: ImportDraftRow[] = events.map((ev) => {
        const match = data.meetings.find(
          (m) =>
            (ev.crmMeetingId && m.id === ev.crmMeetingId) ||
            (m.google_event_id === ev.googleEventId &&
              (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower)),
        );
        const related = match?.brand_id
          ? `b:${match.brand_id}`
          : match?.investor_id
            ? `i:${match.investor_id}`
            : '';
        return {
          event: ev,
          selected: !match,
          area:
            ev.crmArea ??
            (match ? meetingArea(match) : defaultArea),
          assigneeId: match?.assignee_id ?? access.uid,
          related,
          alreadyLinked: Boolean(match),
        };
      });

      setImportRows(drafts);
      setImportModalOpen(true);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo leer tu Google Calendar.',
      );
    } finally {
      setImportBusy(false);
    }
  }

  async function handleConfirmImport() {
    const selected = importRows.filter((row) => row.selected);
    if (selected.length === 0) {
      toast.error('Seleccioná al menos un evento para importar.');
      return;
    }
    setImportBusy(true);
    try {
      const payload = selected.map((row) => ({
        googleEventId: row.event.googleEventId,
        crmMeetingId: row.event.crmMeetingId,
        title: row.event.title,
        description: row.event.description,
        location: row.event.location,
        startsAt: row.event.startsAt,
        endsAt: row.event.endsAt,
        status: row.event.status,
        area: row.area,
        brandId: row.related.startsWith('b:') ? row.related.slice(2) : null,
        investorId: row.related.startsWith('i:') ? row.related.slice(2) : null,
        assigneeId: row.assigneeId || access.uid,
      }));
      const res = await syncImportedCalendarMeetings(access, data.meetings, payload);
      await refreshTables(['meetings', 'audit_logs']);
      setImportModalOpen(false);
      toast.success(
        `Google Calendar sincronizado: ${res.inserted} reuniones nuevas y ${res.updated} actualizadas.`,
      );
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron importar los eventos.');
    } finally {
      setImportBusy(false);
    }
  }

  const pushCandidates = useMemo(() => {
    if (isTask) return [];
    return filtered.filter((m) => m.status !== 'Cancelada');
  }, [filtered, isTask]);

  function handleOpenPushModal() {
    const myLower = access.email.toLowerCase();
    const defaultSelected = pushCandidates
      .filter(
        (m) =>
          m.status === 'Pendiente' &&
          (!m.google_event_id || m.google_calendar_email?.toLowerCase() === myLower),
      )
      .map((m) => m.id);
    setPushSelectedIds(defaultSelected.length > 0 ? defaultSelected : pushCandidates.map((m) => m.id));
    setPushModalOpen(true);
  }

  async function pushMeetingsToGoogle(meetingsToSync: RecordData[]) {
    if (meetingsToSync.length === 0) return;
    let token = await ensureGoogleToken();
    if (!token) return;

    const myLower = access.email.toLowerCase();
    let syncedCount = 0;

    for (const m of meetingsToSync) {
      const relatedLabel = entityLabel(m);
      const area = meetingArea(m);
      const canUpdateOwnGoogleEvent =
        Boolean(m.google_event_id) &&
        (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower);

      let result: { googleEventId: string; htmlLink?: string };
      try {
        result = await upsertGoogleCalendarEvent(token, {
          googleEventId: canUpdateOwnGoogleEvent ? m.google_event_id : null,
          crmMeetingId: m.id,
          title: m.title ?? 'Reunión CRM',
          description: m.description ?? '',
          location: m.location ?? '',
          startsAt: m.starts_at ?? new Date().toISOString(),
          endsAt: m.ends_at ?? null,
          area,
          status: m.status,
          relatedLabel,
        });
      } catch (err) {
        if (
          err instanceof Error &&
          (err.message === 'CALENDAR_AUTH_EXPIRED' || err.message === 'CALENDAR_MISSING_SCOPES')
        ) {
          const missingScopes = err.message === 'CALENDAR_MISSING_SCOPES';
          if (!missingScopes) clearWorkspaceToken();
          const refreshed = await connectGmail(missingScopes);
          if (!refreshed) {
            throw new Error('Se necesita autorización de Google Calendar para continuar.');
          }
          token = refreshed;
          result = await upsertGoogleCalendarEvent(token, {
            googleEventId: canUpdateOwnGoogleEvent ? m.google_event_id : null,
            crmMeetingId: m.id,
            title: m.title ?? 'Reunión CRM',
            description: m.description ?? '',
            location: m.location ?? '',
            startsAt: m.starts_at ?? new Date().toISOString(),
            endsAt: m.ends_at ?? null,
            area,
            status: m.status,
            relatedLabel,
          });
        } else {
          throw err;
        }
      }

      await saveMeeting(access, m.id, {
        ...m,
        area,
        google_event_id: result.googleEventId,
        google_calendar_email: myLower,
      });
      syncedCount++;
    }

    await refreshTables(['meetings', 'audit_logs']);
    void syncMyCalendarSnapshot(token);
    toast.success(
      syncedCount === 1
        ? 'Reunión sincronizada con tu Google Calendar.'
        : `${syncedCount} reuniones sincronizadas con tu Google Calendar.`,
    );
  }

  async function handleConfirmBulkPush() {
    const selected = pushCandidates.filter((m) => pushSelectedIds.includes(m.id));
    if (selected.length === 0) {
      toast.error('Seleccioná al menos una reunión para enviar a Google Calendar.');
      return;
    }
    setPushBusy(true);
    try {
      await pushMeetingsToGoogle(selected);
      setPushModalOpen(false);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudieron sincronizar las reuniones.',
      );
    } finally {
      setPushBusy(false);
    }
  }

  async function handleConfirmSinglePush() {
    if (!confirmSinglePush) return;
    setPushBusy(true);
    try {
      await pushMeetingsToGoogle([confirmSinglePush]);
      setConfirmSinglePush(null);
    } catch (err) {
      toast.error(
        err instanceof Error ? err.message : 'No se pudo sincronizar la reunión.',
      );
    } finally {
      setPushBusy(false);
    }
  }

  if (loading) return <Loading />;

  const days = new Date(month.getFullYear(), month.getMonth() + 1, 0).getDate();
  const offset = (new Date(month.getFullYear(), month.getMonth(), 1).getDay() + 6) % 7;

  return (
    <>
      <PageTitle
        eyebrow="ORGANIZACIÓN"
        title={isTask ? 'Tareas y seguimientos' : 'Calendario'}
        description={
          isTask
            ? 'Próximos pasos, responsables, prioridades y recordatorios internos.'
            : 'Agenda compartida de reuniones de Formato y Ventas sincronizable con Google Calendar.'
        }
        actions={
          <Button
            onClick={() => {
              setPrefillSlot(null);
              setEditor(null);
            }}
          >
            <Plus size={16} />
            {isTask ? 'Nueva tarea' : 'Nueva reunión'}
          </Button>
        }
      />

      {!isTask && (
        <div className="panel p-4 mb-5 flex flex-wrap items-center justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <CalendarDays size={17} className="text-primary shrink-0" />
              <span className="font-semibold text-sm">Sincronización con Google Calendar</span>
              <span
                className="badge"
                data-tone={gmailToken && !calendarSyncError ? 'success' : 'warning'}
              >
                {gmailToken
                  ? calendarSyncError
                    ? 'Permisos de Calendar incompletos'
                    : `Conectado (${access.email})`
                  : hasMyCalendarSnapshot
                    ? 'Sesión Google por activar'
                    : 'Pendiente de conexión'}
              </span>
            </div>
            <p className="text-xs text-muted-foreground mt-1">
              Cada integrante conecta su cuenta de Google; las reuniones de{' '}
              <strong>Formato</strong> y <strong>Ventas</strong> de todos los usuarios quedan
              visibles en este calendario compartido.
              {!gmailToken && hasMyCalendarSnapshot
                ? ' Al recargar la página Google pide un clic para reactivar la sincronización en vivo.'
                : ''}
            </p>
            {gmailToken && calendarSyncError && (
              <div className="mt-1.5 flex flex-wrap items-center gap-2 text-xs">
                <span className="text-primary font-medium">{calendarSyncError}</span>
                {calendarSyncError.includes('Google Cloud') && (
                  <a
                    href={GOOGLE_CALENDAR_API_CONSOLE_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="underline font-semibold text-primary hover:opacity-80"
                  >
                    Habilitar API en Google Cloud
                  </a>
                )}
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {!gmailToken && (
              <Button variant="outline" size="sm" onClick={() => void connectGmail(true)}>
                <RefreshCw size={14} />
                {hasMyCalendarSnapshot ? 'Activar Google Calendar' : 'Conectar Google Calendar'}
              </Button>
            )}
            {gmailToken && calendarSyncError && (
              calendarSyncError.includes('Google Cloud') ? (
                <Button variant="outline" size="sm" onClick={() => void syncMyCalendarSnapshot()}>
                  <RefreshCw size={14} />
                  Reintentar sincronización
                </Button>
              ) : (
                <Button variant="outline" size="sm" onClick={() => void connectGmail(true)}>
                  <RefreshCw size={14} />
                  Autorizar permisos de Calendar
                </Button>
              )
            )}
            <Button
              variant="outline"
              size="sm"
              disabled={importBusy || pushBusy}
              onClick={() => void handleOpenImportModal()}
            >
              {importBusy ? (
                <LoaderCircle size={14} className="animate-spin" />
              ) : (
                <CloudDownload size={14} />
              )}
              Importar de mi Google Calendar
            </Button>
            <Button
              variant="outline"
              size="sm"
              disabled={importBusy || pushBusy || pushCandidates.length === 0}
              onClick={handleOpenPushModal}
            >
              <CloudUpload size={14} />
              Enviar CRM a mi Google Calendar
            </Button>
          </div>
        </div>
      )}

      <div className="flex flex-wrap justify-between items-center gap-3 mb-5">
        <div className="flex flex-wrap items-center gap-2">
          <select
            aria-label="Filtrar estado"
            className="field w-auto"
            value={status}
            onChange={(e) => {
              setStatus(e.target.value);
              setPage(0);
            }}
          >
            <option value="">Todos los estados</option>
            {(isTask
              ? ['Pendiente', 'En curso', 'Completada']
              : ['Pendiente', 'Realizada', 'Cancelada']
            ).map((s) => (
              <option key={s}>{s}</option>
            ))}
          </select>

          {!isTask && (
            <>
              <select
                aria-label="Filtrar sector"
                className="field w-auto"
                value={areaFilter}
                onChange={(e) => {
                  setAreaFilter(e.target.value as '' | CrmArea);
                  setPage(0);
                }}
              >
                <option value="">Todos los sectores</option>
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>

              <select
                aria-label="Filtrar usuario"
                className="field w-auto"
                value={userFilter}
                onChange={(e) => {
                  setUserFilter(e.target.value);
                  setPage(0);
                }}
              >
                <option value="">Todos los usuarios</option>
                {data.profiles.map((p) => {
                  const uid = p.uid ?? p.id;
                  return (
                    <option key={uid} value={uid}>
                      {p.display_name || p.email}
                    </option>
                  );
                })}
              </select>
            </>
          )}
        </div>

        <div className="flex flex-wrap gap-2">
          <Button
            variant={view === 'list' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setView('list')}
          >
            <List size={15} />
            Listado
          </Button>
          <Button
            variant={view === 'month' ? 'primary' : 'outline'}
            size="sm"
            onClick={() => setView('month')}
          >
            <CalendarDays size={15} />
            Calendario
          </Button>
          {!isTask && (
            <Button
              variant={view === 'live' ? 'primary' : 'outline'}
              size="sm"
              onClick={() => setView('live')}
            >
              <CalendarClock size={15} />
              Agenda en vivo
            </Button>
          )}
        </div>
      </div>

      {!isTask && view === 'live' ? (
        <LiveAvailabilityBoard
          mode="full"
          dateStr={liveDate}
          onDateChange={setLiveDate}
          onScheduleSlot={(start, end, uid) => {
            setPrefillSlot({ start, end, assigneeId: uid });
            setEditor(null);
          }}
        />
      ) : view === 'month' ? (
        <div className="panel overflow-hidden">
          <div className="p-4 border-b flex items-center justify-between">
            <Button
              variant="ghost"
              size="icon"
              aria-label="Mes anterior"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() - 1, 1))}
            >
              <ChevronLeft size={18} />
            </Button>
            <h2 className="font-semibold capitalize">
              {new Intl.DateTimeFormat('es-AR', { month: 'long', year: 'numeric' }).format(month)}
            </h2>
            <Button
              variant="ghost"
              size="icon"
              aria-label="Mes siguiente"
              onClick={() => setMonth(new Date(month.getFullYear(), month.getMonth() + 1, 1))}
            >
              <ChevronRight size={18} />
            </Button>
          </div>
          <div className="calendar-grid bg-secondary text-xs font-semibold text-muted-foreground">
            {['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'].map((d) => (
              <div key={d} className="p-2 text-center">
                {d}
              </div>
            ))}
          </div>
          <div className="calendar-grid">
            {Array.from({ length: offset }).map((_, i) => (
              <div key={`empty-${i}`} className="calendar-day bg-secondary/30" />
            ))}
            {Array.from({ length: days }).map((_, i) => {
              const day = i + 1;
              const datePrefix = `${month.getFullYear()}-${String(month.getMonth() + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
              const dayItems = filtered.filter((r) =>
                (r.due_at ?? r.starts_at ?? '').startsWith(datePrefix),
              );
              return (
                <div key={day} className="calendar-day">
                  <span className="text-xs font-semibold text-muted-foreground">{day}</span>
                  <div className="space-y-1 mt-1">
                    {dayItems.map((item) => {
                      const areaTag = !isTask ? (meetingArea(item) === 'ventas' ? 'V' : 'F') : '';
                      return (
                        <button
                          key={item.id}
                          type="button"
                          onClick={() => setEditor(item)}
                          className="w-full text-left text-[11px] bg-accent text-primary px-1.5 py-1 rounded truncate font-semibold calendar-event"
                          title={`${item.title}${!isTask ? ` · ${areaNames[meetingArea(item)]}` : ''}`}
                        >
                          {areaTag ? `[${areaTag}] ` : ''}
                          {item.title}
                        </button>
                      );
                    })}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        <div className="panel">
          {!filtered.length ? (
            <Empty
              title={isTask ? 'Sin tareas registradas' : 'Sin reuniones agendadas'}
              action={() => setEditor(null)}
            />
          ) : (
            <div className="divide-y">
              {pageRows.map((r) => {
                const linkedName = entityLabel(r);
                const done = r.status === 'Completada' || r.status === 'Realizada';
                const area = !isTask ? meetingArea(r) : null;
                return (
                  <div key={r.id} className="p-4 flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <p className={`font-semibold text-sm ${done ? 'line-through text-muted-foreground' : ''}`}>
                          {r.title}
                        </p>
                        {area && (
                          <span
                            className="badge"
                            data-tone={area === 'ventas' ? 'primary' : ''}
                          >
                            {areaNames[area]}
                          </span>
                        )}
                        {!isTask && r.google_event_id && (
                          <span
                            className="badge"
                            data-tone="success"
                            title={
                              r.google_calendar_email
                                ? `Sincronizada con ${r.google_calendar_email}`
                                : 'Sincronizada con Google Calendar'
                            }
                          >
                            Google Calendar
                            {r.google_calendar_email ? ` · ${r.google_calendar_email.split('@')[0]}` : ''}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-muted-foreground mt-1">
                        {dateLabel(r.due_at ?? r.starts_at, true)} · Responsable:{' '}
                        {authorName(r.assignee_id)}
                        {r.priority ? ` · Prioridad ${r.priority}` : ''}
                        {r.location ? ` · ${r.location}` : ''}
                      </p>
                      {linkedName && (
                        <button
                          type="button"
                          onClick={() =>
                            navigate(
                              r.brand_id ? `/marcas/${r.brand_id}` : `/inversores/${r.investor_id}`,
                            )
                          }
                          className="text-xs text-primary font-semibold mt-1 hover:underline"
                        >
                          {linkedName}
                        </button>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <Status value={r.status} />
                      {!isTask && (
                        <Button
                          variant="ghost"
                          size="icon"
                          aria-label="Sincronizar con Google Calendar"
                          title="Enviar o actualizar en mi Google Calendar"
                          onClick={() => setConfirmSinglePush(r)}
                        >
                          <CalendarPlus size={15} />
                        </Button>
                      )}
                      {!done && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void complete(r)}
                        >
                          <Check size={14} />
                          {isTask ? 'Completar' : 'Realizada'}
                        </Button>
                      )}
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Editar"
                        onClick={() => setEditor(r)}
                      >
                        <Pencil size={15} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label="Eliminar"
                        onClick={() => {
                          setAlsoDeleteGoogle(false);
                          setRemoving(r);
                        }}
                      >
                        <Trash2 size={15} />
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
          <Pager page={page} count={filtered.length} onChange={setPage} />
        </div>
      )}

      {editor !== false && (
        <EditorModal
          table={table}
          {...(editor ? { record: editor } : {})}
          {...(!editor && prefillSlot
            ? {
                initialMeetingStart: prefillSlot.start,
                initialMeetingEnd: prefillSlot.end,
                initialAssigneeId: prefillSlot.assigneeId,
              }
            : {})}
          open
          onClose={() => {
            setEditor(false);
            setPrefillSlot(null);
          }}
        />
      )}

      {/* Modal Importar desde Google Calendar */}
      <Modal
        open={importModalOpen}
        onClose={() => !importBusy && setImportModalOpen(false)}
        title="Importar eventos desde Google Calendar"
        description={`Eventos de ${access.email} (últimos 7 días y próximos 60 días). Al importarlos quedarán compartidos para todo el equipo.`}
        maxWidth="max-w-4xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3 bg-secondary/50 p-3 rounded-lg">
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold">Sector predeterminado:</span>
              <select
                aria-label="Sector predeterminado para importación"
                className="field w-auto"
                value={importDefaultArea}
                onChange={(e) => setImportDefaultArea(e.target.value as CrmArea)}
              >
                <option value="formato">Formato</option>
                <option value="ventas">Ventas</option>
              </select>
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() =>
                  setImportRows((prev) =>
                    prev.map((row) => ({ ...row, area: importDefaultArea })),
                  )
                }
              >
                Aplicar a todos
              </Button>
            </div>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setImportRows((prev) => prev.map((row) => ({ ...row, selected: true })))
                }
              >
                Seleccionar todos
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() =>
                  setImportRows((prev) => prev.map((row) => ({ ...row, selected: false })))
                }
              >
                Limpiar selección
              </Button>
            </div>
          </div>

          {importRows.length === 0 ? (
            <Empty title="Sin eventos en ese rango de fechas">
              <span>No se encontraron eventos entre los últimos 7 días y los próximos 60 días.</span>
            </Empty>
          ) : (
            <div className="divide-y max-h-[55vh] overflow-y-auto border rounded-lg">
              {importRows.map((row, idx) => (
                <div
                  key={row.event.googleEventId}
                  className="p-3 flex flex-wrap items-center justify-between gap-3"
                >
                  <label className="flex items-start gap-3 min-w-[220px] flex-1 cursor-pointer">
                    <input
                      type="checkbox"
                      className="accent-primary size-4 mt-1"
                      checked={row.selected}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        setImportRows((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, selected: checked } : it)),
                        );
                      }}
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-semibold flex flex-wrap items-center gap-2">
                        <span>{row.event.title}</span>
                        {row.alreadyLinked && (
                          <span className="badge" data-tone="success">
                            Ya en CRM · actualizar
                          </span>
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {dateLabel(row.event.startsAt, true)}
                        {row.event.location ? ` · ${row.event.location}` : ''}
                      </p>
                    </div>
                  </label>

                  <div className="flex flex-wrap items-center gap-2">
                    <select
                      aria-label="Sector del evento"
                      className="field w-auto text-xs"
                      value={row.area}
                      onChange={(e) => {
                        const nextArea = e.target.value as CrmArea;
                        setImportRows((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, area: nextArea } : it)),
                        );
                      }}
                    >
                      <option value="formato">Formato</option>
                      <option value="ventas">Ventas</option>
                    </select>

                    <select
                      aria-label="Responsable del evento"
                      className="field w-auto text-xs"
                      value={row.assigneeId}
                      onChange={(e) => {
                        const nextUid = e.target.value;
                        setImportRows((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, assigneeId: nextUid } : it)),
                        );
                      }}
                    >
                      {data.profiles.map((p) => {
                        const uid = p.uid ?? p.id;
                        return (
                          <option key={uid} value={uid}>
                            {p.display_name || p.email}
                          </option>
                        );
                      })}
                    </select>

                    <select
                      aria-label="Vincular marca o inversor"
                      className="field w-auto text-xs max-w-[180px]"
                      value={row.related}
                      onChange={(e) => {
                        const rel = e.target.value;
                        setImportRows((prev) =>
                          prev.map((it, i) => (i === idx ? { ...it, related: rel } : it)),
                        );
                      }}
                    >
                      <option value="">Sin ficha vinculada</option>
                      <optgroup label="Marcas (Formato)">
                        {data.brands.map((b) => (
                          <option key={b.id} value={`b:${b.id}`}>
                            {b.name}
                          </option>
                        ))}
                      </optgroup>
                      <optgroup label="Inversores (Ventas)">
                        {data.investors.map((inv) => (
                          <option key={inv.id} value={`i:${inv.id}`}>
                            {inv.name}
                          </option>
                        ))}
                      </optgroup>
                    </select>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={importBusy}
              onClick={() => setImportModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={importBusy || importRows.filter((r) => r.selected).length === 0}
              onClick={() => void handleConfirmImport()}
            >
              {importBusy ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <CloudDownload size={15} />
              )}
              Importar {importRows.filter((r) => r.selected).length} reuniones al CRM
            </Button>
          </div>
        </div>
      </Modal>

      {/* Modal Confirmar Envío a Google Calendar */}
      <Modal
        open={pushModalOpen}
        onClose={() => !pushBusy && setPushModalOpen(false)}
        title="Confirmar envío de reuniones a Google Calendar"
        description={`Revisá qué reuniones de Formato y Ventas querés crear o actualizar en tu Google Calendar (${access.email}).`}
        maxWidth="max-w-3xl"
      >
        <div className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 bg-secondary/50 p-3 rounded-lg text-xs">
            <span>
              Mostrando {pushCandidates.length} reuniones activas según los filtros actuales.
            </span>
            <div className="flex gap-2">
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPushSelectedIds(pushCandidates.map((m) => m.id))}
              >
                Seleccionar todas
              </Button>
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => setPushSelectedIds([])}
              >
                Ninguna
              </Button>
            </div>
          </div>

          <div className="divide-y max-h-[50vh] overflow-y-auto border rounded-lg">
            {pushCandidates.map((m) => {
              const checked = pushSelectedIds.includes(m.id);
              const area = meetingArea(m);
              const isUpdate =
                Boolean(m.google_event_id) &&
                (!m.google_calendar_email ||
                  m.google_calendar_email.toLowerCase() === access.email.toLowerCase());
              return (
                <label
                  key={m.id}
                  className="p-3 flex items-start justify-between gap-3 cursor-pointer hover:bg-secondary/40"
                >
                  <div className="flex items-start gap-3">
                    <input
                      type="checkbox"
                      className="accent-primary size-4 mt-1"
                      checked={checked}
                      onChange={(e) => {
                        if (e.target.checked) {
                          setPushSelectedIds((prev) => [...prev, m.id]);
                        } else {
                          setPushSelectedIds((prev) => prev.filter((id) => id !== m.id));
                        }
                      }}
                    />
                    <div>
                      <p className="text-sm font-semibold flex flex-wrap items-center gap-2">
                        <span>{m.title}</span>
                        <span className="badge" data-tone={area === 'ventas' ? 'primary' : ''}>
                          {areaNames[area]}
                        </span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {dateLabel(m.starts_at, true)} · Responsable: {authorName(m.assignee_id)}
                      </p>
                    </div>
                  </div>
                  <span className="badge shrink-0" data-tone={isUpdate ? 'success' : 'warning'}>
                    {isUpdate ? 'Actualizar evento' : 'Crear evento'}
                  </span>
                </label>
              );
            })}
          </div>

          <div className="flex justify-end gap-2 border-t pt-4">
            <Button
              type="button"
              variant="outline"
              disabled={pushBusy}
              onClick={() => setPushModalOpen(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              disabled={pushBusy || pushSelectedIds.length === 0}
              onClick={() => void handleConfirmBulkPush()}
            >
              {pushBusy ? (
                <LoaderCircle size={15} className="animate-spin" />
              ) : (
                <CloudUpload size={15} />
              )}
              Confirmar envío a Google Calendar ({pushSelectedIds.length})
            </Button>
          </div>
        </div>
      </Modal>

      {/* Confirmación explícita individual antes de modificar Google Calendar */}
      <ConfirmDialog
        open={!!confirmSinglePush}
        onClose={() => !pushBusy && setConfirmSinglePush(null)}
        onConfirm={() => void handleConfirmSinglePush()}
        title="¿Confirmás sincronizar esta reunión con tu Google Calendar?"
        description={
          confirmSinglePush
            ? `Se ${
                confirmSinglePush.google_event_id &&
                confirmSinglePush.google_calendar_email?.toLowerCase() ===
                  access.email.toLowerCase()
                  ? 'actualizará'
                  : 'creará'
              } el evento «${confirmSinglePush.title}» (${
                areaNames[meetingArea(confirmSinglePush)]
              }) en tu Google Calendar (${access.email}).`
            : ''
        }
        confirmLabel="Confirmar y sincronizar"
        busy={pushBusy}
      />

      <ConfirmDialog
        open={!!removing}
        onClose={() => {
          setRemoving(null);
          setAlsoDeleteGoogle(false);
        }}
        onConfirm={confirmRemove}
        title={`¿Eliminar ${isTask ? 'tarea' : 'reunión'}?`}
        description="El registro de eliminación quedará en el historial de actividad."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      >
        {!isTask &&
          removing?.google_event_id &&
          String(removing.google_calendar_email ?? '').toLowerCase() ===
            access.email.toLowerCase() && (
            <label className="flex items-center gap-2 text-xs text-foreground mt-3 pt-3 border-t cursor-pointer">
              <input
                type="checkbox"
                className="accent-primary size-4"
                checked={alsoDeleteGoogle}
                onChange={(e) => setAlsoDeleteGoogle(e.target.checked)}
              />
              Eliminar también el evento de mi Google Calendar ({access.email})
            </label>
          )}
      </ConfirmDialog>
    </>
  );
}
