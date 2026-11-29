import { useMemo, useState } from 'react';
import {
  ArrowRight,
  ArrowUpRight,
  Building2,
  CalendarDays,
  CheckCircle2,
  Handshake,
  History,
  ListTodo,
  MessageSquare,
  Plus,
  Rocket,
  Sparkles,
  TrendingUp,
  UsersRound,
} from 'lucide-react';
import { useCrm } from '../../lib/crm/CrmContext';
import { dateLabel } from '../../lib/crm/model';
import { Button, Empty, Loading, PageTitle, Status } from './Common';
import { EditorModal } from './EditorModal';

export function Dashboard() {
  const { data, loading, navigate } = useCrm();
  const [create, setCreate] = useState<'brands' | 'investors' | null>(null);

  const metrics = useMemo(() => {
    const brands = data.brands;
    const investors = data.investors;
    const meetings = data.meetings;

    const totalBrands = brands.length;
    const contactedBrands = brands.filter(
      (b) => b.status !== 'Nueva candidata' && b.status !== 'Pendiente de investigar',
    ).length;
    const interestedBrands = brands.filter((b) =>
      [
        'Respondió',
        'Interesada',
        'Reunión pendiente',
        'Reunión realizada',
        'En desarrollo',
        'Modelo de franquicia terminado',
        'Derivada al área de Ventas',
      ].includes(b.status ?? ''),
    ).length;
    const pendingMeetings = meetings.filter((m) => m.status === 'Pendiente').length;
    const inDevelopment = brands.filter((b) => b.status === 'En desarrollo').length;
    const readyToSell = brands.filter(
      (b) =>
        b.in_sales ||
        b.status === 'Modelo de franquicia terminado' ||
        b.status === 'Derivada al área de Ventas',
    ).length;

    const totalInvestors = investors.length;
    const activeInvestors = investors.filter(
      (i) => i.status !== 'Cerrado' && i.status !== 'No interesado',
    ).length;
    const commercialMeetings = meetings.filter(
      (m) => m.status === 'Pendiente' && (m.area === 'ventas' || Boolean(m.investor_id)),
    ).length;
    const openNegotiations = investors.filter(
      (i) => i.status === 'Negociación' || i.status === 'Propuesta enviada',
    ).length;
    const closedDeals = investors.filter((i) => i.status === 'Cerrado').length;

    const brandStageCounts = data.stages
      .filter((s) => s.kind === 'brand')
      .map((s) => ({
        name: s.name ?? '',
        total: brands.filter((b) => b.status === s.name).length,
      }));

    const investorStageCounts = data.stages
      .filter((s) => s.kind === 'investor')
      .map((s) => ({
        name: s.name ?? '',
        total: investors.filter((i) => i.status === s.name).length,
      }));

    return {
      totalBrands,
      contactedBrands,
      interestedBrands,
      pendingMeetings,
      inDevelopment,
      readyToSell,
      totalInvestors,
      activeInvestors,
      commercialMeetings,
      openNegotiations,
      closedDeals,
      brandStageCounts,
      investorStageCounts,
    };
  }, [data.brands, data.investors, data.meetings, data.stages]);

  if (loading) return <Loading />;

  const kpis = [
    { label: 'Marcas registradas', value: metrics.totalBrands, icon: Building2, to: '/marcas' },
    { label: 'Marcas contactadas', value: metrics.contactedBrands, icon: MessageSquare, to: '/marcas' },
    { label: 'Marcas interesadas', value: metrics.interestedBrands, icon: Sparkles, to: '/marcas' },
    { label: 'Reuniones pendientes', value: metrics.pendingMeetings, icon: CalendarDays, to: '/calendario' },
    { label: 'Marcas en desarrollo', value: metrics.inDevelopment, icon: TrendingUp, to: '/marcas' },
    { label: 'Listas para comercializar', value: metrics.readyToSell, icon: Rocket, to: '/marcas' },
    { label: 'Total de inversores', value: metrics.totalInvestors, icon: UsersRound, to: '/inversores' },
    { label: 'Inversores activos', value: metrics.activeInvestors, icon: UsersRound, to: '/inversores' },
    { label: 'Reuniones comerciales', value: metrics.commercialMeetings, icon: CalendarDays, to: '/calendario' },
    { label: 'Negociaciones abiertas', value: metrics.openNegotiations, icon: Handshake, to: '/inversores' },
    { label: 'Cierres concretados', value: metrics.closedDeals, icon: CheckCircle2, to: '/inversores' },
  ];

  const upcomingMeetings = data.meetings
    .filter((m) => m.status === 'Pendiente')
    .slice(0, 5);
  const pendingTasks = data.tasks.filter((t) => t.status !== 'Completada').slice(0, 6);
  const recentActivity = data.audit_logs.slice(0, 6);

  return (
    <>
      <PageTitle
        eyebrow="RESUMEN EJECUTIVO"
        title="Panel principal"
        description="Indicadores de Formato y Ventas · 300 ARGENTINA"
        actions={
          <>
            <Button variant="outline" onClick={() => setCreate('investors')}>
              <Plus size={16} />
              Nuevo inversor
            </Button>
            <Button onClick={() => setCreate('brands')}>
              <Plus size={16} />
              Nueva marca
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-6 gap-4 mb-6">
        {kpis.map((k) => (
          <button
            key={k.label}
            type="button"
            onClick={() => navigate(k.to)}
            className="panel metric text-left hover:border-primary/40 transition-colors"
          >
            <div className="flex items-start justify-between gap-2 w-full">
              <span className="text-xs font-semibold text-muted-foreground leading-snug">
                {k.label}
              </span>
              <div className="metric-icon shrink-0">
                <k.icon size={17} />
              </div>
            </div>
            <span className="metric-number mt-auto pt-3">{k.value}</span>
          </button>
        ))}
      </div>

      <div className="grid lg:grid-cols-3 gap-5 mb-6">
        <section className="panel p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-semibold">Embudo de Formato</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Marcas por etapa</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/marcas')}
              className="text-xs text-primary font-semibold"
            >
              Ver marcas
            </button>
          </div>
          <div className="space-y-3">
            {metrics.brandStageCounts.map((s, i) => (
              <div key={s.name} className="grid grid-cols-[1fr_90px_28px] items-center gap-2">
                <span className="text-xs truncate" title={s.name}>
                  {s.name}
                </span>
                <progress
                  className={`crm-progress tone-${i % 3}`}
                  max={Math.max(metrics.totalBrands, 1)}
                  value={s.total}
                />
                <span className="text-xs font-semibold text-right">{s.total}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel p-5">
          <div className="flex items-center justify-between mb-4">
            <div>
              <h2 className="font-semibold">Embudo de Ventas</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Inversores por estado</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/inversores')}
              className="text-xs text-primary font-semibold"
            >
              Ver inversores
            </button>
          </div>
          <div className="space-y-3">
            {metrics.investorStageCounts.map((s, i) => (
              <div key={s.name} className="grid grid-cols-[1fr_90px_28px] items-center gap-2">
                <span className="text-xs truncate" title={s.name}>
                  {s.name}
                </span>
                <progress
                  className={`crm-progress tone-${(i + 1) % 3}`}
                  max={Math.max(metrics.totalInvestors, 1)}
                  value={s.total}
                />
                <span className="text-xs font-semibold text-right">{s.total}</span>
              </div>
            ))}
          </div>
        </section>

        <section className="panel flex flex-col">
          <div className="p-5 border-b flex justify-between items-center">
            <div>
              <h2 className="font-semibold">Próximas reuniones</h2>
              <p className="text-xs text-muted-foreground mt-0.5">Tu agenda pendiente</p>
            </div>
            <button
              type="button"
              onClick={() => navigate('/calendario')}
              className="text-muted-foreground hover:text-primary"
              aria-label="Abrir calendario"
            >
              <CalendarDays size={18} />
            </button>
          </div>
          <div className="flex-1">
            {upcomingMeetings.length === 0 ? (
              <Empty title="Agenda despejada">
                <span>No hay próximas reuniones pendientes.</span>
              </Empty>
            ) : (
              <div className="divide-y">
                {upcomingMeetings.map((r) => (
                  <button
                    key={r.id}
                    type="button"
                    onClick={() => navigate('/calendario')}
                    className="w-full text-left p-4 flex gap-3 items-center hover:bg-secondary/60"
                  >
                    <div className="metric-icon shrink-0">
                      <CalendarDays size={17} />
                    </div>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-sm truncate">{r.title}</p>
                      <p className="text-xs text-muted-foreground mt-0.5">
                        {dateLabel(r.starts_at, true)}
                      </p>
                    </div>
                    <ArrowUpRight className="text-muted-foreground shrink-0" size={16} />
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => navigate('/calendario')}
            className="border-t p-3.5 flex items-center justify-center gap-2 text-xs font-semibold text-primary hover:bg-secondary/50"
          >
            Ver calendario completo
            <ArrowRight size={14} />
          </button>
        </section>
      </div>

      <div className="grid xl:grid-cols-[1.3fr_1fr] gap-5">
        <section className="panel">
          <div className="p-5 border-b flex items-center justify-between">
            <h2 className="font-semibold">Tareas y seguimientos</h2>
            <button
              type="button"
              onClick={() => navigate('/tareas')}
              className="text-xs text-primary font-semibold"
            >
              Ver todas
            </button>
          </div>
          {pendingTasks.length === 0 ? (
            <Empty title="Todo al día">
              <span>No hay tareas pendientes.</span>
            </Empty>
          ) : (
            <div className="divide-y">
              {pendingTasks.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => navigate('/tareas')}
                  className="w-full text-left p-4 flex gap-3 items-center hover:bg-secondary/60"
                >
                  <ListTodo className="text-muted-foreground shrink-0" size={18} />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold truncate">{r.title}</p>
                    <p className="text-xs text-muted-foreground">
                      Vence: {dateLabel(r.due_at, true)} · Prioridad {r.priority}
                    </p>
                  </div>
                  <Status value={r.status} />
                </button>
              ))}
            </div>
          )}
        </section>

        <section className="panel">
          <div className="p-5 border-b flex items-center justify-between">
            <h2 className="font-semibold">Actividad reciente</h2>
            <button
              type="button"
              onClick={() => navigate('/actividad')}
              className="text-xs text-primary font-semibold"
            >
              Auditoría completa
            </button>
          </div>
          {recentActivity.length === 0 ? (
            <Empty title="El historial comienza acá">
              <span>No hay modificaciones registradas.</span>
            </Empty>
          ) : (
            <div className="divide-y">
              {recentActivity.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => navigate('/actividad')}
                  className="w-full text-left p-4 flex gap-3 items-start hover:bg-secondary/60"
                >
                  <History className="text-muted-foreground shrink-0 mt-0.5" size={17} />
                  <div className="min-w-0">
                    <p className="text-sm font-medium truncate">
                      {r.action === 'INSERT'
                        ? 'Nuevo registro'
                        : r.action === 'UPDATE'
                          ? 'Registro actualizado'
                          : 'Registro eliminado'}{' '}
                      ·{' '}
                      {String(
                        r.after_data?.name ??
                          r.after_data?.title ??
                          r.before_data?.name ??
                          r.before_data?.title ??
                          r.table_name,
                      )}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {r.actor_name || r.actor_email || 'Equipo'} · {dateLabel(r.occurred_at, true)}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </section>
      </div>

      {create && <EditorModal table={create} open onClose={() => setCreate(null)} />}
    </>
  );
}
