import { useEffect, type ButtonHTMLAttributes, type ReactNode } from 'react';
import { Building2, ChevronLeft, ChevronRight, Inbox, LoaderCircle, Plus, X } from 'lucide-react';

export function Button({
  variant = 'primary',
  size = 'md',
  className = '',
  children,
  ...props
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: 'primary' | 'secondary' | 'outline' | 'ghost' | 'destructive' | 'link';
  size?: 'sm' | 'md' | 'icon';
}) {
  const base =
    'inline-flex items-center justify-center gap-2 rounded-md font-semibold transition-colors disabled:opacity-50 disabled:pointer-events-none whitespace-nowrap';
  const variants: Record<string, string> = {
    primary: 'bg-primary text-primary-foreground hover:opacity-90',
    secondary: 'bg-secondary text-secondary-foreground hover:bg-muted',
    outline: 'border border-input bg-card text-foreground hover:bg-secondary',
    ghost: 'text-foreground hover:bg-secondary',
    destructive: 'bg-primary text-primary-foreground hover:opacity-90',
    link: 'text-primary hover:underline',
  };
  const sizes: Record<string, string> = {
    sm: 'h-8 px-3 text-xs',
    md: 'h-10 px-4 text-sm',
    icon: 'h-9 w-9 p-0',
  };

  return (
    <button
      type={props.type ?? 'button'}
      className={`${base} ${variants[variant]} ${sizes[size]} ${className}`}
      {...props}
    >
      {children}
    </button>
  );
}

export function Modal({
  open,
  onClose,
  title,
  description,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  maxWidth?: string;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4"
      style={{ backgroundColor: 'var(--overlay)' }}
      role="dialog"
      aria-modal="true"
      aria-label={title}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className={`panel w-full ${maxWidth} dialog-scroll p-6 relative`}>
        <div className="flex items-start justify-between gap-4 mb-4">
          <div>
            <h2 className="text-lg font-bold text-foreground">{title}</h2>
            {description && <p className="text-sm text-muted-foreground mt-1">{description}</p>}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="p-1.5 rounded-md text-muted-foreground hover:bg-secondary hover:text-foreground"
          >
            <X size={18} />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  onClose,
  onConfirm,
  title,
  description,
  confirmLabel = 'Confirmar',
  destructive = false,
  busy = false,
  children,
}: {
  open: boolean;
  onClose: () => void;
  onConfirm: () => void;
  title: string;
  description: string;
  confirmLabel?: string;
  destructive?: boolean;
  busy?: boolean;
  children?: ReactNode;
}) {
  return (
    <Modal open={open} onClose={() => !busy && onClose()} title={title} description={description}>
      {children}
      <div className="flex justify-end gap-2 mt-5 pt-4 border-t">
        <Button variant="outline" onClick={onClose} disabled={busy}>
          Cancelar
        </Button>
        <Button
          variant={destructive ? 'destructive' : 'primary'}
          onClick={onConfirm}
          disabled={busy}
        >
          {busy && <LoaderCircle size={16} className="animate-spin" />}
          {confirmLabel}
        </Button>
      </div>
    </Modal>
  );
}

export function Empty({
  title = 'Todavía no hay registros',
  action,
  actionLabel = 'Crear registro',
  children,
}: {
  title?: string;
  action?: () => void;
  actionLabel?: string;
  children?: ReactNode;
}) {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Inbox size={23} />
      </div>
      <h3 className="font-semibold">{title}</h3>
      {children && <p className="text-sm text-muted-foreground max-w-xs">{children}</p>}
      {action && (
        <Button variant="outline" size="sm" className="mt-3" onClick={action}>
          <Plus size={16} />
          {actionLabel}
        </Button>
      )}
    </div>
  );
}

export function Loading({ label = 'Cargando información…' }: { label?: string }) {
  return (
    <div className="empty">
      <LoaderCircle className="animate-spin text-primary" />
      <p className="text-sm text-muted-foreground">{label}</p>
    </div>
  );
}

export function Status({ value }: { value: string | undefined }) {
  const tone =
    value === 'Cerrado' ||
    value === 'Realizada' ||
    value === 'Completada' ||
    value === 'Interesada' ||
    value === 'Derivada al área de Ventas' ||
    value === 'Modelo de franquicia terminado'
      ? 'success'
      : value === 'Pendiente' ||
          value === 'Reunión pendiente' ||
          value === 'En curso' ||
          value === 'Alta'
        ? 'warning'
        : value === 'En desarrollo' ||
            value === 'Negociación' ||
            value === 'Descartada' ||
            value === 'No interesado' ||
            value === 'Cancelada'
          ? 'primary'
          : '';
  return (
    <span className="badge" data-tone={tone}>
      <span className="size-1.5 rounded-full bg-current" />
      {value ?? 'Sin estado'}
    </span>
  );
}

export function PageTitle({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-4 mb-7">
      <div>
        <p className="eyebrow mb-2">{eyebrow}</p>
        <h1 className="page-heading">{title}</h1>
        <p className="text-muted-foreground text-sm mt-2">{description}</p>
      </div>
      <div className="flex flex-wrap gap-2">{actions}</div>
    </div>
  );
}

export function Pager({
  page,
  count,
  pageSize = 50,
  onChange,
}: {
  page: number;
  count: number;
  pageSize?: number;
  onChange: (page: number) => void;
}) {
  return (
    <div className="flex items-center justify-between p-4 border-t text-sm text-muted-foreground">
      <span>
        {count === 0
          ? '0 registros'
          : `${page * pageSize + 1}–${Math.min((page + 1) * pageSize, count)} de ${count}`}
      </span>
      <div className="flex items-center gap-1">
        <Button
          variant="ghost"
          size="icon"
          disabled={page === 0}
          title="Página anterior"
          aria-label="Página anterior"
          onClick={() => onChange(page - 1)}
        >
          <ChevronLeft size={18} />
        </Button>
        <span className="px-2">{page + 1}</span>
        <Button
          variant="ghost"
          size="icon"
          disabled={(page + 1) * pageSize >= count}
          title="Página siguiente"
          aria-label="Página siguiente"
          onClick={() => onChange(page + 1)}
        >
          <ChevronRight size={18} />
        </Button>
      </div>
    </div>
  );
}

export function EntityMark({ name }: { name: string | undefined }) {
  return (
    <span className="inline-flex size-9 shrink-0 items-center justify-center rounded-md bg-secondary font-semibold text-muted-foreground text-xs">
      {name?.slice(0, 2).toUpperCase() || <Building2 size={17} />}
    </span>
  );
}
