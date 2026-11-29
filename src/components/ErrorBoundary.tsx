import { Component, type ErrorInfo, type ReactNode } from 'react';
import { ShieldAlert, RotateCcw } from 'lucide-react';

interface Props {
  children: ReactNode;
}

interface State {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): State {
    let message = 'Ocurrió un error inesperado al cargar el CRM.';
    try {
      const parsed = JSON.parse(error.message) as { error?: string; operationType?: string };
      if (parsed?.error) {
        if (parsed.error.includes('Quota exceeded')) {
          message =
            'Se alcanzó el límite diario gratuito de lecturas de Firestore. La cuota se restablece automáticamente mañana.';
        } else if (parsed.error.toLowerCase().includes('permission')) {
          message = 'No tenés permisos suficientes para realizar esta operación.';
        } else {
          message = parsed.error;
        }
      }
    } catch {
      if (error.message) message = error.message;
    }
    return { hasError: true, message };
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    console.error('CRM ErrorBoundary:', error, info);
  }

  render() {
    if (!this.state.hasError) return this.props.children;
    return (
      <div className="min-h-screen flex items-center justify-center bg-background p-6">
        <div className="panel max-w-md w-full p-8 text-center">
          <div className="auth-emblem mx-auto">
            <ShieldAlert size={24} />
          </div>
          <h1 className="text-xl font-bold mb-2">Algo no cargó correctamente</h1>
          <p className="text-sm text-muted-foreground mb-6">{this.state.message}</p>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-md bg-primary text-primary-foreground text-sm font-semibold"
          >
            <RotateCcw size={16} />
            Recargar CRM
          </button>
        </div>
      </div>
    );
  }
}
