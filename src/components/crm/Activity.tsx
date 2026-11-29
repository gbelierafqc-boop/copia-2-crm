import { useState } from 'react';
import { Eye } from 'lucide-react';
import { useCrm } from '../../lib/crm/CrmContext';
import { dateLabel, type RecordData } from '../../lib/crm/model';
import { Button, Empty, Modal, PageTitle, Pager } from './Common';

export const tableLabels: Record<string, string> = {
  brands: 'Marcas',
  investors: 'Inversores',
  notes: 'Notas internas',
  messages: 'Mensajes',
  contacts: 'Contactos',
  tasks: 'Tareas',
  meetings: 'Reuniones',
  conversations: 'Conversaciones',
  stages: 'Etapas',
  brand_investors: 'Vinculación de inversores',
};

export function Activity({ recordId }: { recordId?: string }) {
  const { data, authorName } = useCrm();
  const [page, setPage] = useState(0);
  const [selected, setSelected] = useState<RecordData | null>(null);

  const filtered = recordId
    ? data.audit_logs.filter((r) => r.record_id === recordId)
    : data.audit_logs;
  const pageRows = filtered.slice(page * 50, page * 50 + 50);

  return (
    <>
      {!recordId && (
        <PageTitle
          eyebrow="TRAZABILIDAD"
          title="Historial de actividad"
          description="Auditoría completa de quién cambió qué y cuándo."
        />
      )}

      <div className="panel overflow-hidden">
        {!filtered.length ? (
          <Empty title="Sin modificaciones registradas" />
        ) : (
          <div className="overflow-x-auto">
            <table className="crm-table">
              <thead>
                <tr>
                  <th>Acción</th>
                  <th>Registro</th>
                  <th>Autor</th>
                  <th>Fecha y hora</th>
                  <th>Detalle</th>
                </tr>
              </thead>
              <tbody>
                {pageRows.map((r) => (
                  <tr key={r.id}>
                    <td>
                      <span
                        className="badge"
                        data-tone={
                          r.action === 'DELETE'
                            ? 'primary'
                            : r.action === 'INSERT'
                              ? 'success'
                              : ''
                        }
                      >
                        {r.action === 'INSERT'
                          ? 'Creación'
                          : r.action === 'UPDATE'
                            ? 'Edición'
                            : 'Eliminación'}
                      </span>
                    </td>
                    <td>
                      <p className="font-semibold text-sm">
                        {String(
                          r.after_data?.name ??
                            r.after_data?.title ??
                            r.before_data?.name ??
                            r.before_data?.title ??
                            tableLabels[r.table_name ?? ''] ??
                            r.table_name,
                        )}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {tableLabels[r.table_name ?? ''] ?? r.table_name}
                      </p>
                    </td>
                    <td className="whitespace-nowrap">
                      {r.actor_name || authorName(r.actor_id)}
                    </td>
                    <td className="whitespace-nowrap text-muted-foreground">
                      {dateLabel(r.occurred_at, true)}
                    </td>
                    <td>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Ver cambios"
                        aria-label="Ver cambios"
                        onClick={() => setSelected(r)}
                      >
                        <Eye size={16} />
                      </Button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <Pager page={page} count={filtered.length} onChange={setPage} />
      </div>

      <Modal
        open={!!selected}
        onClose={() => setSelected(null)}
        title="Detalle de modificación"
        description={`${selected?.actor_name || authorName(selected?.actor_id)} · ${dateLabel(selected?.occurred_at, true)}`}
        maxWidth="max-w-3xl"
      >
        <div className="grid md:grid-cols-2 gap-4">
          <div>
            <h3 className="font-semibold mb-2 text-sm">Antes</h3>
            <pre className="text-xs bg-secondary p-4 rounded-md whitespace-pre-wrap break-all max-h-96 overflow-y-auto">
              {selected?.before_data ? JSON.stringify(selected.before_data, null, 2) : 'No existía'}
            </pre>
          </div>
          <div>
            <h3 className="font-semibold mb-2 text-sm">Después</h3>
            <pre className="text-xs bg-secondary p-4 rounded-md whitespace-pre-wrap break-all max-h-96 overflow-y-auto">
              {selected?.after_data
                ? JSON.stringify(selected.after_data, null, 2)
                : 'Registro eliminado'}
            </pre>
          </div>
        </div>
      </Modal>
    </>
  );
}
