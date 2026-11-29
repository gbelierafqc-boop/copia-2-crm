import { useEffect, useState, type FormEvent } from 'react';
import {
  CalendarDays,
  Copy,
  Crown,
  Download,
  ExternalLink,
  HardDrive,
  Instagram,
  KeyRound,
  LoaderCircle,
  Mail,
  MessageCircle,
  Pencil,
  Plus,
  Radio,
  Save,
  ShieldCheck,
  Trash2,
  UserPlus,
} from 'lucide-react';
import { toast } from 'sonner';
import { GOOGLE_CALENDAR_API_CONSOLE_URL } from '../../lib/crm/calendar';
import { useCrm } from '../../lib/crm/CrmContext';
import {
  deleteStageRecord,
  removeAuthorizedAccount,
  saveStage,
  updateMyProfileChannels,
  upsertAuthorizedAccount,
} from '../../lib/crm/db';
import { buildBackupZip } from '../../lib/crm/files';
import {
  BOOTSTRAP_ADMIN_EMAIL,
  isBootstrapAdminEmail,
  type CrmArea,
  type RecordData,
  type UserRole,
} from '../../lib/crm/model';
import {
  canChangePasswordDirectly,
  changeMyPassword,
  linkMyPassword,
  provisionUserEmailPassword,
  sendUserPasswordReset,
} from '../../lib/firebase';
import { Button, ConfirmDialog, Modal, PageTitle } from './Common';

export function Settings() {
  const {
    access,
    data,
    gmailToken,
    connectGmail,
    calendarSyncError,
    gmailSyncError,
    syncMyCalendarSnapshot,
    refreshTables,
    myChannels,
    authorName,
    serverChannelStatus,
    connectMeta,
    disconnectMeta,
    metaSetupRequired,
  } = useCrm();

  const [displayName, setDisplayName] = useState(authorName(access.uid));
  const [defaultArea, setDefaultArea] = useState<CrmArea>(myChannels.defaultArea);
  const [whatsappNumber, setWhatsappNumber] = useState(myChannels.whatsapp);
  const [instagramHandle, setInstagramHandle] = useState(myChannels.instagram);
  const [profileBusy, setProfileBusy] = useState(false);

  const [currentPw, setCurrentPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [pwBusy, setPwBusy] = useState(false);

  useEffect(() => {
    setDisplayName(authorName(access.uid));
    setDefaultArea(myChannels.defaultArea);
    setWhatsappNumber(myChannels.whatsapp);
    setInstagramHandle(myChannels.instagram);
  }, [access.uid, authorName, myChannels]);

  const [accountModal, setAccountModal] = useState<RecordData | null | false>(false);
  const [removingAccount, setRemovingAccount] = useState<RecordData | null>(null);
  const [accountBusy, setAccountBusy] = useState(false);

  const [stageKind, setStageKind] = useState<'brand' | 'investor'>('brand');
  const [stageModal, setStageModal] = useState<RecordData | null | false>(false);
  const [removingStage, setRemovingStage] = useState<RecordData | null>(null);
  const [stageBusy, setStageBusy] = useState(false);

  const [backupBusy, setBackupBusy] = useState(false);

  async function submitProfile(e: FormEvent) {
    e.preventDefault();
    setProfileBusy(true);
    try {
      await updateMyProfileChannels(access, {
        displayName,
        defaultArea,
        whatsappNumber,
        instagramHandle,
      });
      await refreshTables(['profiles']);
      toast.success('Perfil y canales personales actualizados.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setProfileBusy(false);
    }
  }

  async function submitPasswordChange(e: FormEvent) {
    e.preventDefault();
    setPwBusy(true);
    try {
      await changeMyPassword(currentPw, newPw);
      setCurrentPw('');
      setNewPw('');
      toast.success('Tu contraseña se actualizó correctamente.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo actualizar la contraseña.');
    } finally {
      setPwBusy(false);
    }
  }

  async function submitLinkPassword(e: FormEvent) {
    e.preventDefault();
    setPwBusy(true);
    try {
      await linkMyPassword(newPw);
      setNewPw('');
      toast.success('Contraseña vinculada. Ya podés ingresar también con correo y contraseña.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo vincular la contraseña.');
    } finally {
      setPwBusy(false);
    }
  }

  async function handleSendReset(email: string) {
    setAccountBusy(true);
    try {
      await sendUserPasswordReset(email);
      toast.success(`Se envió un correo a ${email} para definir o cambiar su contraseña.`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo enviar el enlace.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function submitAccount(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setAccountBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const email = String(f.get('email') ?? '').trim().toLowerCase();
      const previousEmail = accountModal ? String(accountModal.email ?? '') : '';
      const name = String(f.get('display_name') ?? '').trim();
      const role = (String(f.get('role') ?? 'invitado') === 'admin'
        ? 'admin'
        : 'invitado') as UserRole;
      const active = f.get('active') === 'on';
      const initialPassword = String(f.get('initial_password') ?? '');
      const sendReset = f.get('send_reset_link') === 'on';

      await upsertAuthorizedAccount(access, {
        email,
        previousEmail,
        displayName: name,
        role,
        active,
      });

      let extraMessage = '';
      if (initialPassword.trim()) {
        try {
          const res = await provisionUserEmailPassword(email, initialPassword.trim());
          extraMessage =
            res === 'created'
              ? ' Se creó la contraseña inicial y se envió verificación por correo.'
              : ' El usuario ya existía; podés enviarle un enlace de cambio de contraseña.';
        } catch (err) {
          if (err instanceof Error && err.message === 'EMAIL_PASSWORD_DISABLED') {
            extraMessage =
              ' Usuario autorizado. Para usar contraseña propia además de Google, activá "Correo electrónico/contraseña" en Firebase Console.';
          } else {
            throw err;
          }
        }
      } else if (sendReset) {
        try {
          await sendUserPasswordReset(email);
          extraMessage = ' Se envió un enlace por correo para definir la contraseña.';
        } catch (err) {
          extraMessage =
            err instanceof Error ? ` (${err.message})` : ' (No se pudo enviar el enlace.)';
        }
      }

      await refreshTables(['authorized_users', 'profiles']);
      setAccountModal(false);
      toast.success(`Cuenta autorizada guardada.${extraMessage}`);
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la cuenta.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function confirmRemoveAccount() {
    if (!removingAccount) return;
    setAccountBusy(true);
    try {
      await removeAuthorizedAccount(access, removingAccount);
      await refreshTables(['authorized_users', 'profiles']);
      setRemovingAccount(null);
      toast.success('Cuenta eliminada del acceso.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setAccountBusy(false);
    }
  }

  async function submitStage(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setStageBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      await saveStage(access, stageModal ? stageModal.id : null, {
        kind: stageKind,
        name: String(f.get('name') ?? '').trim(),
        position: Number(f.get('position') ?? 0),
      });
      await refreshTables(['stages', 'brands', 'investors', 'audit_logs']);
      setStageModal(false);
      toast.success('Etapa guardada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar la etapa.');
    } finally {
      setStageBusy(false);
    }
  }

  async function confirmRemoveStage() {
    if (!removingStage) return;
    setStageBusy(true);
    try {
      await deleteStageRecord(access, removingStage);
      await refreshTables(['stages', 'audit_logs']);
      setRemovingStage(null);
      toast.success('Etapa eliminada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo eliminar.');
    } finally {
      setStageBusy(false);
    }
  }

  async function handleBackup() {
    setBackupBusy(true);
    try {
      await buildBackupZip({
        brands: data.brands,
        investors: data.investors,
        contacts: data.contacts,
        conversations: data.conversations,
        messages: data.messages,
        notes: data.notes,
        tasks: data.tasks,
        meetings: data.meetings,
        brand_investors: data.brand_investors,
        stages: data.stages,
        audit_logs: data.audit_logs,
        profiles: data.profiles,
        authorized_users: data.authorized_users,
      });
      toast.success('Respaldo ZIP descargado.');
    } catch {
      toast.error('No se pudo generar el respaldo.');
    } finally {
      setBackupBusy(false);
    }
  }

  const stageList = data.stages.filter((s) => s.kind === stageKind);
  const hasPasswordProvider = canChangePasswordDirectly();

  return (
    <>
      <PageTitle
        eyebrow="ADMINISTRACIÓN"
        title="Configuración"
        description="Perfil, canales personales, gestión de usuarios y contraseñas, etapas y copias de seguridad."
      />

      {/* Mi perfil y canales personales */}
      <section className="panel p-6 mb-5">
        <h2 className="font-semibold mb-1">Mi perfil y canales personales</h2>
        <p className="text-xs text-muted-foreground mb-4">
          Configurá tu sector habitual y tus cuentas propias de WhatsApp Business e Instagram. Tu
          correo activo es <strong>{access.email}</strong>.
        </p>
        <form onSubmit={submitProfile} className="grid sm:grid-cols-2 gap-4 max-w-2xl">
          <div>
            <label className="field-label" htmlFor="my-display-name">
              Nombre visible en auditoría y notas
            </label>
            <input
              id="my-display-name"
              className="field"
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="field-label" htmlFor="my-default-area">
              Sector habitual de trabajo
            </label>
            <select
              id="my-default-area"
              className="field"
              value={defaultArea}
              onChange={(e) => setDefaultArea(e.target.value as CrmArea)}
            >
              <option value="formato">Formato</option>
              <option value="ventas">Ventas</option>
            </select>
          </div>
          <div>
            <label className="field-label" htmlFor="my-whatsapp">
              Mi WhatsApp Business
            </label>
            <input
              id="my-whatsapp"
              className="field"
              value={whatsappNumber}
              onChange={(e) => setWhatsappNumber(e.target.value)}
              placeholder="+54 9 11 1234-5678"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="my-instagram">
              Mi Instagram profesional
            </label>
            <input
              id="my-instagram"
              className="field"
              value={instagramHandle}
              onChange={(e) => setInstagramHandle(e.target.value)}
              placeholder="@usuario.300"
            />
          </div>
          <div className="sm:col-span-2">
            <Button type="submit" disabled={profileBusy}>
              {profileBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
              Guardar perfil y canales
            </Button>
          </div>
        </form>
      </section>

      {/* Mi contraseña */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-xl">
            <h2 className="font-semibold flex items-center gap-2 mb-1">
              <KeyRound size={18} className="text-primary" />
              Mi seguridad y contraseña
            </h2>
            <p className="text-xs text-muted-foreground">
              {hasPasswordProvider
                ? 'Podés actualizar tu contraseña personal en cualquier momento.'
                : 'Ingresaste con Google. También podés definir una contraseña propia solicitando un enlace seguro a tu correo (si Correo/contraseña está habilitado en Firebase).'}
            </p>
          </div>
          {!hasPasswordProvider && (
            <Button
              variant="outline"
              size="sm"
              disabled={accountBusy}
              onClick={() => void handleSendReset(access.email)}
            >
              <Mail size={15} />
              Enviarme enlace para crear contraseña
            </Button>
          )}
        </div>

        {hasPasswordProvider ? (
          <form onSubmit={submitPasswordChange} className="grid sm:grid-cols-[1fr_1fr_auto] gap-3 items-end max-w-2xl mt-4">
            <div>
              <label className="field-label" htmlFor="pw-current">
                Contraseña actual
              </label>
              <input
                id="pw-current"
                type="password"
                className="field"
                value={currentPw}
                onChange={(e) => setCurrentPw(e.target.value)}
                required
              />
            </div>
            <div>
              <label className="field-label" htmlFor="pw-new">
                Nueva contraseña (mín. 6 caracteres)
              </label>
              <input
                id="pw-new"
                type="password"
                className="field"
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                required
              />
            </div>
            <Button type="submit" disabled={pwBusy}>
              {pwBusy ? <LoaderCircle size={15} className="animate-spin" /> : <Save size={15} />}
              Actualizar contraseña
            </Button>
          </form>
        ) : (
          <form onSubmit={submitLinkPassword} className="grid sm:grid-cols-[1fr_auto] gap-3 items-end max-w-xl mt-4">
            <div>
              <label className="field-label" htmlFor="pw-link">
                Crear / vincular contraseña para tu cuenta (mín. 6 caracteres)
              </label>
              <input
                id="pw-link"
                type="password"
                className="field"
                minLength={6}
                value={newPw}
                onChange={(e) => setNewPw(e.target.value)}
                placeholder="Ej: tu contraseña personal"
                required
              />
            </div>
            <Button type="submit" disabled={pwBusy}>
              {pwBusy ? <LoaderCircle size={15} className="animate-spin" /> : <KeyRound size={15} />}
              Guardar contraseña
            </Button>
          </form>
        )}
      </section>

      {/* Administración de cuentas y contraseñas (Propietaria) */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <div>
            <h2 className="font-semibold flex items-center gap-2">
              <ShieldCheck size={18} className="text-primary" />
              Administración de usuarios y contraseñas ({data.authorized_users.length})
            </h2>
            <p className="text-xs text-muted-foreground mt-1">
              Como <strong>propietaria</strong> podés crear cuentas nuevas con contraseña inicial,
              modificar correos/nombres/permisos, suspender o eliminar accesos y enviar enlaces de
              cambio de contraseña a cada integrante.
            </p>
          </div>
          {access.isAdmin && (
            <Button size="sm" onClick={() => setAccountModal(null)}>
              <UserPlus size={15} />
              Agregar usuario
            </Button>
          )}
        </div>

        <div className="divide-y">
          {data.authorized_users.map((u) => {
            const isOwner = (u.email ?? '').toLowerCase() === BOOTSTRAP_ADMIN_EMAIL;
            const prof = data.profiles.find(
              (p) => (p.email ?? '').toLowerCase() === (u.email ?? '').toLowerCase(),
            );
            return (
              <div key={u.id} className="py-3 flex flex-wrap items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold flex items-center gap-1.5">
                    {isOwner && <Crown size={14} className="text-primary shrink-0" />}
                    {prof?.display_name || u.display_name || u.email}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {u.email}
                    {prof?.whatsapp_number ? ` · WA: ${prof.whatsapp_number}` : ''}
                    {prof?.instagram_handle ? ` · IG: @${prof.instagram_handle}` : ''}
                    {prof?.default_area
                      ? ` · Sector: ${prof.default_area === 'ventas' ? 'Ventas' : 'Formato'}`
                      : ''}
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="badge" data-tone={isOwner || u.role === 'admin' ? 'primary' : ''}>
                    {isOwner
                      ? 'Propietaria'
                      : u.role === 'admin'
                        ? 'Administrador'
                        : 'Invitado'}
                  </span>
                  <span className="badge" data-tone={u.active ? 'success' : 'warning'}>
                    {u.active ? 'Activa' : 'Suspendida'}
                  </span>
                  {access.isAdmin && u.email && (
                    <Button
                      variant="outline"
                      size="sm"
                      title="Enviar enlace para crear o cambiar contraseña"
                      disabled={accountBusy}
                      onClick={() => void handleSendReset(u.email!)}
                    >
                      <KeyRound size={14} />
                      Contraseña
                    </Button>
                  )}
                  {access.isAdmin && !isOwner && (
                    <>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Editar usuario"
                        aria-label={`Editar ${u.email}`}
                        onClick={() => setAccountModal(u)}
                      >
                        <Pencil size={15} />
                      </Button>
                      {!isBootstrapAdminEmail(u.email) && (
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Eliminar usuario"
                          aria-label={`Eliminar ${u.email}`}
                          onClick={() => setRemovingAccount(u)}
                        >
                          <Trash2 size={15} />
                        </Button>
                      )}
                    </>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </section>

      {/* Etapas configurables */}
      <section className="panel p-6 mb-5">
        <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
          <h2 className="font-semibold">Etapas configurables</h2>
          <Button size="sm" onClick={() => setStageModal(null)}>
            <Plus size={15} />
            Nueva etapa
          </Button>
        </div>

        <div className="flex gap-2 mb-4">
          <Button
            variant={stageKind === 'brand' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStageKind('brand')}
          >
            Formato · Marcas
          </Button>
          <Button
            variant={stageKind === 'investor' ? 'secondary' : 'ghost'}
            size="sm"
            onClick={() => setStageKind('investor')}
          >
            Ventas · Inversores
          </Button>
        </div>

        <div className="grid md:grid-cols-2 gap-x-8">
          {stageList.map((s) => (
            <div key={s.id} className="flex items-center gap-3 py-2 border-b">
              <span className="text-xs text-muted-foreground w-6">{s.position}</span>
              <span className="text-sm flex-1">{s.name}</span>
              <Button
                variant="ghost"
                size="icon"
                title="Editar etapa"
                aria-label={`Editar etapa ${s.name}`}
                onClick={() => setStageModal(s)}
              >
                <Pencil size={15} />
              </Button>
              <Button
                variant="ghost"
                size="icon"
                title="Eliminar etapa"
                aria-label={`Eliminar etapa ${s.name}`}
                onClick={() => setRemovingStage(s)}
              >
                <Trash2 size={15} />
              </Button>
            </div>
          ))}
        </div>
      </section>

      {/* Canales de comunicación */}
      <section className="panel p-6 mb-5">
        <h2 className="font-semibold mb-4">Canales de comunicación</h2>
        <div className="divide-y">
          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <Mail size={19} />
              <div>
                <p className="text-sm font-semibold">Gmail (Correo electrónico)</p>
                <p className="text-xs text-muted-foreground">
                  Lectura y envío directo desde la cuenta personal de cada usuario.
                </p>
                {gmailToken && gmailSyncError && (
                  <p className="text-xs text-primary font-medium mt-1">{gmailSyncError}</p>
                )}
              </div>
            </div>
            <div className="flex items-center gap-2">
              <span
                className="badge"
                data-tone={gmailToken && !gmailSyncError ? 'success' : 'warning'}
              >
                {gmailToken
                  ? gmailSyncError
                    ? 'Permisos incompletos'
                    : 'Conectado'
                  : 'Pendiente de autorización'}
              </span>
              {(!gmailToken || gmailSyncError) && (
                <Button size="sm" variant="outline" onClick={() => void connectGmail(true)}>
                  {gmailToken ? 'Autorizar permisos' : 'Conectar Gmail'}
                </Button>
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <CalendarDays size={19} />
              <div>
                <p className="text-sm font-semibold">Google Calendar (Reuniones)</p>
                <p className="text-xs text-muted-foreground">
                  Sincronización de reuniones de Formato y Ventas para todo el equipo desde el
                  calendario personal de cada usuario.
                </p>
                {gmailToken && calendarSyncError && (
                  <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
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
            </div>
            <div className="flex items-center gap-2">
              <span
                className="badge"
                data-tone={gmailToken && !calendarSyncError ? 'success' : 'warning'}
              >
                {gmailToken
                  ? calendarSyncError
                    ? 'Permisos incompletos'
                    : 'Conectado'
                  : 'Pendiente de autorización'}
              </span>
              {(!gmailToken || calendarSyncError) && (
                gmailToken && calendarSyncError?.includes('Google Cloud') ? (
                  <Button size="sm" variant="outline" onClick={() => void syncMyCalendarSnapshot()}>
                    Reintentar
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => void connectGmail(true)}>
                    {gmailToken ? 'Autorizar permisos de Calendar' : 'Conectar Google Calendar'}
                  </Button>
                )
              )}
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <Instagram size={19} />
              <div>
                <p className="text-sm font-semibold">Instagram Messaging API</p>
                <p className="text-xs text-muted-foreground">
                  {serverChannelStatus?.instagramUsername
                    ? `Conectado como @${serverChannelStatus.instagramUsername}. Sincroniza mensajes directos y responde desde el CRM.`
                    : 'Con credenciales de Meta sincroniza mensajes directos entrantes y enviados directo desde el CRM.'}
                </p>
              </div>
            </div>
            <span
              className="badge"
              data-tone={serverChannelStatus?.instagramApiReady ? 'success' : 'warning'}
            >
              {serverChannelStatus?.instagramApiReady
                ? 'Conectado en servidor'
                : 'Pendiente de conexión'}
            </span>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 py-4">
            <div className="flex items-center gap-3">
              <MessageCircle size={19} />
              <div>
                <p className="text-sm font-semibold">WhatsApp Business Cloud API</p>
                <p className="text-xs text-muted-foreground">
                  {serverChannelStatus?.whatsappDisplayNumber
                    ? `Conectado al número ${serverChannelStatus.whatsappDisplayNumber}. Recibe mensajes, fotos y audios en tiempo real.`
                    : 'Con credenciales de Meta recibe mensajes, fotos y audios en tiempo real y responde directo desde el CRM.'}
                </p>
              </div>
            </div>
            <span
              className="badge"
              data-tone={serverChannelStatus?.whatsappApiReady ? 'success' : 'warning'}
            >
              {serverChannelStatus?.whatsappApiReady
                ? 'Conectado en servidor'
                : 'Pendiente de conexión'}
            </span>
          </div>

          <div className="py-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <Radio size={19} />
                <div className="min-w-0">
                  <p className="text-sm font-semibold">
                    Conexión oficial con Meta (WhatsApp + Instagram)
                  </p>
                  <p className="text-xs text-muted-foreground">
                    Autorizá tu cuenta comercial de Meta para activar Instagram y WhatsApp en vivo o
                    configurá los webhooks en Meta for Developers.
                  </p>
                </div>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                {serverChannelStatus?.metaConnectedViaOAuth ? (
                  <Button size="sm" variant="outline" onClick={() => void disconnectMeta()}>
                    Desconectar Meta
                  </Button>
                ) : (
                  <Button size="sm" variant="outline" onClick={() => void connectMeta()}>
                    Conectar con Meta
                  </Button>
                )}
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-3 text-xs">
              <div className="rounded-md border bg-secondary/40 p-3 space-y-1.5">
                <p className="font-semibold">URL de Callback OAuth (Meta Login)</p>
                <code className="block text-[11px] break-all text-foreground">
                  {`${serverChannelStatus?.appUrl || (typeof window !== 'undefined' ? window.location.origin : '')}${serverChannelStatus?.metaCallbackPath || '/auth/meta/callback'}`}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const url = `${serverChannelStatus?.appUrl || window.location.origin}${serverChannelStatus?.metaCallbackPath || '/auth/meta/callback'}`;
                    if (navigator.clipboard) {
                      void navigator.clipboard.writeText(url).then(
                        () => toast.success('URL de Callback OAuth copiada.'),
                        () => toast.error('No se pudo copiar la URL.'),
                      );
                    }
                  }}
                >
                  <Copy size={13} />
                  Copiar Callback OAuth
                </Button>
              </div>

              <div className="rounded-md border bg-secondary/40 p-3 space-y-1.5">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">Webhook unificado de Meta</p>
                  <span
                    className="badge"
                    data-tone={serverChannelStatus?.webhookReady ? 'success' : 'warning'}
                  >
                    {serverChannelStatus?.webhookReady ? 'Verify token activo' : 'Token pendiente'}
                  </span>
                </div>
                <code className="block text-[11px] break-all text-foreground">
                  {`${serverChannelStatus?.appUrl || (typeof window !== 'undefined' ? window.location.origin : '')}${serverChannelStatus?.webhookPath || '/api/webhooks/meta'}`}
                </code>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    const url = `${serverChannelStatus?.appUrl || window.location.origin}${serverChannelStatus?.webhookPath || '/api/webhooks/meta'}`;
                    if (navigator.clipboard) {
                      void navigator.clipboard.writeText(url).then(
                        () => toast.success('URL de Webhook copiada.'),
                        () => toast.error('No se pudo copiar la URL.'),
                      );
                    }
                  }}
                >
                  <Copy size={13} />
                  Copiar Webhook
                </Button>
              </div>
            </div>

            {(!serverChannelStatus?.metaOAuthReady || metaSetupRequired) && (
              <div className="rounded-md border border-primary/30 bg-accent/50 p-3.5 text-xs space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="font-semibold">
                    Guía rápida para habilitar Meta (WhatsApp e Instagram):
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <a
                      href="https://developers.facebook.com/apps/create/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border bg-card font-semibold hover:bg-secondary transition-colors"
                    >
                      <ExternalLink size={12} />
                      Crear App en Meta
                    </a>
                    <a
                      href="https://developers.facebook.com/apps/"
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded border bg-card font-semibold hover:bg-secondary transition-colors"
                    >
                      <ExternalLink size={12} />
                      Abrir mis Apps de Meta
                    </a>
                  </div>
                </div>
                <ol className="list-decimal pl-4 space-y-1 text-muted-foreground">
                  <li>
                    Abrí tu App en Meta → <strong>Configuración de la app → Básica</strong> para ver el{' '}
                    <strong>Identificador de la app</strong> y la <strong>Clave secreta</strong>.
                  </li>
                  <li>
                    En AI Studio (ícono de engranaje ⚙️ arriba a la derecha → <strong>Secrets</strong>),
                    agregá estas 3 claves y recargá la app:
                  </li>
                </ol>
                <div className="flex flex-wrap gap-1.5 pt-0.5">
                  {(['META_APP_ID', 'META_APP_SECRET', 'META_WEBHOOK_VERIFY_TOKEN'] as const).map(
                    (keyName) => (
                      <button
                        key={keyName}
                        type="button"
                        onClick={() => {
                          if (navigator.clipboard) {
                            void navigator.clipboard.writeText(keyName).then(
                              () => toast.success(`Nombre ${keyName} copiado.`),
                              () => toast.error('No se pudo copiar.'),
                            );
                          }
                        }}
                        className="inline-flex items-center gap-1 px-2 py-1 rounded border bg-card font-mono text-[11px] hover:bg-secondary transition-colors"
                        title={`Copiar ${keyName}`}
                      >
                        <Copy size={11} />
                        {keyName}
                      </button>
                    ),
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Respaldo completo */}
      <section className="panel p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <h2 className="font-semibold flex gap-2 items-center">
              <HardDrive size={18} />
              Respaldo completo de información
            </h2>
            <p className="text-sm text-muted-foreground mt-1">
              Descargá un archivo ZIP con todas las marcas, inversores, contactos, mensajes, notas,
              tareas, reuniones, auditoría y relaciones.
            </p>
          </div>
          <Button variant="outline" onClick={handleBackup} disabled={backupBusy}>
            {backupBusy ? (
              <LoaderCircle size={16} className="animate-spin" />
            ) : (
              <Download size={16} />
            )}
            Descargar respaldo completo (.zip)
          </Button>
        </div>
      </section>

      {/* Modal agregar / editar usuario */}
      <Modal
        open={accountModal !== false}
        onClose={() => !accountBusy && setAccountModal(false)}
        title={accountModal ? 'Modificar usuario autorizado' : 'Agregar nuevo usuario'}
        description="Como propietaria podés asignar correo, rol, estado y contraseña inicial o enlace de restablecimiento."
      >
        <form onSubmit={submitAccount} className="space-y-4">
          <div>
            <label className="field-label" htmlFor="acc-email">
              Correo electrónico del integrante *
            </label>
            <input
              id="acc-email"
              name="email"
              type="email"
              className="field"
              required
              defaultValue={accountModal ? accountModal.email ?? '' : ''}
              placeholder="integrante@300argentina.com"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="acc-name">
              Nombre visible *
            </label>
            <input
              id="acc-name"
              name="display_name"
              className="field"
              required
              defaultValue={accountModal ? accountModal.display_name ?? '' : ''}
              placeholder="Ej: Sofía · Equipo Ventas"
            />
          </div>
          <div>
            <label className="field-label" htmlFor="acc-role">
              Tipo de cuenta
            </label>
            <select
              id="acc-role"
              name="role"
              className="field"
              defaultValue={accountModal ? accountModal.role ?? 'invitado' : 'invitado'}
            >
              <option value="invitado">Invitado (acceso operativo completo)</option>
              <option value="admin">Administrador (opera y gestiona cuentas)</option>
            </select>
          </div>

          {!accountModal && (
            <div>
              <label className="field-label" htmlFor="acc-pw">
                Contraseña inicial (opcional, mín. 6 caracteres)
              </label>
              <input
                id="acc-pw"
                name="initial_password"
                type="password"
                minLength={6}
                className="field"
                placeholder="Dejá vacío si ingresará con Google o por enlace"
              />
            </div>
          )}

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              name="send_reset_link"
              className="accent-primary size-4"
            />
            Enviar enlace por correo para definir o cambiar su contraseña
          </label>

          <label className="flex items-center gap-2 text-sm cursor-pointer">
            <input
              type="checkbox"
              name="active"
              className="accent-primary size-4"
              defaultChecked={accountModal ? Boolean(accountModal.active) : true}
            />
            Cuenta activa para ingresar al CRM
          </label>

          <Button type="submit" className="w-full" disabled={accountBusy}>
            {accountBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            Guardar usuario
          </Button>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removingAccount}
        onClose={() => setRemovingAccount(null)}
        onConfirm={confirmRemoveAccount}
        title={`¿Revocar acceso a ${removingAccount?.email}?`}
        description="Esta cuenta ya no podrá ingresar al CRM hasta que vuelva a autorizarse."
        confirmLabel="Revocar acceso"
        destructive
        busy={accountBusy}
      />

      {/* Modal etapa */}
      <Modal
        open={stageModal !== false}
        onClose={() => !stageBusy && setStageModal(false)}
        title={stageModal ? 'Editar etapa' : 'Nueva etapa'}
        description={`${stageKind === 'brand' ? 'Formato · Marcas' : 'Ventas · Inversores'} · Renombrar actualiza las fichas asociadas.`}
      >
        <form onSubmit={submitStage} className="space-y-4">
          <div>
            <label className="field-label" htmlFor="stage-name">
              Nombre *
            </label>
            <input
              id="stage-name"
              name="name"
              className="field"
              required
              defaultValue={stageModal ? stageModal.name ?? '' : ''}
            />
          </div>
          <div>
            <label className="field-label" htmlFor="stage-pos">
              Orden *
            </label>
            <input
              id="stage-pos"
              name="position"
              type="number"
              min={0}
              className="field"
              required
              defaultValue={stageModal ? Number(stageModal.position ?? 0) : stageList.length + 1}
            />
          </div>
          <Button type="submit" className="w-full" disabled={stageBusy}>
            {stageBusy ? <LoaderCircle size={16} className="animate-spin" /> : <Save size={16} />}
            Guardar etapa
          </Button>
        </form>
      </Modal>

      <ConfirmDialog
        open={!!removingStage}
        onClose={() => setRemovingStage(null)}
        onConfirm={confirmRemoveStage}
        title={`¿Eliminar etapa "${removingStage?.name}"?`}
        description="Solo se pueden eliminar etapas que no tengan fichas asociadas."
        confirmLabel="Eliminar"
        destructive
        busy={stageBusy}
      />
    </>
  );
}
