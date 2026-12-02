import { useEffect, useId, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { CloudUpload, Eye, EyeOff, LogIn, MonitorSmartphone } from "lucide-react";
import { useNavigate } from "react-router-dom";
import {
  clearMeta,
  cloud,
  fetchRemote,
  loadMeta,
  metaFor,
  saveMeta,
  saveRemote,
} from "./features/loan/loan-cloud";
import { fingerprint, pushSnapshot } from "./features/loan/loan-backup";
import { KEY, loadState, saveState } from "./features/loan/loan-storage";
import type { LoanState } from "./features/loan/loan-types";
import { CloudContext } from "./features/loan/cloud-context";


function Mark() {
  return (
    <svg viewBox="0 0 32 32" aria-hidden="true" className="mark">
      <rect x="2.5" y="2.5" width="27" height="27" rx="2" />
      <path d="M2.5 21.5h27M18.5 21.5v8M7 17V11l6-4.5L19 11v6" />
      <path d="M11 17v-4h4v4" />
    </svg>
  );
}
function Screen({ children }: { children: React.ReactNode }) {
  return (
    <div className="gate">
      <div className="gate-brand">
        <Mark />
        <span>
          <b>Mi Préstamo</b>
          <small>Préstamo de construcción</small>
        </span>
      </div>
      <div className="sheet gate-card">{children}</div>
    </div>
  );
}

type Recovery = "checking" | "invalid" | { sessionId: string } | null;
const recoveryKey = "control-prestamo:password-recovery";

function authSessionId(token?: string) {
  const payload = token?.split(".")[1];
  if (!payload) return null;
  try {
    const { session_id } = JSON.parse(atob(payload.replace(/-/g, "+").replace(/_/g, "/")));
    return typeof session_id === "string" ? session_id : null;
  } catch {
    return null;
  }
}

function readRecoveryLink() {
  const query = new URLSearchParams(window.location.search);
  const hash = new URLSearchParams(window.location.hash.slice(1));
  if ([query, hash].some((params) => params.has("error_code") || params.has("error_description"))) {
    return "invalid";
  }
  if (hash.get("type") !== "recovery") return null;
  const sessionId = authSessionId(hash.get("access_token") ?? undefined);
  return sessionId ? { sessionId } : "invalid";
}

// Supabase removes the callback tokens from the URL after validation.
const recoveryLink = readRecoveryLink();

function PasswordField({
  label,
  password,
  setPassword,
  autoComplete,
}: {
  label: string;
  password: string;
  setPassword: (value: string) => void;
  autoComplete: "current-password" | "new-password";
}) {
  const id = useId();
  const [visible, setVisible] = useState(false);
  const action = visible ? "Ocultar " : "Mostrar ";
  const toggleLabel = action + label.toLowerCase();
  const Icon = visible ? EyeOff : Eye;
  return (
    <div className="wide">
      <label htmlFor={id}>{label}</label>
      <div className="password-input">
        <input
          id={id}
          type={visible ? "text" : "password"}
          autoComplete={autoComplete}
          required
          value={password}
          onChange={(event) => setPassword(event.target.value)}
        />
        <button
          type="button"
          className="icon password-toggle"
          aria-label={toggleLabel}
          aria-controls={id}
          onClick={() => setVisible(!visible)}
        >
          <Icon aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

function Login({
  expiredLink = false,
  onLeaveRecovery,
}: {
  expiredLink?: boolean;
  onLeaveRecovery?: () => void;
}) {
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [requestingRecovery, setRequestingRecovery] = useState(expiredLink);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { error } = await cloud!.auth.signInWithPassword({ email: email.trim(), password });
      if (error) {
        setError(
          error.message.includes("Invalid login")
            ? "Correo o contraseña incorrectos."
            : "No se pudo iniciar sesión: " + error.message,
        );
      }
    } catch {
      setError("No se pudo iniciar sesión. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  if (requestingRecovery) {
    return (
      <RequestRecovery
        email={email}
        onEmailChange={setEmail}
        expiredLink={expiredLink}
        onBack={() => {
          setRequestingRecovery(false);
          onLeaveRecovery?.();
        }}
      />
    );
  }
  return (
    <Screen>
      <h2>Iniciar sesión</h2>
      <p className="muted">Tus pagos se guardan en tu cuenta y se ven igual en todos tus dispositivos.</p>
      <form className="form gate-form" onSubmit={submit}>
        <label className="wide">
          Correo
          <input type="email" autoComplete="email" required value={email} onChange={(event) => setEmail(event.target.value)} />
        </label>
        <PasswordField label="Contraseña" password={password} setPassword={setPassword} autoComplete="current-password" />
        {error && (
          <p className="wide alert" role="alert">
            {error}
          </p>
        )}
        <button className="button primary wide" disabled={busy}>
          <LogIn aria-hidden="true" />
          {busy ? "Entrando…" : "Entrar"}
        </button>
        <button
          type="button"
          className="gate-link wide"
          disabled={busy}
          onClick={() => {
            setPassword("");
            setError("");
            setRequestingRecovery(true);
          }}
        >
          Recuperar contraseña
        </button>
      </form>
    </Screen>
  );
}

function RequestRecovery({
  email,
  onEmailChange,
  expiredLink,
  onBack,
}: {
  email: string;
  onEmailChange: (value: string) => void;
  expiredLink: boolean;
  onBack: () => void;
}) {
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const { error } = await cloud!.auth.resetPasswordForEmail(email.trim(), {
        redirectTo: new URL("/", window.location.origin).href,
      });
      if (error) {
        setError(
          error.status === 429
            ? "Se alcanzó el límite de envíos. Espera un rato antes de intentarlo de nuevo."
            : "No se pudo solicitar el enlace. Inténtalo de nuevo.",
        );
      } else {
        setSent(true);
      }
    } catch {
      setError("No se pudo solicitar el enlace. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <h2>Recuperar contraseña</h2>
      {sent ? (
        <p className="notice ok gate-message" role="status">
          Si existe una cuenta con ese correo, recibirás un enlace para cambiar tu contraseña.
        </p>
      ) : (
        <>
          {expiredLink && (
            <p className="alert" role="alert">El enlace venció o ya fue utilizado. Solicita uno nuevo.</p>
          )}
          <p className="muted">Ingresa el correo de tu cuenta para recibir un enlace de recuperación.</p>
          <form className="form gate-form" onSubmit={submit}>
            <label className="wide">
              Correo
              <input type="email" autoComplete="email" required value={email} onChange={(event) => onEmailChange(event.target.value)} />
            </label>
            {error && <p className="wide alert" role="alert">{error}</p>}
            <button className="button primary wide" disabled={busy}>
              {busy ? "Enviando…" : "Enviar enlace"}
            </button>
          </form>
        </>
      )}
      <button type="button" className="button" onClick={onBack} disabled={busy}>
        Volver a iniciar sesión
      </button>
    </Screen>
  );
}

function ResetPassword({ sessionId, onDone }: { sessionId: string; onDone: () => void }) {
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState("");
  async function submit(event: React.FormEvent) {
    event.preventDefault();
    if (password !== confirmPassword) {
      setError("Las contraseñas no coinciden.");
      return;
    }
    setBusy(true);
    setError("");
    try {
      const auth = cloud!.auth;
      const { data } = await auth.getSession();
      if (authSessionId(data.session?.access_token) !== sessionId) {
        setError("La sesión de recuperación cambió. Solicita un enlace nuevo.");
        return;
      }
      const { error } = await auth.updateUser({ password });
      if (error) {
        setError("No se pudo guardar la contraseña: " + error.message);
      } else {
        setPassword("");
        setConfirmPassword("");
        sessionStorage.removeItem(recoveryKey);
        setSaved(true);
      }
    } catch {
      setError("No se pudo guardar la contraseña. Revisa tu conexión e inténtalo de nuevo.");
    } finally {
      setBusy(false);
    }
  }
  return (
    <Screen>
      <h2>Nueva contraseña</h2>
      {saved ? (
        <>
          <p className="notice ok gate-message" role="status">Tu contraseña se actualizó.</p>
          <button type="button" className="button primary" onClick={onDone}>Ir al panel</button>
        </>
      ) : (
        <form className="form gate-form" onSubmit={submit}>
          <PasswordField label="Nueva contraseña" password={password} setPassword={setPassword} autoComplete="new-password" />
          <PasswordField label="Confirmar contraseña" password={confirmPassword} setPassword={setConfirmPassword} autoComplete="new-password" />
          {error && <p className="wide alert" role="alert">{error}</p>}
          <button className="button primary wide" disabled={busy}>
            {busy ? "Guardando…" : "Guardar contraseña"}
          </button>
        </form>
      )}
    </Screen>
  );
}

type Choice = { local: LoanState; remote: LoanState; remoteUpdatedAt: string };

/**
 * Decides which data this device starts with, so that signing in never
 * silently replaces payments that exist only on this device or only online.
 */
async function bootstrap(userId: string): Promise<Choice | null> {
  const remote = await fetchRemote(userId);
  const meta = loadMeta(userId);
  const hasLocal = localStorage.getItem(KEY) !== null;
  const local = loadState();
  if (!remote) {
    const result = await saveRemote(userId, local, null);
    if (!result.ok) return bootstrap(userId);
    saveMeta(metaFor(userId, local, result.updatedAt));
    return null;
  }
  const same = fingerprint(local) === fingerprint(remote.state);
  const takeRemote = () => {
    saveState(remote.state);
    saveMeta(metaFor(userId, remote.state, remote.updatedAt));
    return null;
  };
  if (same || !hasLocal) return takeRemote();
  if (!meta) return { local, remote: remote.state, remoteUpdatedAt: remote.updatedAt };
  const localChanged = fingerprint(local) !== meta.fingerprint;
  const remoteChanged = remote.updatedAt !== meta.updatedAt;
  if (!localChanged) return takeRemote();
  if (!remoteChanged) {
    const result = await saveRemote(userId, local, meta.updatedAt);
    if (result.ok) {
      saveMeta(metaFor(userId, local, result.updatedAt));
      return null;
    }
    return bootstrap(userId);
  }
  return { local, remote: remote.state, remoteUpdatedAt: remote.updatedAt };
}

function ChooseData({
  choice,
  onPick,
}: {
  choice: Choice;
  onPick: (which: "local" | "remote") => void;
}) {
  return (
    <Screen>
      <h2>¿Qué datos quieres usar?</h2>
      <p className="muted">
        Este dispositivo y tu cuenta tienen datos distintos. Elige con cuáles seguir. Los otros no se
        borran: quedan guardados como versión anterior.
      </p>
      <div className="gate-choices">
        <button className="radio" onClick={() => onPick("remote")}>
          <CloudUpload aria-hidden="true" />
          <span>
            <b>Los de mi cuenta</b>
            <small>{choice.remote.payments.length} pagos registrados</small>
          </span>
        </button>
        <button className="radio" onClick={() => onPick("local")}>
          <MonitorSmartphone aria-hidden="true" />
          <span>
            <b>Los de este dispositivo</b>
            <small>{choice.local.payments.length} pagos registrados</small>
          </span>
        </button>
      </div>
    </Screen>
  );
}

export default function CloudGate({ children }: { children: React.ReactNode }) {
  const navigate = useNavigate();
  const [session, setSession] = useState<Session | null | undefined>(cloud ? undefined : null);
  const [recovery, setRecovery] = useState<Recovery>(
    recoveryLink === "invalid" ? "invalid" : recoveryLink ? "checking" : null,
  );
  const [phase, setPhase] = useState<"loading" | "choose" | "ready" | "error">("loading");
  const [choice, setChoice] = useState<Choice | null>(null);
  const [error, setError] = useState("");
  const userId = session?.user.id;

  useEffect(() => {
    const auth = cloud?.auth;
    if (!auth) return;
    let active = true;
    const callback = typeof recoveryLink === "object" ? recoveryLink : null;
    const { data } = auth.onAuthStateChange((event, nextSession) => {
      setSession(nextSession);
      const id = authSessionId(nextSession?.access_token);
      if (event === "PASSWORD_RECOVERY" && callback && id === callback.sessionId) {
        setRecovery((current) => current === "checking" ? callback : current);
      } else if (event === "INITIAL_SESSION" && id && sessionStorage.getItem(recoveryKey) === id) {
        setRecovery((current) => current ?? { sessionId: id });
      } else if (event === "SIGNED_OUT") {
        sessionStorage.removeItem(recoveryKey);
        setRecovery((current) => current && typeof current === "object" ? "invalid" : current);
      }
    });
    if (callback) {
      // The recovery event can fire before React subscribes.
      void auth.initialize().then(({ error }) => {
        if (active) {
          setRecovery((current) => current === "checking" ? (error ? "invalid" : callback) : current);
        }
      });
    }
    return () => {
      active = false;
      data.subscription.unsubscribe();
    };
  }, []);

  const sessionId = authSessionId(session?.access_token);
  const recoverySession = typeof recovery === "object" ? recovery : null;
  useEffect(() => {
    if (recoverySession && recoverySession.sessionId === sessionId) {
      sessionStorage.setItem(recoveryKey, recoverySession.sessionId);
    }
  }, [recoverySession, sessionId]);

  function finishRecovery() {
    sessionStorage.removeItem(recoveryKey);
    setRecovery(null);
    navigate("/", { replace: true });
  }

  useEffect(() => {
    if (!userId || recovery) return;
    setPhase("loading");
    bootstrap(userId)
      .then((c) => {
        setChoice(c);
        setPhase(c ? "choose" : "ready");
      })
      .catch((e: unknown) => {
        setError(e instanceof Error ? e.message : String(e));
        setPhase("error");
      });
  }, [userId, recovery]);

  if (!cloud) return <>{children}</>;
  if (session === undefined || recovery === "checking") {
    return <Screen><p className="muted">Cargando…</p></Screen>;
  }
  if (recovery === "invalid" || (recoverySession && recoverySession.sessionId !== sessionId)) {
    return <Login key="expired-link" expiredLink onLeaveRecovery={finishRecovery} />;
  }
  if (!session) return <Login />;
  if (recoverySession) return <ResetPassword sessionId={recoverySession.sessionId} onDone={finishRecovery} />;
  if (phase === "loading") return <Screen><p className="muted">Sincronizando tus datos…</p></Screen>;
  if (phase === "error")
    return (
      <Screen>
        <h2>No se pudo conectar</h2>
        <p className="alert">{error}</p>
        <p className="muted">Revisa tu conexión a internet e inténtalo de nuevo.</p>
        <button className="button primary" onClick={() => location.reload()}>
          Reintentar
        </button>
      </Screen>
    );
  if (phase === "choose" && choice)
    return (
      <ChooseData
        choice={choice}
        onPick={async (which) => {
          setPhase("loading");
          try {
            if (which === "remote") {
              pushSnapshot(choice.local, "Datos de este dispositivo antes de usar los de la cuenta");
              saveState(choice.remote);
              saveMeta(metaFor(userId!, choice.remote, choice.remoteUpdatedAt));
            } else {
              const result = await saveRemote(userId!, choice.local, choice.remoteUpdatedAt);
              if (!result.ok) throw new Error("Los datos de la cuenta cambiaron mientras elegías. Vuelve a intentarlo.");
              saveMeta(metaFor(userId!, choice.local, result.updatedAt));
            }
            setPhase("ready");
          } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
            setPhase("error");
          }
        }}
      />
    );
  return (
    <CloudContext.Provider
      value={{
        userId: session.user.id,
        email: session.user.email ?? "",
        async signOut() {
          const client = cloud!;
          const { error } = await client.auth.signOut({ scope: "local" });
          if (error) {
            const { data } = await client.auth.getSession();
            if (data.session) throw error;
          }
          // the data lives in the account; don't leave a copy on this device
          clearMeta();
          localStorage.removeItem(KEY);
          localStorage.removeItem("control-prestamo:snapshots");
        },
      }}
    >
      {children}
    </CloudContext.Provider>
  );
}
