import { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import { Toaster } from 'sonner';
import { ErrorBoundary } from './components/ErrorBoundary';
import { AuthScreen } from './components/crm/AuthScreen';
import { Loading } from './components/crm/Common';
import { CrmShell } from './components/crm/Shell';
import { Dashboard } from './components/crm/Dashboard';
import { Records } from './components/crm/Records';
import { RecordDetail } from './components/crm/RecordDetail';
import { Events } from './components/crm/Events';
import { Activity } from './components/crm/Activity';
import { ChannelHub } from './components/crm/ChannelHub';
import { Settings } from './components/crm/Settings';
import { CrmProvider, useCrm } from './lib/crm/CrmContext';
import { authorizeAndBootstrap, type CrmSessionAccess } from './lib/crm/db';
import { auth, ensureFirestoreOnline, signOutCrm, watchAuth } from './lib/firebase';

function CrmRouter() {
  const { path } = useCrm();

  if (path.startsWith('/marcas/')) {
    const id = decodeURIComponent(path.slice('/marcas/'.length).split('/')[0] || '');
    if (id) return <RecordDetail kind="brands" id={id} />;
  }

  if (path.startsWith('/inversores/')) {
    const id = decodeURIComponent(path.slice('/inversores/'.length).split('/')[0] || '');
    if (id) return <RecordDetail kind="investors" id={id} />;
  }

  switch (path) {
    case '/marcas':
      return <Records kind="brands" />;
    case '/inversores':
      return <Records kind="investors" />;
    case '/comunicaciones':
      return <ChannelHub />;
    case '/tareas':
      return <Events table="tasks" />;
    case '/calendario':
      return <Events table="meetings" />;
    case '/actividad':
      return <Activity />;
    case '/configuracion':
      return <Settings />;
    case '/dashboard':
    default:
      return <Dashboard />;
  }
}

export default function App() {
  const [authReady, setAuthReady] = useState(false);
  const [access, setAccess] = useState<CrmSessionAccess | null>(null);
  const [authError, setAuthError] = useState('');
  const [canRetryConnection, setCanRetryConnection] = useState(false);

  const runBootstrap = useCallback(async (user: User, isActive: () => boolean) => {
    setAuthReady(false);
    setAuthError('');
    setCanRetryConnection(false);

    try {
      const sessionAccess = await authorizeAndBootstrap(user);
      if (!isActive()) return;
      setAccess(sessionAccess);
    } catch (err) {
      if (!isActive()) return;
      const raw = err instanceof Error ? err.message : '';
      let parsedError = raw;
      if (raw && raw !== 'UNAUTHORIZED_CRM_USER') {
        try {
          const parsed = JSON.parse(raw) as { error?: string };
          if (parsed?.error) parsedError = parsed.error;
        } catch {
          // keep raw
        }
      }

      const lower = parsedError.toLowerCase();
      const isOffline =
        lower.includes('client is offline') ||
        lower.includes('unavailable') ||
        lower.includes('failed to fetch');

      if (raw === 'UNAUTHORIZED_CRM_USER') {
        setAuthError(
          'Esta cuenta de Google no está autorizada para acceder a CRM 300 ARGENTINA. Pedile al administrador que la agregue en Configuración.',
        );
        setAccess(null);
        await signOutCrm().catch(() => undefined);
      } else if (isOffline) {
        setCanRetryConnection(true);
        setAuthError(
          'No se pudo conectar con la base de datos (conexión interrumpida o bloqueada temporalmente). Verificá tu internet y tocá "Reintentar conexión".',
        );
        setAccess(null);
      } else {
        setAuthError(parsedError || 'No se pudo validar tu acceso al CRM.');
        setAccess(null);
        await signOutCrm().catch(() => undefined);
      }
    } finally {
      if (isActive()) setAuthReady(true);
    }
  }, []);

  useEffect(() => {
    let active = true;
    const unsub = watchAuth(async (user) => {
      if (!active) return;

      if (!user) {
        setAccess(null);
        setCanRetryConnection(false);
        setAuthReady(true);
        return;
      }

      if (!user.emailVerified) {
        setAuthError(
          'Tu correo electrónico aún no está verificado. Revisá tu casilla (o spam), confirmá el enlace enviado y volvé a ingresar.',
        );
        setAccess(null);
        setCanRetryConnection(false);
        await signOutCrm().catch(() => undefined);
        if (active) setAuthReady(true);
        return;
      }

      await runBootstrap(user, () => active);
    });

    return () => {
      active = false;
      unsub();
    };
  }, [runBootstrap]);

  const handleRetryConnection = useCallback(async () => {
    await ensureFirestoreOnline();
    if (auth.currentUser) {
      await runBootstrap(auth.currentUser, () => true);
    }
  }, [runBootstrap]);

  return (
    <ErrorBoundary>
      <Toaster richColors position="top-right" />
      {!authReady ? (
        <div className="min-h-screen flex items-center justify-center bg-background">
          <Loading label="Verificando acceso al CRM…" />
        </div>
      ) : !access ? (
        <AuthScreen
          externalError={authError}
          onRetryConnection={canRetryConnection ? handleRetryConnection : undefined}
        />
      ) : (
        <CrmProvider access={access}>
          <CrmShell>
            <CrmRouter />
          </CrmShell>
        </CrmProvider>
      )}
    </ErrorBoundary>
  );
}
