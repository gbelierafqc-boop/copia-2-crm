import {
  collection,
  doc,
  getDoc,
  getDocs,
  setDoc,
  updateDoc,
  deleteDoc,
  query,
  where,
  writeBatch,
  serverTimestamp,
  Timestamp,
  onSnapshot,
  type DocumentData,
} from 'firebase/firestore';
import type { User } from 'firebase/auth';
import { db, ensureFirestoreOnline, handleFirestoreError, OperationType } from '../firebase';
import { encodeBusySlots, type GoogleCalendarEventItem } from './calendar';
import {
  computeMessageType,
  defaultAttachmentContentPlaceholder,
  MAX_INLINE_DATA_URL_CHARS,
  type PendingAttachment,
} from './media';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  BOOTSTRAP_ADMIN_EMAILS,
  isBootstrapAdminEmail,
  brandStages,
  investorStages,
  emailToKey,
  generateId,
  safeExternalUrl,
  type Channel,
  type CrmArea,
  type JsonValue,
  type MessageType,
  type RecordData,
  type UserRole,
} from './model';

export interface CrmSessionAccess {
  uid: string;
  email: string;
  displayName: string;
  role: UserRole;
  isAdmin: boolean;
  isOwner: boolean;
  memberEmails: string[];
}

function toIso(val: unknown): string | undefined {
  if (!val) return undefined;
  if (val instanceof Timestamp) return val.toDate().toISOString();
  if (typeof val === 'string') return val;
  if (typeof val === 'object' && val !== null && 'seconds' in val) {
    const s = (val as { seconds: number }).seconds;
    return new Date(s * 1000).toISOString();
  }
  return undefined;
}

function serializeDoc(id: string, data: DocumentData): RecordData {
  const out: Record<string, unknown> = { id };
  for (const [k, v] of Object.entries(data)) {
    if (v instanceof Timestamp) {
      out[k] = v.toDate().toISOString();
    } else if (v !== undefined) {
      out[k] = v;
    }
  }
  if (!out.created_at && data.created_at) out.created_at = toIso(data.created_at);
  if (!out.updated_at && data.updated_at) out.updated_at = toIso(data.updated_at);
  if (!out.occurred_at && data.occurred_at) out.occurred_at = toIso(data.occurred_at);
  return out as RecordData;
}

function cleanAuditData(obj: Record<string, unknown> | null): { [key: string]: JsonValue } | null {
  if (!obj) return null;
  const cleaned: { [key: string]: JsonValue } = {};
  for (const [k, v] of Object.entries(obj)) {
    if (k === 'member_emails' || k === 'visible_to' || v === undefined) continue;
    if (v instanceof Timestamp) {
      cleaned[k] = v.toDate().toISOString();
    } else if (v === null || typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') {
      cleaned[k] = v;
    } else if (Array.isArray(v)) {
      cleaned[k] = v.slice(0, 50).map((item) => (item === undefined ? null : (item as JsonValue)));
    } else if (typeof v === 'object') {
      const nested: { [key: string]: JsonValue } = {};
      for (const [nk, nv] of Object.entries(v as Record<string, unknown>)) {
        if (nv !== undefined) {
          nested[nk] = (nv instanceof Timestamp ? nv.toDate().toISOString() : nv) as JsonValue;
        }
      }
      cleaned[k] = nested;
    }
  }
  return cleaned;
}

async function fetchMemberEmails(currentEmail: string): Promise<string[]> {
  const lower = currentEmail.toLowerCase();
  try {
    const q = isBootstrapAdminEmail(lower)
      ? collection(db, 'authorized_users')
      : query(collection(db, 'authorized_users'), where('visible_to', 'array-contains', lower));
    const snap = await getDocs(q);
    const emails = new Set<string>(BOOTSTRAP_ADMIN_EMAILS);
    snap.forEach((d) => {
      const data = d.data();
      if (data.active && typeof data.email === 'string') {
        emails.add(data.email.toLowerCase());
      }
    });
    emails.add(lower);
    return Array.from(emails).slice(0, 30);
  } catch {
    return Array.from(new Set([...BOOTSTRAP_ADMIN_EMAILS, lower]));
  }
}

function isOfflineLikeError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  const code = (err as { code?: string })?.code ?? '';
  return (
    code === 'unavailable' ||
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('network')
  );
}

async function getDocResilient(ref: ReturnType<typeof doc>) {
  let lastErr: unknown;
  for (let attempt = 0; attempt < 3; attempt++) {
    try {
      if (attempt > 0) {
        await ensureFirestoreOnline();
        await new Promise((r) => setTimeout(r, 400 * attempt));
      }
      return await getDoc(ref);
    } catch (err) {
      lastErr = err;
      if (!isOfflineLikeError(err)) throw err;
    }
  }
  throw lastErr;
}

export async function authorizeAndBootstrap(user: User): Promise<CrmSessionAccess> {
  const email = user.email?.trim().toLowerCase() ?? '';
  if (!email || !user.emailVerified) {
    throw new Error('Tu cuenta debe tener el correo electrónico verificado para ingresar.');
  }

  const isOwner = email === BOOTSTRAP_ADMIN_EMAIL;
  const isBootstrap = isBootstrapAdminEmail(email);
  const authKey = emailToKey(email);
  const authRef = doc(db, 'authorized_users', authKey);

  let authSnap;
  try {
    authSnap = await getDocResilient(authRef);
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `authorized_users/${authKey}`);
  }

  let role: UserRole = 'invitado';
  let displayName = user.displayName?.trim() || email.split('@')[0] || 'Usuario';

  if (isBootstrap) {
    role = 'admin';
    if (!authSnap.exists()) {
      try {
        await setDoc(authRef, {
          email,
          display_name: displayName,
          role: 'admin',
          active: true,
          added_by: user.uid,
          visible_to: [...BOOTSTRAP_ADMIN_EMAILS],
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } catch (err) {
        handleFirestoreError(err, OperationType.CREATE, `authorized_users/${authKey}`);
      }
    } else {
      const data = authSnap.data();
      displayName = (data.display_name as string) || displayName;
    }
  } else {
    if (!authSnap.exists()) {
      throw new Error('UNAUTHORIZED_CRM_USER');
    }
    const data = authSnap.data();
    if (!data.active) {
      throw new Error('Tu cuenta fue desactivada por el administrador.');
    }
    role = data.role === 'admin' ? 'admin' : 'invitado';
    displayName = (data.display_name as string) || displayName;
  }

  const memberEmails = await fetchMemberEmails(email);

  // Sync profile
  const profileRef = doc(db, 'profiles', user.uid);
  try {
    const profileSnap = await getDocResilient(profileRef);
    if (!profileSnap.exists()) {
      await setDoc(profileRef, {
        uid: user.uid,
        email,
        display_name: displayName,
        role,
        default_area: 'formato',
        whatsapp_number: '',
        instagram_handle: '',
        member_emails: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } else {
      const existingProfile = profileSnap.data();
      displayName = (existingProfile.display_name as string) || displayName;
      const prevMembers = Array.isArray(existingProfile.member_emails)
        ? (existingProfile.member_emails as string[])
        : [];
      const membersChanged =
        prevMembers.length !== memberEmails.length ||
        memberEmails.some((m) => !prevMembers.includes(m));
      if (membersChanged) {
        await updateDoc(profileRef, {
          member_emails: memberEmails,
          updated_at: serverTimestamp(),
        });
      }
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `profiles/${user.uid}`);
  }

  // Seed default stages if none exist
  try {
    const stagesSnap = await listCollectionRaw('stages', email);
    if (stagesSnap.length === 0) {
      const batch = writeBatch(db);
      brandStages.forEach((name, idx) => {
        const id = `stage_brand_${idx + 1}`;
        batch.set(doc(db, 'stages', id), {
          id,
          kind: 'brand',
          name,
          position: idx + 1,
          member_emails: memberEmails,
          created_by: user.uid,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      });
      investorStages.forEach((name, idx) => {
        const id = `stage_investor_${idx + 1}`;
        batch.set(doc(db, 'stages', id), {
          id,
          kind: 'investor',
          name,
          position: idx + 1,
          member_emails: memberEmails,
          created_by: user.uid,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'stages');
  }

  return {
    uid: user.uid,
    email,
    displayName,
    role,
    isAdmin: role === 'admin',
    isOwner,
    memberEmails,
  };
}

async function listCollectionRaw(table: string, userEmail: string): Promise<RecordData[]> {
  const lower = userEmail.toLowerCase();
  try {
    const q = isBootstrapAdminEmail(lower)
      ? collection(db, table)
      : table === 'authorized_users'
          ? query(collection(db, table), where('visible_to', 'array-contains', lower))
          : query(collection(db, table), where('member_emails', 'array-contains', lower));
    const snap = await getDocs(q);
    return snap.docs.map((d) => serializeDoc(d.id, d.data()));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, table);
  }
}

export async function listTable(table: string, access: CrmSessionAccess): Promise<RecordData[]> {
  const rows = await listCollectionRaw(table, access.email);
  if (table === 'stages') {
    return rows.sort((a, b) => Number(a.position ?? 0) - Number(b.position ?? 0));
  }
  if (table === 'tasks') {
    return rows.sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
  }
  if (table === 'meetings') {
    return rows.sort((a, b) => String(a.starts_at ?? '').localeCompare(String(b.starts_at ?? '')));
  }
  if (table === 'messages' || table === 'audit_logs') {
    return rows.sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
  }
  if (table === 'profiles') {
    return rows.sort((a, b) => String(a.display_name ?? '').localeCompare(String(b.display_name ?? '')));
  }
  return rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
}

export function subscribeCollection(
  table:
    | 'brands'
    | 'investors'
    | 'contacts'
    | 'tasks'
    | 'meetings'
    | 'team_calendars'
    | 'messages'
    | 'message_attachments',
  access: CrmSessionAccess,
  onData: (rows: RecordData[]) => void,
): () => void {
  const lower = access.email.toLowerCase();
  const q = isBootstrapAdminEmail(lower)
    ? collection(db, table)
    : query(collection(db, table), where('member_emails', 'array-contains', lower));

  return onSnapshot(
    q,
    (snap) => {
      const rows = snap.docs.map((d) => serializeDoc(d.id, d.data()));
      if (table === 'meetings') {
        rows.sort((a, b) => String(a.starts_at ?? '').localeCompare(String(b.starts_at ?? '')));
      } else if (table === 'tasks') {
        rows.sort((a, b) => String(a.due_at ?? '').localeCompare(String(b.due_at ?? '')));
      } else if (table === 'messages') {
        rows.sort((a, b) => String(b.occurred_at ?? '').localeCompare(String(a.occurred_at ?? '')));
      } else if (table === 'brands' || table === 'investors' || table === 'contacts') {
        rows.sort((a, b) => String(b.created_at ?? '').localeCompare(String(a.created_at ?? '')));
      }
      onData(rows);
    },
    (err) => {
      console.error(`Realtime listener error on ${table}:`, err);
    },
  );
}

export async function publishMyGoogleCalendarSnapshot(
  access: CrmSessionAccess,
  events: GoogleCalendarEventItem[],
  windowStart: string,
  windowEnd: string,
): Promise<void> {
  const ref = doc(db, 'team_calendars', access.uid);
  const memberEmails = await fetchMemberEmails(access.email);
  const busySlots = encodeBusySlots(events);
  const syncedAt = new Date().toISOString();

  try {
    const existing = await getDoc(ref);
    if (!existing.exists()) {
      await setDoc(ref, {
        uid: access.uid,
        email: access.email.toLowerCase(),
        display_name: access.displayName.trim().slice(0, 120) || access.email,
        busy_slots: busySlots,
        window_start: windowStart.slice(0, 64),
        window_end: windowEnd.slice(0, 64),
        synced_at: syncedAt,
        member_emails: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } else {
      await updateDoc(ref, {
        display_name: access.displayName.trim().slice(0, 120) || access.email,
        busy_slots: busySlots,
        window_start: windowStart.slice(0, 64),
        window_end: windowEnd.slice(0, 64),
        synced_at: syncedAt,
        member_emails: memberEmails,
        updated_at: serverTimestamp(),
      });
    }
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `team_calendars/${access.uid}`);
  }
}

export async function getSingleRecord(
  table: 'brands' | 'investors',
  id: string,
): Promise<RecordData | null> {
  try {
    const snap = await getDoc(doc(db, table, id));
    if (!snap.exists()) return null;
    return serializeDoc(snap.id, snap.data());
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, `${table}/${id}`);
  }
}

async function writeAuditLog(
  access: CrmSessionAccess,
  tableName: string,
  recordId: string,
  action: 'INSERT' | 'UPDATE' | 'DELETE',
  beforeData: Record<string, unknown> | null,
  afterData: Record<string, unknown> | null,
) {
  const logId = generateId();
  try {
    await setDoc(doc(db, 'audit_logs', logId), {
      id: logId,
      table_name: tableName,
      record_id: recordId,
      action,
      actor_id: access.uid,
      actor_email: access.email,
      actor_name: access.displayName,
      before_data: cleanAuditData(beforeData),
      after_data: cleanAuditData(afterData),
      member_emails: access.memberEmails,
      occurred_at: serverTimestamp(),
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `audit_logs/${logId}`);
  }
}

export async function saveBrand(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'brands', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    name: String(payload.name ?? '').trim(),
    sector: String(payload.sector ?? '').trim(),
    province: String(payload.province ?? '').trim(),
    status: String(payload.status ?? 'Nueva candidata').trim() || 'Nueva candidata',
    own_branches: Math.max(0, Number(payload.own_branches ?? 0) || 0),
    franchises: Math.max(0, Number(payload.franchises ?? 0) || 0),
    first_contact: payload.first_contact ? String(payload.first_contact).slice(0, 32) : null,
    in_sales: Boolean(payload.in_sales),
    details: (payload.details && typeof payload.details === 'object' ? payload.details : {}) as Record<string, JsonValue>,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.name) throw new Error('El nombre de la marca es obligatorio.');

  if (!id) {
    const docData = {
      id: docId,
      ...normalized,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, docData);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `brands/${docId}`);
    }
    await writeAuditLog(access, 'brands', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `brands/${docId}`);
  }
  await writeAuditLog(access, 'brands', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveInvestor(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'investors', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    name: String(payload.name ?? '').trim(),
    city: String(payload.city ?? '').trim(),
    province: String(payload.province ?? '').trim(),
    status: String(payload.status ?? 'Nuevo interesado').trim() || 'Nuevo interesado',
    capital: Math.max(0, Number(payload.capital ?? 0) || 0),
    advisor_id: payload.advisor_id ? String(payload.advisor_id) : null,
    details: (payload.details && typeof payload.details === 'object' ? payload.details : {}) as Record<string, JsonValue>,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.name) throw new Error('El nombre del inversor es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `investors/${docId}`);
    }
    await writeAuditLog(access, 'investors', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `investors/${docId}`);
  }
  await writeAuditLog(access, 'investors', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveContact(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'contacts', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    name: String(payload.name ?? '').trim(),
    position: String(payload.position ?? '').trim(),
    email: String(payload.email ?? '').trim(),
    phone: String(payload.phone ?? '').trim(),
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.name) throw new Error('El nombre del contacto es obligatorio.');

  if (!id) {
    const brandId = payload.brand_id ? String(payload.brand_id) : null;
    const investorId = payload.investor_id ? String(payload.investor_id) : null;
    try {
      await setDoc(ref, {
        id: docId,
        brand_id: brandId,
        investor_id: investorId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `contacts/${docId}`);
    }
    await writeAuditLog(access, 'contacts', docId, 'INSERT', null, {
      id: docId,
      brand_id: brandId,
      investor_id: investorId,
      ...normalized,
    });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `contacts/${docId}`);
  }
  await writeAuditLog(access, 'contacts', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveTask(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'tasks', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const normalized = {
    brand_id: payload.brand_id ? String(payload.brand_id) : null,
    investor_id: payload.investor_id ? String(payload.investor_id) : null,
    title: String(payload.title ?? '').trim(),
    description: String(payload.description ?? '').trim(),
    due_at: String(payload.due_at ?? new Date().toISOString()),
    remind_at: payload.remind_at ? String(payload.remind_at) : null,
    priority: (['Alta', 'Media', 'Baja'].includes(String(payload.priority))
      ? String(payload.priority)
      : 'Media') as 'Alta' | 'Media' | 'Baja',
    status: (['Pendiente', 'En curso', 'Completada'].includes(String(payload.status))
      ? String(payload.status)
      : 'Pendiente') as 'Pendiente' | 'En curso' | 'Completada',
    assignee_id: payload.assignee_id ? String(payload.assignee_id) : null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.title) throw new Error('El título de la tarea es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `tasks/${docId}`);
    }
    await writeAuditLog(access, 'tasks', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `tasks/${docId}`);
  }
  await writeAuditLog(access, 'tasks', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function saveMeeting(
  access: CrmSessionAccess,
  id: string | null,
  payload: Record<string, unknown>,
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'meetings', docId);
  const memberEmails = await fetchMemberEmails(access.email);

  const brandId = payload.brand_id ? String(payload.brand_id) : null;
  const investorId = payload.investor_id ? String(payload.investor_id) : null;
  const area: CrmArea =
    payload.area === 'ventas' || payload.area === 'formato'
      ? payload.area
      : investorId && !brandId
        ? 'ventas'
        : 'formato';

  const normalized = {
    brand_id: brandId,
    investor_id: investorId,
    title: String(payload.title ?? '').trim().slice(0, 200),
    description: String(payload.description ?? '').trim().slice(0, 4000),
    starts_at: String(payload.starts_at ?? new Date().toISOString()).slice(0, 64),
    ends_at: payload.ends_at ? String(payload.ends_at).slice(0, 64) : null,
    location: String(payload.location ?? '').trim().slice(0, 240),
    status: (['Pendiente', 'Realizada', 'Cancelada'].includes(String(payload.status))
      ? String(payload.status)
      : 'Pendiente') as 'Pendiente' | 'Realizada' | 'Cancelada',
    area,
    assignee_id: payload.assignee_id ? String(payload.assignee_id) : null,
    google_event_id: payload.google_event_id
      ? String(payload.google_event_id).trim().slice(0, 200)
      : null,
    google_calendar_email: payload.google_calendar_email
      ? String(payload.google_calendar_email).trim().toLowerCase().slice(0, 200)
      : null,
    member_emails: memberEmails,
    updated_by: access.uid,
  };

  if (!normalized.title) throw new Error('El título de la reunión es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        ...normalized,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `meetings/${docId}`);
    }
    await writeAuditLog(access, 'meetings', docId, 'INSERT', null, { id: docId, ...normalized });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      ...normalized,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `meetings/${docId}`);
  }
  await writeAuditLog(access, 'meetings', docId, 'UPDATE', prevData, { id: docId, ...normalized });
  return docId;
}

export async function syncImportedCalendarMeetings(
  access: CrmSessionAccess,
  existingMeetings: RecordData[],
  items: Array<{
    googleEventId: string;
    crmMeetingId?: string;
    title: string;
    description: string;
    location: string;
    startsAt: string;
    endsAt?: string | null;
    status: 'Pendiente' | 'Realizada' | 'Cancelada';
    area: CrmArea;
    brandId: string | null;
    investorId: string | null;
    assigneeId: string | null;
  }>,
): Promise<{ inserted: number; updated: number }> {
  const myLower = access.email.toLowerCase();
  let inserted = 0;
  let updated = 0;

  for (const item of items) {
    const match = existingMeetings.find(
      (m) =>
        (item.crmMeetingId && m.id === item.crmMeetingId) ||
        (m.google_event_id === item.googleEventId &&
          (!m.google_calendar_email || m.google_calendar_email.toLowerCase() === myLower)),
    );

    if (match) {
      await saveMeeting(access, match.id, {
        brand_id: item.brandId ?? match.brand_id ?? null,
        investor_id: item.investorId ?? match.investor_id ?? null,
        title: item.title,
        description: item.description,
        starts_at: item.startsAt,
        ends_at: item.endsAt ?? match.ends_at ?? null,
        location: item.location,
        status: match.status === 'Realizada' ? 'Realizada' : item.status,
        area: item.area,
        assignee_id: item.assigneeId ?? match.assignee_id ?? access.uid,
        google_event_id: item.googleEventId,
        google_calendar_email: myLower,
      });
      updated++;
    } else {
      await saveMeeting(access, null, {
        brand_id: item.brandId,
        investor_id: item.investorId,
        title: item.title,
        description: item.description,
        starts_at: item.startsAt,
        ends_at: item.endsAt ?? null,
        location: item.location,
        status: item.status,
        area: item.area,
        assignee_id: item.assigneeId ?? access.uid,
        google_event_id: item.googleEventId,
        google_calendar_email: myLower,
      });
      inserted++;
    }
  }

  return { inserted, updated };
}

export async function ensureConversation(
  access: CrmSessionAccess,
  kind: 'brands' | 'investors',
  entityId: string,
  channel: Channel,
): Promise<string> {
  const convId = `conv_${kind}_${entityId}_${channel}`;
  const ref = doc(db, 'conversations', convId);
  const snap = await getDoc(ref);
  if (snap.exists()) return convId;

  const memberEmails = await fetchMemberEmails(access.email);
  try {
    await setDoc(ref, {
      id: convId,
      brand_id: kind === 'brands' ? entityId : null,
      investor_id: kind === 'investors' ? entityId : null,
      channel,
      member_emails: memberEmails,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `conversations/${convId}`);
  }
  return convId;
}

async function persistMessageAttachments(
  access: CrmSessionAccess,
  messageId: string,
  brandId: string | null,
  investorId: string | null,
  channel: Channel,
  attachments: PendingAttachment[],
  memberEmails: string[],
) {
  for (const att of attachments.slice(0, 20)) {
    const attId = att.id && /^[a-zA-Z0-9_-]{1,128}$/.test(att.id) ? att.id : generateId();
    const safeUrl = att.externalUrl ? safeExternalUrl(att.externalUrl) : null;
    const safeDataUrl =
      att.dataUrl && att.dataUrl.length <= MAX_INLINE_DATA_URL_CHARS ? att.dataUrl : null;
    const payload: Record<string, unknown> = {
      id: attId,
      message_id: messageId,
      brand_id: brandId,
      investor_id: investorId,
      channel,
      media_kind: att.mediaKind,
      file_name: (att.fileName || 'adjunto').trim().slice(0, 255),
      mime_type: (att.mimeType || 'application/octet-stream').trim().slice(0, 120),
      file_size: Math.max(0, Math.min(50_000_000, Number(att.fileSize) || 0)),
      data_url: safeDataUrl,
      external_url: safeUrl ? safeUrl.slice(0, 1000) : null,
      gmail_message_id: att.gmailMessageId ? att.gmailMessageId.slice(0, 200) : null,
      gmail_attachment_id: att.gmailAttachmentId ? att.gmailAttachmentId.slice(0, 400) : null,
      member_emails: memberEmails,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(doc(db, 'message_attachments', attId), payload);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `message_attachments/${attId}`);
    }
  }
}

export async function deleteMessageAttachment(
  _access: CrmSessionAccess,
  attachmentId: string,
): Promise<void> {
  try {
    await deleteDoc(doc(db, 'message_attachments', attachmentId));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `message_attachments/${attachmentId}`);
  }
}

export async function saveMessage(
  access: CrmSessionAccess,
  id: string | null,
  params: {
    conversation_id: string;
    brand_id: string | null;
    investor_id: string | null;
    channel: Channel;
    contact_id: string | null;
    direction: 'sent' | 'received';
    subject: string;
    content: string;
    external_id?: string | null;
    occurred_at: string;
    attachment_name?: string | null;
    message_type?: MessageType;
    attachments?: PendingAttachment[];
    existing_attachment_count?: number;
    area?: CrmArea;
    sender_account?: string;
  },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'messages', docId);
  const memberEmails = await fetchMemberEmails(access.email);
  const newAttachments = params.attachments ?? [];
  const rawContent = params.content.trim();
  const content = (
    rawContent || defaultAttachmentContentPlaceholder(newAttachments)
  ).slice(0, 10000);
  if (!content) throw new Error('El contenido del mensaje o un adjunto es obligatorio.');

  const area: CrmArea =
    params.area === 'ventas' || params.area === 'formato'
      ? params.area
      : params.investor_id && !params.brand_id
        ? 'ventas'
        : 'formato';
  const senderAccount = (params.sender_account ?? '').trim().slice(0, 200);
  const derivedAttachmentName =
    params.attachment_name?.trim() ||
    (newAttachments.length > 0 ? newAttachments.map((a) => a.fileName).join(', ') : '');
  const totalAttachmentCount = Math.min(
    20,
    (params.existing_attachment_count ?? 0) + newAttachments.length,
  );
  const messageType: MessageType =
    params.message_type ??
    (newAttachments.length > 0 ? computeMessageType(newAttachments) : 'text');

  if (!id) {
    const newDoc = {
      id: docId,
      conversation_id: params.conversation_id,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      channel: params.channel,
      contact_id: params.contact_id || null,
      direction: params.direction,
      subject: params.subject.trim().slice(0, 300),
      content,
      external_id: params.external_id ?? null,
      occurred_at: params.occurred_at || new Date().toISOString(),
      attachment_name: derivedAttachmentName ? derivedAttachmentName.slice(0, 255) : null,
      message_type: messageType,
      attachment_count: totalAttachmentCount,
      area,
      sender_account: senderAccount,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, newDoc);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `messages/${docId}`);
    }

    if (newAttachments.length > 0) {
      await persistMessageAttachments(
        access,
        docId,
        params.brand_id,
        params.investor_id,
        params.channel,
        newAttachments,
        memberEmails,
      );
    }

    await writeAuditLog(access, 'messages', docId, 'INSERT', null, {
      ...newDoc,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  const effectiveCount =
    params.existing_attachment_count !== undefined
      ? totalAttachmentCount
      : Math.min(20, Number(prevData?.attachment_count ?? 0) + newAttachments.length);
  const updatePayload = {
    brand_id: params.brand_id,
    investor_id: params.investor_id,
    contact_id: params.contact_id || null,
    direction: params.direction,
    subject: params.subject.trim().slice(0, 300),
    content,
    occurred_at: params.occurred_at,
    attachment_name: derivedAttachmentName ? derivedAttachmentName.slice(0, 255) : null,
    message_type:
      newAttachments.length > 0
        ? messageType
        : ((prevData?.message_type as MessageType | undefined) ?? 'text'),
    attachment_count: effectiveCount,
    area,
    sender_account: senderAccount,
    member_emails: memberEmails,
    updated_by: access.uid,
    updated_at: serverTimestamp(),
  };
  try {
    await updateDoc(ref, updatePayload);
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `messages/${docId}`);
  }

  if (newAttachments.length > 0) {
    await persistMessageAttachments(
      access,
      docId,
      params.brand_id,
      params.investor_id,
      params.channel,
      newAttachments,
      memberEmails,
    );
  }

  await writeAuditLog(access, 'messages', docId, 'UPDATE', prevData, { id: docId, ...updatePayload });
  return docId;
}

export async function saveNote(
  access: CrmSessionAccess,
  id: string | null,
  params: {
    brand_id: string | null;
    investor_id: string | null;
    parent_id: string | null;
    content: string;
  },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'notes', docId);
  const memberEmails = await fetchMemberEmails(access.email);
  const content = params.content.trim();
  if (!content) throw new Error('La nota no puede estar vacía.');

  if (!id) {
    const data = {
      id: docId,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      parent_id: params.parent_id,
      content,
      member_emails: memberEmails,
      created_by: access.uid,
      updated_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    };
    try {
      await setDoc(ref, data);
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `notes/${docId}`);
    }
    await writeAuditLog(access, 'notes', docId, 'INSERT', null, {
      id: docId,
      brand_id: params.brand_id,
      investor_id: params.investor_id,
      parent_id: params.parent_id,
      content,
    });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  try {
    await updateDoc(ref, {
      content,
      member_emails: memberEmails,
      updated_by: access.uid,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `notes/${docId}`);
  }
  await writeAuditLog(access, 'notes', docId, 'UPDATE', prevData, { id: docId, content });
  return docId;
}

export async function linkBrandInvestor(
  access: CrmSessionAccess,
  brandId: string,
  investorId: string,
): Promise<string> {
  const linkId = `link_${brandId}_${investorId}`;
  const ref = doc(db, 'brand_investors', linkId);
  const existing = await getDoc(ref);
  if (existing.exists()) {
    throw new Error('Esta marca y este inversor ya están vinculados.');
  }
  const memberEmails = await fetchMemberEmails(access.email);
  try {
    await setDoc(ref, {
      id: linkId,
      brand_id: brandId,
      investor_id: investorId,
      member_emails: memberEmails,
      created_by: access.uid,
      created_at: serverTimestamp(),
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, `brand_investors/${linkId}`);
  }
  await writeAuditLog(access, 'brand_investors', linkId, 'INSERT', null, {
    id: linkId,
    brand_id: brandId,
    investor_id: investorId,
  });
  return linkId;
}

export async function saveStage(
  access: CrmSessionAccess,
  id: string | null,
  params: { kind: 'brand' | 'investor'; name: string; position: number },
): Promise<string> {
  const docId = id || generateId();
  const ref = doc(db, 'stages', docId);
  const memberEmails = await fetchMemberEmails(access.email);
  const name = params.name.trim();
  if (!name) throw new Error('El nombre de la etapa es obligatorio.');

  if (!id) {
    try {
      await setDoc(ref, {
        id: docId,
        kind: params.kind,
        name,
        position: params.position,
        member_emails: memberEmails,
        created_by: access.uid,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `stages/${docId}`);
    }
    await writeAuditLog(access, 'stages', docId, 'INSERT', null, { id: docId, ...params, name });
    return docId;
  }

  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;
  const oldName = prevData?.name;

  try {
    await updateDoc(ref, {
      name,
      position: params.position,
      member_emails: memberEmails,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `stages/${docId}`);
  }

  if (oldName && oldName !== name) {
    const targetTable = params.kind === 'brand' ? 'brands' : 'investors';
    const records = await listCollectionRaw(targetTable, access.email);
    const affected = records.filter((r) => r.status === oldName);
    for (let i = 0; i < affected.length; i += 200) {
      const batch = writeBatch(db);
      affected.slice(i, i + 200).forEach((rec) => {
        batch.update(doc(db, targetTable, rec.id), {
          status: name,
          updated_by: access.uid,
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  }

  await writeAuditLog(access, 'stages', docId, 'UPDATE', prevData, { id: docId, name, position: params.position });
  return docId;
}

export async function deleteStageRecord(access: CrmSessionAccess, stage: RecordData) {
  const targetTable = stage.kind === 'brand' ? 'brands' : 'investors';
  const records = await listCollectionRaw(targetTable, access.email);
  if (records.some((r) => r.status === stage.name)) {
    throw new Error('No se puede eliminar una etapa que tiene fichas asociadas.');
  }
  await removeRecord(access, 'stages', stage.id);
}

export async function removeRecord(
  access: CrmSessionAccess,
  table: string,
  id: string,
): Promise<void> {
  const ref = doc(db, table, id);
  const prevSnap = await getDoc(ref);
  const prevData = prevSnap.exists() ? serializeDoc(prevSnap.id, prevSnap.data()) : null;

  if (table === 'notes') {
    const allNotes = await listCollectionRaw('notes', access.email);
    const children = allNotes.filter((n) => n.parent_id === id);
    for (const child of children) {
      await deleteDoc(doc(db, 'notes', child.id));
    }
  }

  if (table === 'messages') {
    const allAtts = await listCollectionRaw('message_attachments', access.email);
    const linked = allAtts.filter((a) => a.message_id === id);
    for (const att of linked) {
      await deleteDoc(doc(db, 'message_attachments', att.id)).catch(() => undefined);
    }
  }

  try {
    await deleteDoc(ref);
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `${table}/${id}`);
  }
  await writeAuditLog(access, table, id, 'DELETE', prevData, null);
}

export async function importBatchRecords(
  access: CrmSessionAccess,
  table: 'brands' | 'investors',
  rows: Record<string, JsonValue>[],
  mode: 'skip' | 'update',
): Promise<{ inserted: number; updated: number; skipped: number }> {
  const existing = await listCollectionRaw(table, access.email);
  const byName = new Map<string, RecordData>();
  existing.forEach((r) => {
    if (r.name) byName.set(r.name.trim().toLowerCase(), r);
  });

  const memberEmails = await fetchMemberEmails(access.email);
  let inserted = 0;
  let updated = 0;
  let skipped = 0;

  const operations: Array<{ type: 'insert' | 'update'; id: string; data: Record<string, unknown> }> = [];

  for (const row of rows.slice(0, 2000)) {
    const name = String(row.name ?? '').trim();
    if (!name) {
      skipped++;
      continue;
    }
    const key = name.toLowerCase();
    const match = byName.get(key);

    if (match && mode === 'skip') {
      skipped++;
      continue;
    }

    const details =
      row.details && typeof row.details === 'object' && !Array.isArray(row.details)
        ? row.details
        : {};

    if (table === 'brands') {
      const payload = {
        name,
        sector: String(row.sector ?? match?.sector ?? '').trim(),
        province: String(row.province ?? match?.province ?? '').trim(),
        status: String(match?.status ?? 'Nueva candidata'),
        own_branches: Math.max(0, Number(row.own_branches ?? match?.own_branches ?? 0) || 0),
        franchises: Math.max(0, Number(row.franchises ?? match?.franchises ?? 0) || 0),
        first_contact: row.first_contact ? String(row.first_contact) : (match?.first_contact ?? null),
        in_sales: Boolean(match?.in_sales ?? false),
        details: { ...(match?.details ?? {}), ...details },
        member_emails: memberEmails,
        updated_by: access.uid,
      };
      if (match) {
        operations.push({ type: 'update', id: match.id, data: payload });
        updated++;
      } else {
        const newId = generateId();
        operations.push({
          type: 'insert',
          id: newId,
          data: { id: newId, ...payload, created_by: access.uid },
        });
        byName.set(key, { id: newId, name } as RecordData);
        inserted++;
      }
    } else {
      const payload = {
        name,
        city: String(row.city ?? match?.city ?? '').trim(),
        province: String(row.province ?? match?.province ?? '').trim(),
        status: String(match?.status ?? 'Nuevo interesado'),
        capital: Math.max(0, Number(row.capital ?? match?.capital ?? 0) || 0),
        advisor_id: match?.advisor_id ?? null,
        details: { ...(match?.details ?? {}), ...details },
        member_emails: memberEmails,
        updated_by: access.uid,
      };
      if (match) {
        operations.push({ type: 'update', id: match.id, data: payload });
        updated++;
      } else {
        const newId = generateId();
        operations.push({
          type: 'insert',
          id: newId,
          data: { id: newId, ...payload, created_by: access.uid },
        });
        byName.set(key, { id: newId, name } as RecordData);
        inserted++;
      }
    }
  }

  for (let i = 0; i < operations.length; i += 200) {
    const batch = writeBatch(db);
    operations.slice(i, i + 200).forEach((op) => {
      const ref = doc(db, table, op.id);
      if (op.type === 'insert') {
        batch.set(ref, {
          ...op.data,
          created_at: serverTimestamp(),
          updated_at: serverTimestamp(),
        });
      } else {
        batch.update(ref, {
          ...op.data,
          updated_at: serverTimestamp(),
        });
      }
    });
    await batch.commit();
  }

  await writeAuditLog(access, table, `import_${generateId().slice(0, 8)}`, 'INSERT', null, {
    import_summary: true,
    inserted,
    updated,
    skipped,
  });

  return { inserted, updated, skipped };
}

export async function updateMyDisplayName(access: CrmSessionAccess, displayName: string) {
  const clean = displayName.trim().slice(0, 120);
  if (!clean) throw new Error('Indicá un nombre válido.');
  try {
    await updateDoc(doc(db, 'profiles', access.uid), {
      display_name: clean,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${access.uid}`);
  }
}

export async function updateMyProfileChannels(
  access: CrmSessionAccess,
  params: {
    displayName: string;
    defaultArea: CrmArea;
    whatsappNumber: string;
    instagramHandle: string;
  },
) {
  const cleanName = params.displayName.trim().slice(0, 120);
  if (!cleanName) throw new Error('Indicá un nombre válido.');
  const cleanWa = params.whatsappNumber.trim().slice(0, 40);
  const cleanIg = params.instagramHandle.trim().replace(/^@/, '').slice(0, 100);
  const defaultArea: CrmArea = params.defaultArea === 'ventas' ? 'ventas' : 'formato';

  try {
    await updateDoc(doc(db, 'profiles', access.uid), {
      display_name: cleanName,
      default_area: defaultArea,
      whatsapp_number: cleanWa,
      instagram_handle: cleanIg,
      updated_at: serverTimestamp(),
    });
  } catch (err) {
    handleFirestoreError(err, OperationType.UPDATE, `profiles/${access.uid}`);
  }
}

async function syncWorkspaceMemberEmails(access: CrmSessionAccess) {
  const memberEmails = await fetchMemberEmails(access.email);
  const authRows = await listCollectionRaw('authorized_users', access.email);

  // Update visible_to on authorized_users
  for (let i = 0; i < authRows.length; i += 200) {
    const batch = writeBatch(db);
    authRows.slice(i, i + 200).forEach((row) => {
      batch.update(doc(db, 'authorized_users', row.id), {
        visible_to: memberEmails,
        updated_at: serverTimestamp(),
      });
    });
    await batch.commit();
  }

  const sharedCollections = [
    'profiles',
    'stages',
    'brands',
    'investors',
    'brand_investors',
    'contacts',
    'conversations',
    'messages',
    'message_attachments',
    'notes',
    'tasks',
    'meetings',
    'team_calendars',
  ];

  for (const colName of sharedCollections) {
    const docs = await listCollectionRaw(colName, access.email);
    for (let i = 0; i < docs.length; i += 200) {
      const batch = writeBatch(db);
      docs.slice(i, i + 200).forEach((d) => {
        batch.update(doc(db, colName, d.id), {
          member_emails: memberEmails,
          updated_at: serverTimestamp(),
        });
      });
      await batch.commit();
    }
  }
}

export async function upsertAuthorizedAccount(
  access: CrmSessionAccess,
  params: {
    email: string;
    previousEmail?: string;
    displayName: string;
    role: UserRole;
    active: boolean;
  },
) {
  if (!access.isAdmin) {
    throw new Error('Solo la propietaria o una cuenta administradora puede gestionar cuentas.');
  }
  const email = params.email.trim().toLowerCase();
  const prevEmail = params.previousEmail?.trim().toLowerCase() || '';
  if (!email || !email.includes('@')) throw new Error('Ingresá un correo válido.');
  const displayName = params.displayName.trim() || email.split('@')[0];
  const key = emailToKey(email);
  const ref = doc(db, 'authorized_users', key);
  const existing = await getDoc(ref);
  const memberEmails = Array.from(
    new Set([...(await fetchMemberEmails(access.email)), ...(params.active ? [email] : [])]),
  ).slice(0, 30);

  if (prevEmail && prevEmail !== email) {
    if (isBootstrapAdminEmail(prevEmail)) {
      throw new Error('El correo de una cuenta administradora principal no puede modificarse.');
    }
    const prevKey = emailToKey(prevEmail);
    try {
      await deleteDoc(doc(db, 'authorized_users', prevKey));
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, `authorized_users/${prevKey}`);
    }
  }

  if (!existing.exists()) {
    try {
      await setDoc(ref, {
        email,
        display_name: displayName,
        role: params.role,
        active: params.active,
        added_by: access.uid,
        visible_to: memberEmails,
        created_at: serverTimestamp(),
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, `authorized_users/${key}`);
    }
  } else {
    if (isBootstrapAdminEmail(email) && (!params.active || params.role !== 'admin')) {
      throw new Error('La cuenta administradora principal no puede desactivarse ni perder su rol.');
    }
    try {
      await updateDoc(ref, {
        display_name: displayName,
        role: params.role,
        active: params.active,
        visible_to: memberEmails,
        updated_at: serverTimestamp(),
      });
    } catch (err) {
      handleFirestoreError(err, OperationType.UPDATE, `authorized_users/${key}`);
    }
  }

  await syncWorkspaceMemberEmails(access);
}

export async function removeAuthorizedAccount(access: CrmSessionAccess, row: RecordData) {
  if (!access.isAdmin) {
    throw new Error('Solo una cuenta administradora puede eliminar cuentas.');
  }
  if (isBootstrapAdminEmail(row.email)) {
    throw new Error('La cuenta administradora principal no se puede eliminar.');
  }
  try {
    await deleteDoc(doc(db, 'authorized_users', row.id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, `authorized_users/${row.id}`);
  }
  await syncWorkspaceMemberEmails(access);
}
