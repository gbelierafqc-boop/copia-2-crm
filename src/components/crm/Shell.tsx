import { useState, useEffect, useMemo, type ReactNode } from 'react';
import {
  LayoutDashboard,
  Building2,
  UsersRound,
  ListTodo,
  CalendarDays,
  History,
  Settings2,
  PanelLeftClose,
  PanelLeftOpen,
  Menu,
  Search,
  LogOut,
  ChevronRight,
  X,
  ShieldCheck,
  Bell,
  Mail,
  MessageSquare,
} from 'lucide-react';
import { signOutCrm } from '../../lib/firebase';
import { useCrm } from '../../lib/crm/CrmContext';
import { dateLabel } from '../../lib/crm/model';
import { Button } from './Common';
import { FloatingInboxBubble } from './FloatingInboxBubble';

const nav = [
  { path: '/dashboard', name: 'Panel principal', icon: LayoutDashboard },
  { path: '/marcas', name: 'Formato · Marcas', icon: Building2 },
  { path: '/inversores', name: 'Ventas · Inversores', icon: UsersRound },
  { path: '/comunicaciones', name: 'Canales y mensajes', icon: MessageSquare },
  { path: '/tareas', name: 'Tareas y seguimientos', icon: ListTodo },
  { path: '/calendario', name: 'Calendario', icon: CalendarDays },
  { path: '/actividad', name: 'Historial de actividad', icon: History },
  { path: '/configuracion', name: 'Configuración', icon: Settings2 },
] as const;

export function CrmShell({ children }: { children: ReactNode }) {
  const {
    access,
    data,
    path,
    navigate,
    gmailToken,
    connectGmail,
    authorName,
    unreadCounts,
    liveFeedItems,
    openBubbleItem,
  } = useCrm();
  const [collapsed, setCollapsed] = useState(false);
  const [mobile, setMobile] = useState(false);
  const [search, setSearch] = useState('');
  const [term, setTerm] = useState('');
  const [notifications, setNotifications] = useState(false);

  useEffect(() => {
    const timer = setTimeout(() => setTerm(search.trim().toLowerCase()), 200);
    return () => clearTimeout(timer);
  }, [search]);

  useEffect(() => {
    setMobile(false);
    setSearch('');
    setNotifications(false);
  }, [path]);

  const matchingBrands = useMemo(() => {
    if (term.length < 2) return [];
    return data.brands
      .filter(
        (b) =>
          (b.name ?? '').toLowerCase().includes(term) ||
          (b.sector ?? '').toLowerCase().includes(term) ||
          (b.province ?? '').toLowerCase().includes(term) ||
          String(b.details?.owner ?? '').toLowerCase().includes(term),
      )
      .slice(0, 6);
  }, [data.brands, term]);

  const matchingInvestors = useMemo(() => {
    if (term.length < 2) return [];
    return data.investors
      .filter(
        (i) =>
          (i.name ?? '').toLowerCase().includes(term) ||
          (i.city ?? '').toLowerCase().includes(term) ||
          (i.province ?? '').toLowerCase().includes(term) ||
          String(i.details?.email ?? '').toLowerCase().includes(term),
      )
      .slice(0, 6);
  }, [data.investors, term]);

  const matchingContacts = useMemo(() => {
    if (term.length < 2) return [];
    return data.contacts
      .filter(
        (c) =>
          (c.name ?? '').toLowerCase().includes(term) ||
          (c.email ?? '').toLowerCase().includes(term) ||
          (c.phone ?? '').toLowerCase().includes(term),
      )
      .slice(0, 5);
  }, [data.contacts, term]);

  const dueReminders = useMemo(() => {
    const nowIso = new Date().toISOString();
    return data.tasks.filter((t) => {
      if (t.status === 'Completada') return false;
      const trigger = t.remind_at || t.due_at;
      return Boolean(trigger && trigger <= nowIso);
    });
  }, [data.tasks]);

  const hasResults =
    matchingBrands.length > 0 || matchingInvestors.length > 0 || matchingContacts.length > 0;

  return (
    <>
      <aside className={`crm-sidebar ${collapsed ? 'collapsed' : ''} ${mobile ? 'mobile-open' : ''}`}>
        <div className="px-6 pt-7 pb-7 border-b border-sidebar-border mx-3 flex items-center justify-between">
          {collapsed ? (
            <span className="text-2xl font-black">
              300<span className="text-primary">.</span>
            </span>
          ) : (
            <img src="/images/300-wordmark.svg" alt="300 ARGENTINA" className="w-40 h-auto" />
          )}
        </div>

        <div className="p-4 flex-1 overflow-y-auto">
          <p className="text-sidebar-muted text-[10px] font-semibold mb-3 px-3">
            {collapsed ? 'CRM' : 'ESPACIO DE TRABAJO'}
          </p>
          <nav className="space-y-1">
            {nav.map((item) => {
              const active =
                path === item.path ||
                (item.path === '/marcas' && path.startsWith('/marcas/')) ||
                (item.path === '/inversores' && path.startsWith('/inversores/'));
              const navUnread =
                item.path === '/comunicaciones'
                  ? unreadCounts.email + unreadCounts.whatsapp + unreadCounts.instagram
                  : item.path === '/calendario'
                    ? unreadCounts.calendar
                    : 0;
              return (
                <button
                  key={item.path}
                  type="button"
                  onClick={() => navigate(item.path)}
                  className="crm-nav"
                  data-active={active}
                  title={item.name}
                >
                  <item.icon size={18} className="shrink-0" />
                  {!collapsed && <span className="flex-1 truncate">{item.name}</span>}
                  {!collapsed && navUnread > 0 && (
                    <span
                      className={`text-[11px] font-bold tabular-nums px-1.5 py-0.5 rounded-full ${
                        active
                          ? 'bg-primary-foreground/20 text-primary-foreground'
                          : 'bg-primary text-primary-foreground'
                      }`}
                    >
                      {navUnread}
                    </span>
                  )}
                </button>
              );
            })}
          </nav>
        </div>

        <div className="p-4 border-t border-sidebar-border space-y-2">
          {!collapsed && (
            <div className="px-3 py-2 rounded-md bg-sidebar-accent/50">
              <div className="flex items-center gap-2 text-xs font-semibold text-sidebar-foreground">
                <ShieldCheck size={14} className="text-primary shrink-0" />
                <span className="truncate">{authorName(access.uid)}</span>
              </div>
              <p className="text-[11px] text-sidebar-muted mt-0.5 truncate">
                {access.isOwner ? 'Propietaria' : access.role === 'admin' ? 'Administrador' : 'Invitado'} ·{' '}
                {access.email}
              </p>
            </div>
          )}

          <button
            type="button"
            onClick={() => setCollapsed((v) => !v)}
            className="crm-nav hidden md:flex"
            title={collapsed ? 'Expandir menú' : 'Colapsar menú'}
          >
            {collapsed ? <PanelLeftOpen size={18} /> : <PanelLeftClose size={18} />}
            {!collapsed && <span>Contraer menú</span>}
          </button>

          <button
            type="button"
            onClick={() => void signOutCrm()}
            className="crm-nav text-sidebar-muted hover:text-white"
            title="Cerrar sesión"
          >
            <LogOut size={18} className="shrink-0" />
            {!collapsed && <span>Cerrar sesión</span>}
          </button>
        </div>
      </aside>

      {mobile && (
        <div
          className="fixed inset-0 z-30 md:hidden"
          style={{ backgroundColor: 'var(--overlay)' }}
          onClick={() => setMobile(false)}
        />
      )}

      <div className={`crm-main ${collapsed ? 'collapsed' : ''}`}>
        <header className="crm-header sticky top-0 z-20">
          <div className="flex items-center gap-3 flex-1 max-w-xl relative">
            <Button
              variant="ghost"
              size="icon"
              className="md:hidden shrink-0"
              aria-label="Abrir menú"
              onClick={() => setMobile(true)}
            >
              <Menu size={20} />
            </Button>

            <div className="relative flex-1">
              <Search
                size={16}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground"
              />
              <input
                type="search"
                className="field pl-9 pr-8"
                placeholder="Buscar marcas, inversores, rubros o contactos…"
                aria-label="Buscador general"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch('')}
                  aria-label="Limpiar búsqueda"
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground"
                >
                  <X size={15} />
                </button>
              )}

              {term.length >= 2 && (
                <div className="panel absolute left-0 right-0 top-11 z-40 p-2 max-h-96 overflow-y-auto shadow-lg">
                  {!hasResults ? (
                    <p className="text-xs text-muted-foreground p-3 text-center">
                      Sin resultados para “{search}”.
                    </p>
                  ) : (
                    <div className="divide-y">
                      {matchingBrands.map((b) => (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => navigate(`/marcas/${b.id}`)}
                          className="w-full text-left px-3 py-2.5 hover:bg-secondary rounded flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold">{b.name}</p>
                            <p className="text-xs text-muted-foreground">
                              Marca · {[b.sector, b.province].filter(Boolean).join(' · ') || b.status}
                            </p>
                          </div>
                          <ChevronRight size={15} className="text-muted-foreground" />
                        </button>
                      ))}

                      {matchingInvestors.map((inv) => (
                        <button
                          key={inv.id}
                          type="button"
                          onClick={() => navigate(`/inversores/${inv.id}`)}
                          className="w-full text-left px-3 py-2.5 hover:bg-secondary rounded flex items-center justify-between gap-2"
                        >
                          <div>
                            <p className="text-sm font-semibold">{inv.name}</p>
                            <p className="text-xs text-muted-foreground">
                              Inversor · {[inv.city, inv.province].filter(Boolean).join(' · ') || inv.status}
                            </p>
                          </div>
                          <ChevronRight size={15} className="text-muted-foreground" />
                        </button>
                      ))}

                      {matchingContacts.map((c) => {
                        const target = c.brand_id
                          ? `/marcas/${c.brand_id}`
                          : c.investor_id
                            ? `/inversores/${c.investor_id}`
                            : '/dashboard';
                        return (
                          <button
                            key={c.id}
                            type="button"
                            onClick={() => navigate(target)}
                            className="w-full text-left px-3 py-2.5 hover:bg-secondary rounded flex items-center justify-between gap-2"
                          >
                            <div>
                              <p className="text-sm font-semibold">{c.name}</p>
                              <p className="text-xs text-muted-foreground">
                                Contacto · {[c.position, c.email, c.phone].filter(Boolean).join(' · ')}
                              </p>
                            </div>
                            <ChevronRight size={15} className="text-muted-foreground" />
                          </button>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => {
                if (!gmailToken) void connectGmail();
                else navigate('/calendario');
              }}
              className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md border text-xs font-semibold hover:bg-secondary"
              title={
                gmailToken
                  ? 'Gmail y Google Calendar sincronizados automáticamente en vivo'
                  : 'Activar lectura en vivo de tu Google (Gmail y Calendar) en esta sesión'
              }
            >
              <Mail size={14} className={gmailToken ? 'text-success' : 'text-muted-foreground'} />
              <span>{gmailToken ? 'Google en vivo' : 'Activar Google'}</span>
            </button>

            <div className="relative">
              <Button
                variant="outline"
                size="icon"
                aria-label="Notificaciones y recordatorios"
                title="Notificaciones"
                onClick={() => setNotifications((v) => !v)}
              >
                <Bell size={18} />
                {dueReminders.length + unreadCounts.total > 0 && (
                  <span className="absolute -top-1 -right-1 min-w-4 h-4 px-1 rounded-full bg-primary text-primary-foreground text-[10px] font-bold tabular-nums flex items-center justify-center">
                    {dueReminders.length + unreadCounts.total}
                  </span>
                )}
              </Button>

              {notifications && (
                <div className="panel absolute right-0 top-12 w-80 z-40 p-3 shadow-lg space-y-3">
                  <div>
                    <div className="flex items-center justify-between pb-2 mb-2 border-b">
                      <span className="text-xs font-bold uppercase text-muted-foreground">
                        Canales y Calendar ({unreadCounts.total} sin leer)
                      </span>
                      <button
                        type="button"
                        className="text-xs text-primary font-semibold"
                        onClick={() => {
                          setNotifications(false);
                          openBubbleItem();
                        }}
                      >
                        Abrir burbuja
                      </button>
                    </div>
                    {unreadCounts.total === 0 ? (
                      <p className="text-xs text-muted-foreground py-2 text-center">
                        Sin mensajes nuevos sin leer.
                      </p>
                    ) : (
                      <div className="divide-y max-h-48 overflow-y-auto">
                        {liveFeedItems
                          .filter((i) => i.unread)
                          .slice(0, 6)
                          .map((item) => (
                            <button
                              key={item.id}
                              type="button"
                              onClick={() => {
                                setNotifications(false);
                                openBubbleItem(item.id);
                              }}
                              className="w-full text-left py-2 hover:bg-secondary px-2 rounded"
                            >
                              <p className="text-xs font-semibold truncate">{item.title}</p>
                              <p className="text-[11px] text-muted-foreground truncate">
                                {item.subtitle} · {dateLabel(item.occurredAt, true)}
                              </p>
                            </button>
                          ))}
                      </div>
                    )}
                  </div>

                  <div>
                    <div className="flex items-center justify-between pb-2 mb-2 border-b">
                      <span className="text-xs font-bold uppercase text-muted-foreground">
                        Recordatorios de tareas ({dueReminders.length})
                      </span>
                      <button
                        type="button"
                        className="text-xs text-primary font-semibold"
                        onClick={() => navigate('/tareas')}
                      >
                        Ver tareas
                      </button>
                    </div>
                    {dueReminders.length === 0 ? (
                      <p className="text-xs text-muted-foreground py-2 text-center">
                        No tenés recordatorios vencidos.
                      </p>
                    ) : (
                      <div className="divide-y max-h-40 overflow-y-auto">
                        {dueReminders.slice(0, 6).map((t) => (
                          <button
                            key={t.id}
                            type="button"
                            onClick={() => navigate('/tareas')}
                            className="w-full text-left py-2 hover:bg-secondary px-2 rounded"
                          >
                            <p className="text-xs font-semibold">{t.title}</p>
                            <p className="text-[11px] text-muted-foreground">
                              {dateLabel(t.remind_at || t.due_at, true)} · {t.priority}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              )}
            </div>
          </div>
        </header>

        <main className="crm-content">{children}</main>
      </div>

      <FloatingInboxBubble />
    </>
  );
}
