import { useState, type FormEvent } from 'react';
import { History, MessageSquare, Pencil, Plus, Save, Trash2 } from 'lucide-react';
import { toast } from 'sonner';
import { useCrm } from '../../lib/crm/CrmContext';
import { removeRecord, saveNote } from '../../lib/crm/db';
import { belongsTo, dateLabel, entityRelation, type RecordData } from '../../lib/crm/model';
import { Activity } from './Activity';
import { Button, ConfirmDialog, Empty, Modal, Pager } from './Common';

export function Notes({ kind, id }: { kind: 'brands' | 'investors'; id: string }) {
  const { access, data, authorName, refreshTables } = useCrm();
  const [page, setPage] = useState(0);
  const [editing, setEditing] = useState<RecordData | null | false>(false);
  const [parent, setParent] = useState<string | null>(null);
  const [history, setHistory] = useState<string | null>(null);
  const [removing, setRemoving] = useState<RecordData | null>(null);
  const [busy, setBusy] = useState(false);

  const relation = entityRelation(kind, id);
  const entityNotes = data.notes.filter((n) => belongsTo(n, kind, id));
  const rootNotes = entityNotes.filter((n) => !n.parent_id);
  const pageRows = rootNotes.slice(page * 50, page * 50 + 50);

  async function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setBusy(true);
    try {
      const f = new FormData(e.currentTarget);
      const current = editing || null;
      await saveNote(access, current?.id ?? null, {
        brand_id: relation.brand_id,
        investor_id: relation.investor_id,
        parent_id: current?.parent_id ?? parent,
        content: String(f.get('content') ?? '').trim(),
      });
      await refreshTables(['notes', 'audit_logs']);
      setEditing(false);
      setParent(null);
      toast.success('Nota interna guardada.');
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar.');
    } finally {
      setBusy(false);
    }
  }

  async function deleteNote() {
    if (!removing) return;
    setBusy(true);
    try {
      await removeRecord(access, 'notes', removing.id);
      await refreshTables(['notes', 'audit_logs']);
      setRemoving(null);
      toast.success('Nota eliminada.');
    } catch {
      toast.error('No se pudo eliminar.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="flex justify-between items-center mb-4">
        <div>
          <h2 className="font-semibold">Notas internas y seguimiento</h2>
          <p className="text-xs text-muted-foreground mt-1">
            Uso exclusivo del equipo de 300 ARGENTINA. Nunca se envían a la marca ni al inversor.
          </p>
        </div>
        <Button
          onClick={() => {
            setEditing(null);
            setParent(null);
          }}
        >
          <Plus size={16} />
          Nueva nota
        </Button>
      </div>

      <div className="panel">
        {!rootNotes.length ? (
          <Empty title="Sin notas internas">
            <span>Registrá observaciones internas y comentarios de seguimiento.</span>
          </Empty>
        ) : (
          <div className="divide-y">
            {pageRows.map((n) => {
              const comments = entityNotes
                .filter((c) => c.parent_id === n.id)
                .sort((a, b) =>
                  String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')),
                );
              return (
                <article key={n.id} className="p-5">
                  <div className="flex justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold">
                        {authorName(n.created_by)}{' '}
                        <span className="text-muted-foreground font-normal">
                          · {dateLabel(n.created_at, true)}
                        </span>
                      </p>
                      <p className="text-sm whitespace-pre-wrap break-words mt-2.5">{n.content}</p>
                      {n.updated_at && n.updated_at !== n.created_at && (
                        <p className="text-xs text-muted-foreground mt-2">
                          Editada por {authorName(n.updated_by)} · {dateLabel(n.updated_at, true)}
                        </p>
                      )}
                    </div>
                    <div className="flex shrink-0">
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Historial de versiones"
                        aria-label="Historial de nota"
                        onClick={() => setHistory(n.id)}
                      >
                        <History size={16} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Editar nota"
                        aria-label="Editar nota"
                        onClick={() => {
                          setEditing(n);
                          setParent(null);
                        }}
                      >
                        <Pencil size={16} />
                      </Button>
                      <Button
                        variant="ghost"
                        size="icon"
                        title="Eliminar nota"
                        aria-label="Eliminar nota"
                        onClick={() => setRemoving(n)}
                      >
                        <Trash2 size={16} />
                      </Button>
                    </div>
                  </div>

                  {comments.map((c) => (
                    <div
                      key={c.id}
                      className="mt-4 ml-3 border-l-2 pl-4 flex justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <p className="text-xs text-muted-foreground">
                          {authorName(c.created_by)} · {dateLabel(c.created_at, true)}
                        </p>
                        <p className="text-sm mt-1 whitespace-pre-wrap break-words">{c.content}</p>
                      </div>
                      <div className="flex shrink-0">
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Editar comentario"
                          aria-label="Editar comentario"
                          onClick={() => setEditing(c)}
                        >
                          <Pencil size={15} />
                        </Button>
                        <Button
                          variant="ghost"
                          size="icon"
                          title="Eliminar comentario"
                          aria-label="Eliminar comentario"
                          onClick={() => setRemoving(c)}
                        >
                          <Trash2 size={15} />
                        </Button>
                      </div>
                    </div>
                  ))}

                  <Button
                    variant="link"
                    size="sm"
                    className="px-0 mt-3"
                    onClick={() => {
                      setEditing(null);
                      setParent(n.id);
                    }}
                  >
                    <MessageSquare size={14} />
                    Agregar comentario de seguimiento
                  </Button>
                </article>
              );
            })}
          </div>
        )}
        <Pager page={page} count={rootNotes.length} onChange={setPage} />
      </div>

      <Modal
        open={editing !== false}
        onClose={() => {
          if (!busy) {
            setEditing(false);
            setParent(null);
          }
        }}
        title={editing ? 'Editar nota' : parent ? 'Agregar comentario' : 'Nueva nota interna'}
        description="Este contenido es interno y nunca se envía a la marca ni al inversor."
      >
        <form onSubmit={submit} className="space-y-4">
          <textarea
            name="content"
            aria-label="Contenido de nota"
            className="field h-40"
            required
            defaultValue={editing ? editing.content ?? '' : ''}
          />
          <Button type="submit" disabled={busy} className="w-full">
            <Save size={16} />
            Guardar
          </Button>
        </form>
      </Modal>

      <Modal
        open={!!history}
        onClose={() => setHistory(null)}
        title="Historial de versiones"
        description="Autor, fecha y contenido de cada modificación."
        maxWidth="max-w-4xl"
      >
        {history && <Activity recordId={history} />}
      </Modal>

      <ConfirmDialog
        open={!!removing}
        onClose={() => setRemoving(null)}
        onConfirm={deleteNote}
        title={`¿Eliminar ${removing?.parent_id ? 'comentario' : 'nota'}?`}
        description="El rastro en auditoría se conserva. Los comentarios asociados también se eliminarán."
        confirmLabel="Eliminar"
        destructive
        busy={busy}
      />
    </>
  );
}
