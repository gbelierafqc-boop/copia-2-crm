import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  CalendarCheck2,
  CalendarClock,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  LoaderCircle,
  Plus,
  RefreshCw,
} from 'lucide-react';
import { toast } from 'sonner';
import {
  buildTeamDayAvailability,
  computeSuggestedSlots,
  findConflicts,
  formatHourRange,
  localDateKey,
  localDayBounds,
  type BusyBlock,
} from '../../lib/crm/availability';
import {
  fetchGoogleCalendarEvents,
  fetchGoogleCalendarFreeBusy,
  GOOGLE_CALENDAR_API_CONSOLE_URL,
  type FreeBusyCalendarResult,
  type GoogleCalendarEventItem,
} from '../../lib/crm/calendar';
import { useCrm } from '../../lib/crm/CrmContext';
import { Button } from './Common';

function sourceLabel(block: BusyBlock): string {
  if (block.source === 'google_live') return 'Google Calendar';
  if (block.source === 'google_snapshot') return 'Google sincronizado';
  if (block.source === 'crm_ventas') return 'CRM · Ventas';
  return 'CRM · Formato';
}

function sourceTone(block: BusyBlock): string {
  if (block.source === 'crm_ventas') return 'primary';
  if (block.source === 'crm_formato') return 'warning';
  return 'success';
}

export function LiveAvailabilityBoard({
  mode,
  dateStr,
  onDateChange,
  slotStart,
  slotEnd,
  assigneeId,
  onPickSlot,
  onScheduleSlot,
}: {
  mode: 'modal' | 'full';
  dateStr: string;
  onDateChange?: (nextDate: string) => void;
  slotStart?: Date | null;
  slotEnd?: Date | null;
  assigneeId?: string | null;
  onPickSlot?: (startLocalInput: string, endLocalInput: string) => void;
  onScheduleSlot?: (startLocalInput: string, endLocalInput: string, uid: string | null) => void;
}) {
  const {
    access,
    data,
    gmailToken,
    connectGmail,
    clearWorkspaceToken,
    calendarSyncError,
    syncMyCalendarSnapshot,
  } = useCrm();

  const [loadingLive, setLoadingLive] = useState(false);
  const [liveError, setLiveError] = useState<string | null>(null);
  const [lastCheckedAt, setLastCheckedAt] = useState<Date | null>(null);
  const [liveOwnEvents, setLiveOwnEvents] = useState<GoogleCalendarEventItem[] | undefined>(
    undefined,
  );
  const [liveFreeBusy, setLiveFreeBusy] = useState<Record<string, FreeBusyCalendarResult>>({});

  const allTeamEmails = useMemo(() => {
    const emails = new Set<string>([access.email.toLowerCase()]);
    data.authorized_users.forEach((u) => {
      if (u.active !== false && u.email) emails.add(String(u.email).trim().toLowerCase());
    });
    data.profiles.forEach((p) => {
      if (p.email) emails.add(String(p.email).trim().toLowerCase());
    });
    return Array.from(emails);
  }, [access.email, data.authorized_users, data.profiles]);

  const loadLiveGoogleForDay = useCallback(
    async (explicitConnect = false) => {
      let token = gmailToken;
      if (!token) {
        if (!explicitConnect) return;
        token = await connectGmail(true);
      }
      if (!token) return;

      setLoadingLive(true);
      setLiveError(null);
      try {
        const { start, end } = localDayBounds(dateStr);
        const timeMin = start.toISOString();
        const timeMax = end.toISOString();

        const ownEvents = await fetchGoogleCalendarEvents(token, {
          timeMin,
          timeMax,
          maxResults: 100,
        });

        let freeBusy: Record<string, FreeBusyCalendarResult> = {};
        let freeBusyMissingScopes = false;
        try {
          freeBusy = await fetchGoogleCalendarFreeBusy(token, allTeamEmails, timeMin, timeMax);
        } catch (fbErr) {
          if (fbErr instanceof Error && fbErr.message === 'CALENDAR_AUTH_EXPIRED') {
            throw fbErr;
          }
          if (fbErr instanceof Error && fbErr.message === 'CALENDAR_MISSING_SCOPES') {
            freeBusyMissingScopes = true;
          }
        }

        setLiveOwnEvents(ownEvents);
        setLiveFreeBusy(freeBusy);
        setLastCheckedAt(new Date());

        if (freeBusyMissingScopes) {
          setLiveError(
            'Tu cuenta está conectada, pero falta autorizar el permiso de disponibilidad (Free/Busy) de Google Calendar para ver al equipo en vivo.',
          );
        }

        if (explicitConnect) {
          void syncMyCalendarSnapshot(token);
        }
      } catch (err) {
        if (err instanceof Error && err.message === 'CALENDAR_AUTH_EXPIRED') {
          clearWorkspaceToken();
          setLiveOwnEvents(undefined);
          setLiveFreeBusy({});
          setLiveError('Tu sesión temporal de Google venció. Volvé a conectar tu cuenta.');
          if (explicitConnect) {
            toast.error('Volvé a conectar Google para consultar tu agenda en tiempo real.');
          }
        } else if (err instanceof Error && err.message === 'CALENDAR_MISSING_SCOPES') {
          setLiveOwnEvents(undefined);
          setLiveFreeBusy({});
          setLiveError(
            'Tu cuenta Google se conectó sin los permisos de Google Calendar. Tocá "Autorizar permisos de Calendar" y tildá las casillas de acceso.',
          );
        } else if (err instanceof Error && err.message === 'CALENDAR_API_DISABLED') {
          setLiveError(
            'La API de Google Calendar no está habilitada en el proyecto de Google Cloud.',
          );
        } else {
          setLiveError(
            err instanceof Error
              ? err.message
              : 'No se pudo consultar Google Calendar en este momento.',
          );
        }
      } finally {
        setLoadingLive(false);
      }
    },
    [
      allTeamEmails,
      clearWorkspaceToken,
      connectGmail,
      dateStr,
      gmailToken,
      syncMyCalendarSnapshot,
    ],
  );

  useEffect(() => {
    if (gmailToken) {
      void loadLiveGoogleForDay(false);
    } else {
      setLiveOwnEvents(undefined);
      setLiveFreeBusy({});
    }
  }, [gmailToken, dateStr, loadLiveGoogleForDay]);

  const agendas = useMemo(
    () =>
      buildTeamDayAvailability({
        dateStr,
        profiles: data.profiles,
        authorizedUsers: data.authorized_users,
        meetings: data.meetings,
        teamCalendars: data.team_calendars,
        liveFreeBusy,
        liveOwnEvents,
        currentUserEmail: access.email,
      }),
    [
      access.email,
      data.authorized_users,
      data.meetings,
      data.profiles,
      data.team_calendars,
      dateStr,
      liveFreeBusy,
      liveOwnEvents,
    ],
  );

  const suggestedSlots = useMemo(
    () => computeSuggestedSlots(agendas, dateStr, assigneeId ?? null),
    [agendas, assigneeId, dateStr],
  );

  const slotChecks = useMemo(() => {
    if (!slotStart || !slotEnd) return null;
    return agendas.map((ag) => ({
      agenda: ag,
      conflicts: findConflicts(ag, slotStart, slotEnd),
    }));
  }, [agendas, slotEnd, slotStart]);

  const targetCheck = useMemo(() => {
    if (!slotChecks || !assigneeId) return null;
    return slotChecks.find((c) => c.agenda.uid === assigneeId) ?? null;
  }, [assigneeId, slotChecks]);

  const freeUsersCount = slotChecks
    ? slotChecks.filter((c) => c.conflicts.length === 0).length
    : agendas.length;

  function toLocalInput(hour: number): { start: string; end: string } {
    const pad = (n: number) => String(n).padStart(2, '0');
    const endHour = Math.min(hour + 1, 23);
    return {
      start: `${dateStr}T${pad(hour)}:00`,
      end: `${dateStr}T${pad(endHour)}:00`,
    };
  }

  function shiftDate(deltaDays: number) {
    if (!onDateChange) return;
    const d = new Date(`${dateStr}T12:00:00`);
    d.setDate(d.getDate() + deltaDays);
    onDateChange(localDateKey(d));
  }

  const formattedDay = useMemo(() => {
    const d = new Date(`${dateStr}T12:00:00`);
    if (Number.isNaN(d.getTime())) return dateStr;
    return new Intl.DateTimeFormat('es-AR', {
      weekday: 'long',
      day: '2-digit',
      month: 'long',
    }).format(d);
  }, [dateStr]);

  return (
    <div className={mode === 'modal' ? 'rounded-lg border bg-secondary/25 p-4 space-y-4' : 'space-y-5'}>
      {/* Header / Live sync bar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-sm font-semibold flex items-center gap-2">
            <CalendarClock size={16} className="text-primary shrink-0" />
            <span>
              {mode === 'modal'
                ? 'Disponibilidad en tiempo real · Google Calendar + CRM'
                : 'Agenda en tiempo real de todo el equipo'}
            </span>
            {loadingLive && <LoaderCircle size={14} className="animate-spin text-primary" />}
          </p>
          <p className="text-xs text-muted-foreground capitalize mt-0.5">
            {formattedDay}
            {lastCheckedAt
              ? ` · Actualizado ${new Intl.DateTimeFormat('es-AR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                }).format(lastCheckedAt)}`
              : ''}
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {mode === 'full' && onDateChange && (
            <div className="flex items-center gap-1">
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Día anterior"
                onClick={() => shiftDate(-1)}
              >
                <ChevronLeft size={15} />
              </Button>
              <input
                type="date"
                aria-label="Fecha de agenda"
                className="field w-auto"
                value={dateStr}
                onChange={(e) => e.target.value && onDateChange(e.target.value)}
              />
              <Button
                type="button"
                variant="outline"
                size="sm"
                onClick={() => onDateChange(localDateKey(new Date()))}
              >
                Hoy
              </Button>
              <Button
                type="button"
                variant="outline"
                size="icon"
                aria-label="Día siguiente"
                onClick={() => shiftDate(1)}
              >
                <ChevronRight size={15} />
              </Button>
            </div>
          )}

          {gmailToken ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingLive}
              onClick={() => void loadLiveGoogleForDay(true)}
            >
              <RefreshCw size={14} className={loadingLive ? 'animate-spin' : ''} />
              Actualizar en vivo
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              disabled={loadingLive}
              onClick={() => void loadLiveGoogleForDay(true)}
            >
              <RefreshCw size={14} />
              Conectar Google Calendar
            </Button>
          )}
        </div>
      </div>

      {(liveError || calendarSyncError) && (
        <div className="rounded-md border border-primary/30 bg-accent/60 px-3 py-2 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <span>{liveError || calendarSyncError}</span>
            {(liveError || calendarSyncError || '').includes('Google Cloud') && (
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
          {(liveError || calendarSyncError || '').includes('Google Cloud') ? (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void loadLiveGoogleForDay(true)}
            >
              Reintentar
            </Button>
          ) : (
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => void connectGmail(true)}
            >
              Autorizar permisos de Calendar
            </Button>
          )}
        </div>
      )}

      {/* Selected Slot Conflict Verdict (Modal mode) */}
      {mode === 'modal' && slotChecks && slotStart && slotEnd && (
        <div
          className={`rounded-md border px-3.5 py-2.5 text-xs ${
            targetCheck
              ? targetCheck.conflicts.length === 0
                ? 'bg-emerald-500/10 border-emerald-500/30'
                : 'bg-primary/10 border-primary/40'
              : freeUsersCount === agendas.length
                ? 'bg-emerald-500/10 border-emerald-500/30'
                : 'bg-amber-500/10 border-amber-500/30'
          }`}
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 font-semibold">
              {targetCheck ? (
                targetCheck.conflicts.length === 0 ? (
                  <>
                    <CheckCircle2 size={15} className="text-emerald-600 shrink-0" />
                    <span>
                      Horario disponible para {targetCheck.agenda.displayName} (
                      {formatHourRange(slotStart, slotEnd)})
                    </span>
                  </>
                ) : (
                  <>
                    <AlertTriangle size={15} className="text-primary shrink-0" />
                    <span>
                      {targetCheck.agenda.displayName} está ocupado/a en ese horario:{' '}
                      {targetCheck.conflicts[0].title} (
                      {formatHourRange(
                        targetCheck.conflicts[0].start,
                        targetCheck.conflicts[0].end,
                      )}
                      )
                    </span>
                  </>
                )
              ) : (
                <>
                  <CalendarCheck2 size={15} className="text-primary shrink-0" />
                  <span>
                    Horario elegido ({formatHourRange(slotStart, slotEnd)}): {freeUsersCount} de{' '}
                    {agendas.length} usuarios libres
                  </span>
                </>
              )}
            </div>
            <span className="text-muted-foreground">
              {freeUsersCount}/{agendas.length} libres en el equipo
            </span>
          </div>
        </div>
      )}

      {/* Clickable free hour suggestions (Modal mode) */}
      {mode === 'modal' && onPickSlot && (
        <div>
          <p className="text-xs font-semibold text-muted-foreground mb-2">
            Horarios del día (tocá un horario libre para seleccionarlo):
          </p>
          <div className="flex flex-wrap gap-1.5">
            {suggestedSlots.map((slot) => {
              const chosen =
                slotStart &&
                slotStart.getHours() === slot.hour &&
                slotStart.getMinutes() === 0;
              return (
                <button
                  key={slot.hour}
                  type="button"
                  onClick={() => {
                    const next = toLocalInput(slot.hour);
                    onPickSlot(next.start, next.end);
                  }}
                  className={`px-2.5 py-1 rounded text-xs font-semibold border transition-colors ${
                    chosen
                      ? 'bg-primary text-primary-foreground border-primary'
                      : slot.allFree
                        ? 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 hover:bg-emerald-500/20'
                        : slot.targetFree
                          ? 'bg-card text-foreground border-input hover:bg-secondary'
                          : 'bg-secondary/60 text-muted-foreground border-transparent line-through opacity-75 hover:opacity-100'
                  }`}
                  title={
                    slot.allFree
                      ? 'Todo el equipo libre'
                      : slot.targetFree
                        ? 'Responsable libre (otro usuario ocupado)'
                        : 'Ocupado en este horario'
                  }
                >
                  {slot.label}
                  {slot.allFree ? ' · Libre' : !slot.targetFree ? ' · Ocup.' : ''}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Team Members Real-Time Agenda Grid */}
      <div
        className={
          mode === 'full'
            ? 'grid md:grid-cols-2 xl:grid-cols-3 gap-4'
            : 'grid sm:grid-cols-2 gap-3 max-h-60 overflow-y-auto pr-1'
        }
      >
        {agendas.map((ag) => {
          const check = slotChecks?.find((c) => c.agenda.key === ag.key);
          const isBusyAtChoice = Boolean(check && check.conflicts.length > 0);
          return (
            <div
              key={ag.key}
              className={`panel p-4 flex flex-col gap-3 ${
                mode === 'modal' && assigneeId && ag.uid === assigneeId
                  ? 'border-primary/60'
                  : ''
              }`}
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-sm truncate">
                    {ag.displayName}
                    {ag.email === access.email.toLowerCase() ? ' (Vos)' : ''}
                  </p>
                  <p className="text-[11px] text-muted-foreground truncate">{ag.email}</p>
                </div>

                <div className="flex flex-col items-end gap-1 shrink-0">
                  <span
                    className="badge"
                    data-tone={
                      ag.googleMode === 'live'
                        ? 'success'
                        : ag.googleMode === 'snapshot'
                          ? 'warning'
                          : ''
                    }
                    title={
                      ag.lastSyncedAt
                        ? `Última sincronización: ${new Date(ag.lastSyncedAt).toLocaleString('es-AR')}`
                        : undefined
                    }
                  >
                    {ag.googleMode === 'live'
                      ? 'Google en vivo'
                      : ag.googleMode === 'snapshot'
                        ? 'Google sincronizado'
                        : 'Solo CRM'}
                  </span>
                  {mode === 'modal' && check && (
                    <span
                      className="badge"
                      data-tone={isBusyAtChoice ? 'primary' : 'success'}
                    >
                      {isBusyAtChoice ? 'Ocupado' : 'Disponible'}
                    </span>
                  )}
                </div>
              </div>

              {/* Busy events list for this user on selected day */}
              {ag.blocks.length === 0 ? (
                <div className="rounded bg-emerald-500/10 border border-emerald-500/20 px-3 py-2 text-xs text-emerald-700 flex items-center gap-1.5">
                  <CheckCircle2 size={14} className="shrink-0" />
                  <span>Agenda libre todo el día</span>
                </div>
              ) : (
                <div className="space-y-1.5">
                  {ag.blocks.map((block) => (
                    <div
                      key={block.id}
                      className="rounded border bg-secondary/40 px-2.5 py-1.5 text-xs flex items-start justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="font-semibold truncate" title={block.title}>
                          {block.title}
                        </p>
                        <p className="text-[11px] text-muted-foreground flex items-center gap-1">
                          <Clock size={11} className="shrink-0" />
                          {formatHourRange(block.start, block.end)}
                        </p>
                      </div>
                      <span className="badge shrink-0" data-tone={sourceTone(block)}>
                        {sourceLabel(block)}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              {/* Full mode: quick schedule hourly buttons for this user */}
              {mode === 'full' && onScheduleSlot && (
                <div className="pt-2 border-t mt-auto">
                  <p className="text-[11px] font-semibold text-muted-foreground mb-2">
                    Disponibilidad por hora (clic para agendar):
                  </p>
                  <div className="grid grid-cols-4 gap-1.5">
                    {[9, 10, 11, 12, 14, 15, 16, 17, 18, 19].map((hour) => {
                      const pad = (n: number) => String(n).padStart(2, '0');
                      const s = new Date(`${dateStr}T${pad(hour)}:00:00`);
                      const e = new Date(s.getTime() + 60 * 60 * 1000);
                      const busy = findConflicts(ag, s, e).length > 0;
                      return (
                        <button
                          key={hour}
                          type="button"
                          onClick={() => {
                            const next = toLocalInput(hour);
                            onScheduleSlot(next.start, next.end, ag.uid);
                          }}
                          className={`px-1.5 py-1 rounded text-[11px] font-semibold border flex items-center justify-center gap-1 transition-colors ${
                            busy
                              ? 'bg-primary/10 text-primary border-primary/25 opacity-75 hover:opacity-100'
                              : 'bg-emerald-500/10 text-emerald-700 border-emerald-500/30 hover:bg-emerald-500/20'
                          }`}
                          title={
                            busy
                              ? `${pad(hour)}:00 ocupado — clic para revisar o agendar igual`
                              : `Agendar con ${ag.displayName} a las ${pad(hour)}:00`
                          }
                        >
                          {!busy && <Plus size={10} />}
                          {pad(hour)}:00
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
