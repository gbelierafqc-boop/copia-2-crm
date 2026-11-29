import { useEffect, useState, type FormEvent } from 'react';
import { LockKeyhole, ShieldCheck, LoaderCircle, Mail, KeyRound, RefreshCw } from 'lucide-react';
import {
  sendUserPasswordReset,
  signInWithEmail,
  signInWithGoogle,
} from '../../lib/firebase';
import { Button } from './Common';

export function AuthScreen({
  externalError,
  onRetryConnection,
}: {
  externalError?: string;
  onRetryConnection?: () => Promise<void> | void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(externalError ?? '');
  const [info, setInfo] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');

  useEffect(() => {
    if (externalError) {
      setError(externalError);
      setBusy(false);
    }
  }, [externalError]);

  async function handleGoogleLogin() {
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await signInWithGoogle();
    } catch (err) {
      const msg = err instanceof Error ? err.message : '';
      if (msg.includes('popup-closed-by-user')) {
        setError('Se cerró la ventana de acceso antes de completar el ingreso.');
      } else {
        setError('No se pudo iniciar sesión con Google. Intentá nuevamente.');
      }
      setBusy(false);
    }
  }

  async function handlePasswordLogin(e: FormEvent) {
    e.preventDefault();
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await signInWithEmail(email, password);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
      setBusy(false);
    }
  }

  async function handleForgotPassword() {
    if (!email.trim() || !email.includes('@')) {
      setError('Escribí primero tu correo electrónico en el campo de arriba para enviarte el enlace.');
      return;
    }
    setBusy(true);
    setError('');
    setInfo('');
    try {
      await sendUserPasswordReset(email);
      setInfo(
        `Si ${email.trim().toLowerCase()} está habilitado, te enviamos un correo para crear o cambiar tu contraseña.`,
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo enviar el enlace.');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="login-shell">
      <aside className="login-aside">
        <div>
          <img src="/images/300-wordmark.svg" alt="300 ARGENTINA" className="w-44 h-auto" />
          <p className="text-xs text-sidebar-muted mt-4 leading-relaxed">
            Consultora especializada en asesoramiento, desarrollo y expansión de franquicias.
          </p>
        </div>
        <div className="login-bottom border-t border-sidebar-border pt-5 text-xs text-sidebar-muted space-y-2">
          <p className="font-semibold text-sidebar-foreground">Acceso restringido</p>
          <p>
            Solo las cuentas habilitadas por la propietaria de 300 ARGENTINA pueden ingresar a las
            áreas de Formato y Ventas.
          </p>
        </div>
      </aside>

      <main className="login-workspace">
        <div className="login-form">
          <div className="auth-emblem">
            <LockKeyhole size={24} />
          </div>
          <p className="eyebrow mb-3">TU ESPACIO DE TRABAJO</p>
          <h1>Ingresá a CRM 300 ARGENTINA</h1>
          <p className="text-sm text-muted-foreground mt-3 mb-6">
            Accedé con Google (también habilita tu Gmail en las fichas) o con el usuario y contraseña
            asignados por la propietaria.
          </p>

          <button
            type="button"
            className="gsi-material-button"
            disabled={busy}
            onClick={handleGoogleLogin}
          >
            {busy ? (
              <LoaderCircle size={20} className="animate-spin text-primary" />
            ) : (
              <div className="gsi-material-button-content-wrapper">
                <div className="gsi-material-button-icon">
                  <svg
                    version="1.1"
                    xmlns="http://www.w3.org/2000/svg"
                    viewBox="0 0 48 48"
                    style={{ display: 'block' }}
                  >
                    <path
                      fill="#EA4335"
                      d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                    />
                    <path
                      fill="#4285F4"
                      d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                    />
                    <path
                      fill="#FBBC05"
                      d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                    />
                    <path
                      fill="#34A853"
                      d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                    />
                  </svg>
                </div>
                <span className="gsi-material-button-contents">Sign in with Google</span>
              </div>
            )}
          </button>

          <div className="flex items-center gap-3 my-6">
            <div className="h-px bg-border flex-1" />
            <span className="text-[11px] uppercase tracking-wider font-semibold text-muted-foreground">
              o con usuario y contraseña
            </span>
            <div className="h-px bg-border flex-1" />
          </div>

          <form onSubmit={handlePasswordLogin} className="space-y-3">
            <div>
              <label className="field-label" htmlFor="login-email">
                Correo electrónico
              </label>
              <input
                id="login-email"
                type="email"
                className="field"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="integrante@300argentina.com"
                autoComplete="email"
              />
            </div>
            <div>
              <label className="field-label" htmlFor="login-password">
                Contraseña
              </label>
              <input
                id="login-password"
                type="password"
                className="field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                autoComplete="current-password"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <Button type="submit" className="w-full sm:w-auto flex-1" disabled={busy}>
                <KeyRound size={15} />
                Ingresar con contraseña
              </Button>
              <button
                type="button"
                onClick={() => void handleForgotPassword()}
                disabled={busy}
                className="text-xs text-primary font-semibold hover:underline"
              >
                ¿Olvidaste tu contraseña?
              </button>
            </div>
          </form>

          {(error || externalError) && (
            <div
              role="alert"
              className="text-sm text-destructive bg-accent p-3.5 rounded-md mt-4 border border-primary/20 space-y-2.5"
            >
              <p>{error || externalError}</p>
              {onRetryConnection && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setBusy(true);
                    Promise.resolve(onRetryConnection()).finally(() => setBusy(false));
                  }}
                >
                  <RefreshCw size={14} className={busy ? 'animate-spin' : ''} />
                  Reintentar conexión
                </Button>
              )}
            </div>
          )}

          {info && (
            <p
              role="status"
              className="text-sm text-success bg-secondary p-3.5 rounded-md mt-4 border"
            >
              {info}
            </p>
          )}

          <div className="mt-8 pt-6 border-t space-y-3">
            <div className="flex gap-3">
              <ShieldCheck size={18} className="text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground leading-relaxed">
                Cada integrante cuenta con credenciales propias e independientes. Toda modificación
                queda auditada con usuario, fecha y hora.
              </p>
            </div>
            <div className="flex gap-3">
              <Mail size={18} className="text-muted-foreground shrink-0 mt-0.5" />
              <p className="text-xs text-muted-foreground leading-relaxed">
                La propietaria administra altas, bajas, roles y restablecimiento de contraseñas desde{' '}
                <strong>Configuración</strong>.
              </p>
            </div>
          </div>
        </div>
      </main>
    </div>
  );
}
