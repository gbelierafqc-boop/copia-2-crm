export const BOOTSTRAP_ADMIN_EMAIL = 'gbeliera.fqc@gmail.com';
export const BOOTSTRAP_ADMIN_EMAILS = [
  'gbeliera.fqc@gmail.com',
  'cristian@300argentina.com',
] as const;

export function isBootstrapAdminEmail(email?: string | null): boolean {
  if (!email) return false;
  const normalized = email.trim().toLowerCase();
  return (BOOTSTRAP_ADMIN_EMAILS as readonly string[]).includes(normalized);
}

export const brandStages = [
  'Nueva candidata',
  'Pendiente de investigar',
  'Contactada',
  'Sin respuesta',
  'Respondió',
  'Interesada',
  'Reunión pendiente',
  'Reunión realizada',
  'En desarrollo',
  'Modelo de franquicia terminado',
  'Derivada al área de Ventas',
  'Descartada',
];

export const investorStages = [
  'Nuevo interesado',
  'Contactado',
  'Respondió',
  'Calificado',
  'Reunión pendiente',
  'Reunión realizada',
  'Propuesta enviada',
  'Negociación',
  'Cerrado',
  'No interesado',
];

export const tables = [
  'brands',
  'investors',
  'contacts',
  'conversations',
  'messages',
  'message_attachments',
  'notes',
  'tasks',
  'meetings',
  'brand_investors',
  'stages',
  'team_calendars',
  'audit_logs',
  'profiles',
  'authorized_users',
] as const;

export type Table = (typeof tables)[number];
export type Channel = 'email' | 'instagram' | 'whatsapp';
export type CrmArea = 'formato' | 'ventas';
export type UserRole = 'admin' | 'invitado';
export type MediaKind = 'image' | 'audio' | 'video' | 'file';
export type MessageType = 'text' | 'image' | 'audio' | 'video' | 'file' | 'mixed';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

export type Details = Record<string, string | number | boolean | null>;

export type RecordData = {
  id: string;
  name?: string;
  title?: string;
  sector?: string;
  province?: string;
  city?: string;
  status?: string;
  capital?: number;
  own_branches?: number;
  franchises?: number;
  first_contact?: string | null;
  in_sales?: boolean;
  details?: Details;
  created_at?: string;
  updated_at?: string;
  created_by?: string | null;
  updated_by?: string | null;
  brand_id?: string | null;
  investor_id?: string | null;
  parent_id?: string | null;
  content?: string;
  subject?: string;
  external_id?: string | null;
  channel?: Channel | string;
  direction?: 'sent' | 'received' | string;
  conversation_id?: string;
  contact_id?: string | null;
  occurred_at?: string;
  attachment_name?: string | null;
  message_type?: MessageType | string;
  attachment_count?: number;
  message_id?: string;
  media_kind?: MediaKind | string;
  file_name?: string;
  mime_type?: string;
  file_size?: number;
  data_url?: string | null;
  external_url?: string | null;
  gmail_message_id?: string | null;
  gmail_attachment_id?: string | null;
  area?: CrmArea | string;
  sender_account?: string;
  due_at?: string;
  remind_at?: string | null;
  starts_at?: string;
  ends_at?: string | null;
  description?: string;
  priority?: 'Alta' | 'Media' | 'Baja' | string;
  assignee_id?: string | null;
  advisor_id?: string | null;
  location?: string;
  google_event_id?: string | null;
  google_calendar_email?: string | null;
  busy_slots?: string[];
  window_start?: string;
  window_end?: string;
  synced_at?: string;
  position?: number | string;
  email?: string;
  phone?: string;
  display_name?: string;
  uid?: string;
  role?: UserRole;
  default_area?: CrmArea;
  whatsapp_number?: string;
  instagram_handle?: string;
  active?: boolean;
  added_by?: string;
  kind?: 'brand' | 'investor' | string;
  table_name?: string;
  record_id?: string;
  action?: 'INSERT' | 'UPDATE' | 'DELETE' | string;
  actor_id?: string | null;
  actor_email?: string;
  actor_name?: string;
  before_data?: { [key: string]: JsonValue } | null;
  after_data?: { [key: string]: JsonValue } | null;
  member_emails?: string[];
  visible_to?: string[];
};

export type Field = {
  key: string;
  label: string;
  type?: 'text' | 'number' | 'date' | 'email' | 'url' | 'textarea';
  required?: boolean;
  main?: boolean;
};

export const brandFields: Field[] = [
  { key: 'name', label: 'Nombre de la marca', required: true, main: true },
  { key: 'sector', label: 'Rubro', main: true },
  { key: 'subsector', label: 'Subrubro' },
  { key: 'description', label: 'Descripción de la actividad', type: 'textarea' },
  { key: 'start_year', label: 'Año de inicio', type: 'number' },
  { key: 'trajectory', label: 'Trayectoria', type: 'textarea' },
  { key: 'own_branches', label: 'Sucursales propias', type: 'number', main: true },
  { key: 'franchises', label: 'Franquicias', type: 'number', main: true },
  { key: 'locations', label: 'Localización de sucursales', type: 'textarea' },
  { key: 'province', label: 'Provincia', main: true },
  { key: 'premises', label: 'Tipo de local' },
  { key: 'website', label: 'Página web', type: 'url' },
  { key: 'instagram', label: 'Instagram' },
  { key: 'facebook', label: 'Facebook' },
  { key: 'tiktok', label: 'TikTok' },
  { key: 'phone', label: 'Teléfono' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Correo electrónico', type: 'email' },
  { key: 'owner', label: 'Titular o responsable' },
  { key: 'contact_position', label: 'Cargo del contacto' },
  { key: 'first_contact', label: 'Fecha del primer contacto', type: 'date', main: true },
  { key: 'contact_channel', label: 'Medio de contacto' },
  { key: 'contact_result', label: 'Resultado del contacto', type: 'textarea' },
  { key: 'meeting_date', label: 'Fecha de reunión', type: 'date' },
  { key: 'observations', label: 'Observaciones', type: 'textarea' },
];

export const investorFields: Field[] = [
  { key: 'name', label: 'Nombre y apellido', required: true, main: true },
  { key: 'phone', label: 'Teléfono' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'email', label: 'Correo electrónico', type: 'email' },
  { key: 'city', label: 'Ciudad', main: true },
  { key: 'province', label: 'Provincia', main: true },
  { key: 'activity', label: 'Actividad laboral o empresarial' },
  { key: 'capital', label: 'Capital disponible (ARS)', type: 'number', main: true },
  { key: 'investment_range', label: 'Rango de inversión' },
  { key: 'interests', label: 'Rubros de interés' },
  { key: 'franchise_interests', label: 'Franquicias de interés' },
  { key: 'source', label: 'Origen del contacto' },
  { key: 'entry_date', label: 'Fecha de ingreso', type: 'date' },
  { key: 'observations', label: 'Observaciones', type: 'textarea' },
];

export const channelNames: Record<string, string> = {
  email: 'Correo electrónico',
  instagram: 'Instagram',
  whatsapp: 'WhatsApp Business',
};

export const areaNames: Record<CrmArea, string> = {
  formato: 'Formato',
  ventas: 'Ventas',
};

export const messageTypeLabels: Record<string, string> = {
  text: 'Texto',
  image: 'Imagen',
  audio: 'Audio',
  video: 'Video',
  file: 'Archivo',
  mixed: 'Multimedia',
};

export function emailToKey(email: string): string {
  return email.trim().toLowerCase().replace(/[^a-z0-9]/g, '_');
}

export function generateId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '_');
  }
  return `${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

export function entityRelation(kind: 'brands' | 'investors', id: string) {
  return kind === 'brands'
    ? { brand_id: id, investor_id: null }
    : { investor_id: id, brand_id: null };
}

export function belongsTo(record: RecordData, kind: 'brands' | 'investors', id: string) {
  return kind === 'brands' ? record.brand_id === id : record.investor_id === id;
}

export function safeCell(value: unknown) {
  const s = String(value ?? '');
  return /^[\s]*[=+@\-\t\r]/.test(s) ? `'${s}` : s;
}

export function safeExternalUrl(rawUrl: string | undefined | null): string | null {
  if (!rawUrl) return null;
  const trimmed = rawUrl.trim();
  if (!trimmed) return null;
  const candidate = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'https:' || parsed.protocol === 'http:') {
      return parsed.toString();
    }
    return null;
  } catch {
    return null;
  }
}

export function fieldValue(record: RecordData, key: string): string {
  const main = record[key as keyof RecordData];
  if (main !== undefined && main !== null && typeof main !== 'object') {
    return String(main);
  }
  const detail = record.details?.[key];
  return detail !== undefined && detail !== null ? String(detail) : '';
}

export function dateLabel(value: string | undefined | null, time = false) {
  if (!value) return 'Sin fecha';
  const date = new Date(value.length === 10 ? `${value}T12:00:00` : value);
  if (Number.isNaN(date.getTime())) return 'Sin fecha';
  return new Intl.DateTimeFormat('es-AR', {
    day: '2-digit',
    month: 'short',
    ...(time ? { hour: '2-digit', minute: '2-digit' } : { year: 'numeric' }),
  }).format(date);
}

export function money(value: number | undefined) {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(value ?? 0);
}
