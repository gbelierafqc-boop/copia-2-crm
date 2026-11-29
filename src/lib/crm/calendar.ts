import firebaseConfig from '../../../firebase-applet-config.json';
import type { CrmArea } from './model';

export const GOOGLE_CALENDAR_API_CONSOLE_URL = `https://console.cloud.google.com/apis/library/calendar-json.googleapis.com?project=${encodeURIComponent(firebaseConfig.projectId)}`;

export interface GoogleCalendarEventItem {
  googleEventId: string;
  title: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt: string;
  isAllDay: boolean;
  status: 'Pendiente' | 'Cancelada';
  htmlLink?: string;
  creatorEmail?: string;
  organizerEmail?: string;
  crmMeetingId?: string;
  crmArea?: CrmArea;
  attendeeEmails?: string[];
}

interface RawGoogleCalendarEvent {
  id?: string;
  summary?: string;
  description?: string;
  location?: string;
  status?: string;
  htmlLink?: string;
  creator?: { email?: string };
  organizer?: { email?: string };
  attendees?: Array<{ email?: string }>;
  start?: { dateTime?: string; date?: string };
  end?: { dateTime?: string; date?: string };
  extendedProperties?: {
    private?: Record<string, string>;
  };
}

function parseGoogleDate(
  point?: { dateTime?: string; date?: string },
  fallbackHour = 9,
): { iso: string; isAllDay: boolean } {
  if (point?.dateTime) {
    const parsed = new Date(point.dateTime);
    if (!Number.isNaN(parsed.getTime())) {
      return { iso: parsed.toISOString(), isAllDay: false };
    }
  }
  if (point?.date) {
    const hourStr = String(fallbackHour).padStart(2, '0');
    const parsed = new Date(`${point.date}T${hourStr}:00:00`);
    if (!Number.isNaN(parsed.getTime())) {
      return { iso: parsed.toISOString(), isAllDay: true };
    }
  }
  return { iso: new Date().toISOString(), isAllDay: false };
}

async function throwCalendarApiError(res: Response, fallback: string): Promise<never> {
  if (res.status === 401) {
    throw new Error('CALENDAR_AUTH_EXPIRED');
  }
  if (res.status === 403) {
    const body = (await res.json().catch(() => null)) as {
      error?: {
        message?: string;
        status?: string;
        errors?: Array<{ reason?: string; message?: string }>;
      };
    } | null;
    const reason = body?.error?.errors?.[0]?.reason ?? '';
    const status = body?.error?.status ?? '';
    const message = body?.error?.message ?? '';

    if (
      reason === 'insufficientPermissions' ||
      status === 'PERMISSION_DENIED' && /insufficient/i.test(message) ||
      /insufficient authentication scopes/i.test(message)
    ) {
      throw new Error('CALENDAR_MISSING_SCOPES');
    }
    if (reason === 'accessNotConfigured' || /has not been used|is disabled/i.test(message)) {
      throw new Error('CALENDAR_API_DISABLED');
    }
    throw new Error(message || fallback);
  }
  throw new Error(fallback);
}

export async function fetchGoogleCalendarEvents(
  accessToken: string,
  options?: { timeMin?: string; timeMax?: string; maxResults?: number },
): Promise<GoogleCalendarEventItem[]> {
  const now = new Date();
  const defaultMin = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const defaultMax = new Date(now.getTime() + 60 * 24 * 60 * 60 * 1000).toISOString();

  const url = new URL('https://www.googleapis.com/calendar/v3/calendars/primary/events');
  url.searchParams.set('singleEvents', 'true');
  url.searchParams.set('orderBy', 'startTime');
  url.searchParams.set('maxResults', String(options?.maxResults ?? 100));
  url.searchParams.set('timeMin', options?.timeMin ?? defaultMin);
  url.searchParams.set('timeMax', options?.timeMax ?? defaultMax);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${accessToken}` },
  });

  if (!res.ok) {
    await throwCalendarApiError(res, 'No se pudieron obtener los eventos de Google Calendar.');
  }

  const data = (await res.json()) as { items?: RawGoogleCalendarEvent[] };
  const items = data.items ?? [];

  return items
    .filter((item): item is RawGoogleCalendarEvent & { id: string } => Boolean(item.id))
    .map((item) => {
      const start = parseGoogleDate(item.start, 9);
      const end = parseGoogleDate(item.end, 10);
      const priv = item.extendedProperties?.private;
      const crmArea =
        priv?.crmArea === 'ventas' || priv?.crmArea === 'formato' ? priv.crmArea : undefined;

      return {
        googleEventId: item.id,
        title: (item.summary ?? '(Sin título)').trim().slice(0, 200),
        description: (item.description ?? '').trim().slice(0, 4000),
        location: (item.location ?? '').trim().slice(0, 240),
        startsAt: start.iso,
        endsAt: end.iso,
        isAllDay: start.isAllDay,
        status: item.status === 'cancelled' ? 'Cancelada' : 'Pendiente',
        htmlLink: item.htmlLink,
        creatorEmail: item.creator?.email?.toLowerCase(),
        organizerEmail: item.organizer?.email?.toLowerCase(),
        crmMeetingId: priv?.crmMeetingId,
        crmArea,
        attendeeEmails: (item.attendees ?? [])
          .map((a) => a.email?.trim().toLowerCase())
          .filter((e): e is string => Boolean(e)),
      };
    });
}

function buildCalendarEventPayload(params: {
  crmMeetingId: string;
  title: string;
  description: string;
  location: string;
  startsAt: string;
  endsAt?: string | null;
  area: CrmArea;
  status?: string;
  relatedLabel?: string | null;
}) {
  const startDate = new Date(params.startsAt);
  const validStart = Number.isNaN(startDate.getTime()) ? new Date() : startDate;

  let endDate = params.endsAt ? new Date(params.endsAt) : null;
  if (!endDate || Number.isNaN(endDate.getTime()) || endDate.getTime() <= validStart.getTime()) {
    endDate = new Date(validStart.getTime() + 60 * 60 * 1000);
  }

  const sectorTag = params.area === 'ventas' ? '[Ventas]' : '[Formato]';
  const cleanTitle = params.title.trim();
  const summary =
    cleanTitle.startsWith('[Formato]') || cleanTitle.startsWith('[Ventas]')
      ? cleanTitle.slice(0, 200)
      : `${sectorTag} ${cleanTitle}`.slice(0, 200);

  const metaLines = [`Sector CRM 300 ARGENTINA: ${params.area === 'ventas' ? 'Ventas' : 'Formato'}`];
  if (params.relatedLabel) {
    metaLines.push(`Ficha vinculada: ${params.relatedLabel}`);
  }
  const baseDesc = params.description.trim();
  const description = baseDesc.includes('CRM 300 ARGENTINA')
    ? baseDesc
    : [baseDesc, metaLines.join('\n')].filter(Boolean).join('\n\n');

  return {
    summary,
    description: description.slice(0, 4000),
    location: params.location.trim().slice(0, 240),
    status: params.status === 'Cancelada' ? 'cancelled' : 'confirmed',
    start: { dateTime: validStart.toISOString() },
    end: { dateTime: endDate.toISOString() },
    extendedProperties: {
      private: {
        crmMeetingId: params.crmMeetingId,
        crmArea: params.area,
      },
    },
  };
}

export async function upsertGoogleCalendarEvent(
  accessToken: string,
  params: {
    googleEventId?: string | null;
    crmMeetingId: string;
    title: string;
    description: string;
    location: string;
    startsAt: string;
    endsAt?: string | null;
    area: CrmArea;
    status?: string;
    relatedLabel?: string | null;
  },
): Promise<{ googleEventId: string; htmlLink?: string }> {
  const body = buildCalendarEventPayload(params);

  if (params.googleEventId) {
    const patchRes = await fetch(
      `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(params.googleEventId)}`,
      {
        method: 'PATCH',
        headers: {
          Authorization: `Bearer ${accessToken}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      },
    );

    if (patchRes.status === 401 || patchRes.status === 403) {
      await throwCalendarApiError(patchRes, 'No se pudo actualizar el evento en Google Calendar.');
    }
    if (patchRes.ok) {
      const updated = (await patchRes.json()) as { id: string; htmlLink?: string };
      return { googleEventId: updated.id, htmlLink: updated.htmlLink };
    }
    if (patchRes.status !== 404 && patchRes.status !== 410) {
      throw new Error('No se pudo actualizar el evento en Google Calendar.');
    }
  }

  const createRes = await fetch(
    'https://www.googleapis.com/calendar/v3/calendars/primary/events',
    {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    },
  );

  if (!createRes.ok) {
    await throwCalendarApiError(createRes, 'No se pudo crear el evento en Google Calendar.');
  }

  const created = (await createRes.json()) as { id: string; htmlLink?: string };
  return { googleEventId: created.id, htmlLink: created.htmlLink };
}

export async function deleteGoogleCalendarEvent(
  accessToken: string,
  googleEventId: string,
): Promise<void> {
  const res = await fetch(
    `https://www.googleapis.com/calendar/v3/calendars/primary/events/${encodeURIComponent(googleEventId)}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${accessToken}` },
    },
  );
  if (res.status === 401 || res.status === 403) {
    await throwCalendarApiError(res, 'No se pudo eliminar el evento de Google Calendar.');
  }
  if (!res.ok && res.status !== 404 && res.status !== 410) {
    throw new Error('No se pudo eliminar el evento de Google Calendar.');
  }
}

export interface FreeBusyCalendarResult {
  busy: Array<{ start: string; end: string }>;
  accessible: boolean;
}

export async function fetchGoogleCalendarFreeBusy(
  accessToken: string,
  emails: string[],
  timeMin: string,
  timeMax: string,
): Promise<Record<string, FreeBusyCalendarResult>> {
  const uniqueEmails = Array.from(
    new Set(emails.map((e) => e.trim().toLowerCase()).filter((e) => e.includes('@'))),
  );
  if (uniqueEmails.length === 0) return {};

  const res = await fetch('https://www.googleapis.com/calendar/v3/freeBusy', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      timeMin,
      timeMax,
      items: uniqueEmails.map((id) => ({ id })),
    }),
  });

  if (!res.ok) {
    await throwCalendarApiError(res, 'No se pudo consultar la disponibilidad en Google Calendar.');
  }

  const data = (await res.json()) as {
    calendars?: Record<
      string,
      {
        busy?: Array<{ start?: string; end?: string }>;
        errors?: Array<{ domain?: string; reason?: string }>;
      }
    >;
  };

  const out: Record<string, FreeBusyCalendarResult> = {};
  for (const email of uniqueEmails) {
    const entry = data.calendars?.[email];
    const hasErrors = Boolean(entry?.errors && entry.errors.length > 0);
    const busy = (entry?.busy ?? [])
      .filter((b): b is { start: string; end: string } => Boolean(b.start && b.end))
      .map((b) => ({ start: b.start, end: b.end }));
    out[email] = {
      busy,
      accessible: Boolean(entry) && !hasErrors,
    };
  }
  return out;
}

export function encodeBusySlots(events: GoogleCalendarEventItem[]): string[] {
  return events
    .filter((ev) => ev.status !== 'Cancelada')
    .slice(0, 250)
    .map((ev) => {
      const cleanTitle = ev.title.replace(/[\r\n]+/g, ' ').trim().slice(0, 160);
      return `${ev.startsAt}|${ev.endsAt}|${cleanTitle}`.slice(0, 300);
    });
}

export function decodeBusySlots(
  slots: string[] | undefined,
): Array<{ start: string; end: string; title: string }> {
  if (!Array.isArray(slots)) return [];
  const parsed: Array<{ start: string; end: string; title: string }> = [];
  for (const raw of slots) {
    if (typeof raw !== 'string') continue;
    const [start, end, ...rest] = raw.split('|');
    if (!start || !end) continue;
    const sDate = new Date(start);
    const eDate = new Date(end);
    if (Number.isNaN(sDate.getTime()) || Number.isNaN(eDate.getTime())) continue;
    parsed.push({
      start: sDate.toISOString(),
      end: eDate.toISOString(),
      title: rest.join('|').trim() || 'Ocupado (Google Calendar)',
    });
  }
  return parsed;
}
