import {
  decodeBusySlots,
  type FreeBusyCalendarResult,
  type GoogleCalendarEventItem,
} from './calendar';
import type { CrmArea, RecordData } from './model';

export interface BusyBlock {
  id: string;
  start: Date;
  end: Date;
  title: string;
  source: 'google_live' | 'google_snapshot' | 'crm_formato' | 'crm_ventas';
  area?: CrmArea;
}

export interface TeamMemberDayAgenda {
  key: string;
  uid: string | null;
  email: string;
  displayName: string;
  googleMode: 'live' | 'snapshot' | 'crm_only';
  lastSyncedAt?: string;
  blocks: BusyBlock[];
}

export function localDateKey(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

export function localDayBounds(dateStr: string): { start: Date; end: Date } {
  const start = new Date(`${dateStr}T00:00:00`);
  if (Number.isNaN(start.getTime())) {
    const today = localDateKey(new Date());
    return {
      start: new Date(`${today}T00:00:00`),
      end: new Date(`${today}T23:59:59.999`),
    };
  }
  const end = new Date(`${dateStr}T23:59:59.999`);
  return { start, end };
}

export function overlaps(aStart: Date, aEnd: Date, bStart: Date, bEnd: Date): boolean {
  return aStart.getTime() < bEnd.getTime() && bStart.getTime() < aEnd.getTime();
}

export function formatHourRange(start: Date, end: Date): string {
  const fmt = new Intl.DateTimeFormat('es-AR', { hour: '2-digit', minute: '2-digit' });
  return `${fmt.format(start)}–${fmt.format(end)}`;
}

function meetingArea(r: RecordData): CrmArea {
  if (r.area === 'ventas' || r.area === 'formato') return r.area;
  return r.investor_id && !r.brand_id ? 'ventas' : 'formato';
}

export function buildTeamDayAvailability(params: {
  dateStr: string;
  profiles: RecordData[];
  authorizedUsers: RecordData[];
  meetings: RecordData[];
  teamCalendars: RecordData[];
  liveFreeBusy?: Record<string, FreeBusyCalendarResult>;
  liveOwnEvents?: GoogleCalendarEventItem[];
  currentUserEmail: string;
}): TeamMemberDayAgenda[] {
  const { start: dayStart, end: dayEnd } = localDayBounds(params.dateStr);
  const currentLower = params.currentUserEmail.trim().toLowerCase();

  // Build unified directory of all active CRM users (profiles + authorized_users)
  const memberMap = new Map<
    string,
    { uid: string | null; email: string; displayName: string }
  >();

  for (const u of params.authorizedUsers) {
    if (u.active === false) continue;
    const email = String(u.email ?? '').trim().toLowerCase();
    if (!email) continue;
    memberMap.set(email, {
      uid: null,
      email,
      displayName: String(u.display_name || email.split('@')[0]),
    });
  }

  for (const p of params.profiles) {
    const email = String(p.email ?? '').trim().toLowerCase();
    if (!email) continue;
    const prev = memberMap.get(email);
    memberMap.set(email, {
      uid: String(p.uid ?? p.id),
      email,
      displayName: String(p.display_name || prev?.displayName || email.split('@')[0]),
    });
  }

  const members = Array.from(memberMap.values()).sort((a, b) =>
    a.displayName.localeCompare(b.displayName),
  );

  return members.map((member) => {
    const blocks: BusyBlock[] = [];
    const seenKeys = new Set<string>();
    const addBlock = (block: BusyBlock) => {
      if (!overlaps(block.start, block.end, dayStart, dayEnd)) return;
      const dedupeKey = `${block.start.toISOString()}_${block.end.toISOString()}`;
      if (seenKeys.has(dedupeKey)) return;
      seenKeys.add(dedupeKey);
      blocks.push(block);
    };

    const fb = params.liveFreeBusy?.[member.email];
    const snapshot = params.teamCalendars.find(
      (tc) =>
        (member.uid && tc.uid === member.uid) ||
        String(tc.email ?? '').toLowerCase() === member.email,
    );

    let googleMode: 'live' | 'snapshot' | 'crm_only' = 'crm_only';

    // 1) Current user's live Google Calendar events (includes titles!)
    if (member.email === currentLower && params.liveOwnEvents) {
      googleMode = 'live';
      for (const ev of params.liveOwnEvents) {
        if (ev.status === 'Cancelada') continue;
        const s = new Date(ev.startsAt);
        const e = new Date(ev.endsAt);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) continue;
        addBlock({
          id: `glive_${ev.googleEventId}`,
          start: s,
          end: e,
          title: ev.title,
          source: 'google_live',
          area: ev.crmArea,
        });
      }
    } else if (fb?.accessible) {
      // 2) Live Google FreeBusy for teammates who shared their calendar
      googleMode = 'live';
      const decodedSnapshot = decodeBusySlots(snapshot?.busy_slots);
      fb.busy.forEach((slot, idx) => {
        const s = new Date(slot.start);
        const e = new Date(slot.end);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return;
        const matchingTitle = decodedSnapshot.find(
          (snap) => snap.start === s.toISOString() && snap.end === e.toISOString(),
        )?.title;
        addBlock({
          id: `fb_${member.email}_${idx}`,
          start: s,
          end: e,
          title: matchingTitle || 'Ocupado en Google Calendar',
          source: 'google_live',
        });
      });
    } else if (snapshot) {
      // 3) Published snapshot from teammate's Google Calendar
      googleMode = 'snapshot';
      const decoded = decodeBusySlots(snapshot.busy_slots);
      decoded.forEach((slot, idx) => {
        const s = new Date(slot.start);
        const e = new Date(slot.end);
        if (Number.isNaN(s.getTime()) || Number.isNaN(e.getTime())) return;
        addBlock({
          id: `gsnap_${member.email}_${idx}`,
          start: s,
          end: e,
          title: slot.title,
          source: 'google_snapshot',
        });
      });
    }

    // 4) Shared CRM meetings (Formato & Ventas) assigned to or synced by this member
    for (const m of params.meetings) {
      if (m.status === 'Cancelada' || !m.starts_at) continue;
      const belongsToMember =
        (member.uid && (m.assignee_id === member.uid || (!m.assignee_id && m.created_by === member.uid))) ||
        String(m.google_calendar_email ?? '').toLowerCase() === member.email;
      if (!belongsToMember) continue;

      const s = new Date(m.starts_at);
      if (Number.isNaN(s.getTime())) continue;
      let e = m.ends_at ? new Date(m.ends_at) : null;
      if (!e || Number.isNaN(e.getTime()) || e.getTime() <= s.getTime()) {
        e = new Date(s.getTime() + 60 * 60 * 1000);
      }

      const area = meetingArea(m);
      addBlock({
        id: `crm_${m.id}`,
        start: s,
        end: e,
        title: m.title || 'Reunión CRM',
        source: area === 'ventas' ? 'crm_ventas' : 'crm_formato',
        area,
      });
    }

    blocks.sort((a, b) => a.start.getTime() - b.start.getTime());

    return {
      key: member.uid || member.email,
      uid: member.uid,
      email: member.email,
      displayName: member.displayName,
      googleMode,
      lastSyncedAt: snapshot?.synced_at,
      blocks,
    };
  });
}

export function findConflicts(
  agenda: TeamMemberDayAgenda,
  slotStart: Date,
  slotEnd: Date,
): BusyBlock[] {
  return agenda.blocks.filter((b) => overlaps(b.start, b.end, slotStart, slotEnd));
}

export function computeSuggestedSlots(
  agendas: TeamMemberDayAgenda[],
  dateStr: string,
  targetUid: string | null,
): Array<{ hour: number; label: string; targetFree: boolean; allFree: boolean }> {
  const hours = [9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19];
  const targetAgenda = targetUid ? agendas.find((a) => a.uid === targetUid) : undefined;

  return hours.map((hour) => {
    const pad = (n: number) => String(n).padStart(2, '0');
    const slotStart = new Date(`${dateStr}T${pad(hour)}:00:00`);
    const slotEnd = new Date(slotStart.getTime() + 60 * 60 * 1000);

    const allFree =
      agendas.length > 0 &&
      agendas.every((ag) => findConflicts(ag, slotStart, slotEnd).length === 0);
    const targetFree = targetAgenda
      ? findConflicts(targetAgenda, slotStart, slotEnd).length === 0
      : allFree;

    return {
      hour,
      label: `${pad(hour)}:00`,
      targetFree,
      allFree,
    };
  });
}
