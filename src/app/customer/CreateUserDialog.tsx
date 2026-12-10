"use client";

import { useEffect, useMemo, useState } from "react";
import {
  Alert,
  CircularProgress,
  Dialog,
  IconButton,
  InputAdornment,
  TextField,
} from "@mui/material";
import {
  AlertTriangle,
  Check,
  Circle,
  Eye,
  EyeOff,
  ShoppingBag,
  Store,
  UserPlus,
  X,
} from "lucide-react";
import { adminFieldSx } from "../theme/adminFieldSx";
import { resolveApiErrorMessage } from "../utils/apiErrorMessage";
import styles from "./createUserDialog.module.css";

export type NewUserRole = "customer" | "cashier";

export type NewUserData = {
  role: NewUserRole;
  name: string;
  lastname: string;
  email: string;
  username: string;
  verificationCode: string;
  password: string;
  confirmPassword: string;
};

export type CodeRequestResult = { email: string; cooldownSeconds: number };

type Props = {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: NewUserData) => Promise<void>;
  /** Envía el código de verificación al correo del admin que está dando de alta. */
  onRequestCode: () => Promise<CodeRequestResult>;
};

const USERNAME_REGEX = /^[a-z0-9][a-z0-9._-]{2,39}$/;

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const RULES = [
  { key: "len", label: "12 caracteres o más", test: (p: string) => p.length >= 12 },
  { key: "lower", label: "Una minúscula", test: (p: string) => /[a-z]/.test(p) },
  { key: "upper", label: "Una mayúscula", test: (p: string) => /[A-Z]/.test(p) },
  { key: "num", label: "Un número", test: (p: string) => /\d/.test(p) },
  { key: "sym", label: "Un símbolo", test: (p: string) => /[^A-Za-z0-9]/.test(p) },
  { key: "space", label: "Sin espacios", test: (p: string) => p.length > 0 && !/\s/.test(p) },
];

const ROLE_OPTIONS: {
  value: NewUserRole;
  label: string;
  description: string;
  Icon: typeof Store;
}[] = [
  {
    value: "cashier",
    label: "Cajero",
    description: "Entra al panel solo al Punto de Venta y ve únicamente sus cobros.",
    Icon: Store,
  },
  {
    value: "customer",
    label: "Cliente",
    description: "Cuenta de la tienda en línea, sin acceso a este panel.",
    Icon: ShoppingBag,
  },
];

const EMPTY: Omit<NewUserData, "role"> = {
  name: "",
  lastname: "",
  email: "",
  username: "",
  verificationCode: "",
  password: "",
  confirmPassword: "",
};

function strengthMeta(score: number, total: number) {
  if (score === 0) return { label: "—", color: "#cbd5e1" };
  if (score < 4) return { label: "Débil", color: "#dc2626" };
  if (score < total) return { label: "Media", color: "#d97706" };
  return { label: "Fuerte", color: "#16a34a" };
}

export default function CreateUserDialog({ open, onClose, onSubmit, onRequestCode }: Props) {
  const [role, setRole] = useState<NewUserRole>("cashier");
  const [form, setForm] = useState(EMPTY);
  const [showPass, setShowPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);
  const [weakConfirmOpen, setWeakConfirmOpen] = useState(false);
  const [sendingCode, setSendingCode] = useState(false);
  const [codeSentTo, setCodeSentTo] = useState("");
  const [cooldown, setCooldown] = useState(0);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const sendCode = async () => {
    if (sendingCode || cooldown > 0 || saving) return;
    setSendingCode(true);
    setError("");
    try {
      const r = await onRequestCode();
      setCodeSentTo(r.email);
      setCooldown(r.cooldownSeconds || 60);
    } catch (err) {
      setError(resolveApiErrorMessage(err, "No pudimos enviar el código. Intenta de nuevo."));
    } finally {
      setSendingCode(false);
    }
  };

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [k]: e.target.value }));

  const passed = useMemo(
    () => RULES.map((r) => ({ ...r, ok: r.test(form.password) })),
    [form.password],
  );
  const score = passed.filter((r) => r.ok).length;
  const strength = strengthMeta(score, RULES.length);
  const isCashier = role === "cashier";
  const emailFilled = form.email.trim().length > 0;
  // Cajero: correo opcional (entra con su usuario). Cliente: correo obligatorio.
  const emailOk = emailFilled ? EMAIL_REGEX.test(form.email.trim()) : isCashier;
  const usernameOk = !isCashier || USERNAME_REGEX.test(form.username.trim());
  const codeOk = /^\d{6}$/.test(form.verificationCode.trim());
  const matchOk = form.password === form.confirmPassword;

  const nameErr = submitted && !form.name.trim() ? "Ingresa el nombre" : "";
  const lastnameErr = submitted && !form.lastname.trim() ? "Ingresa el apellido" : "";
  const emailErr =
    emailFilled && !EMAIL_REGEX.test(form.email.trim())
      ? "Correo inválido"
      : submitted && !isCashier && !emailFilled
        ? "Ingresa el correo"
        : "";
  const usernameErr =
    isCashier && form.username && !usernameOk
      ? "3 a 40 caracteres: minúsculas, números, punto, guion o guion bajo"
      : submitted && isCashier && !form.username.trim()
        ? "Ingresa el nombre de usuario"
        : "";
  const codeErr = submitted && !codeOk ? "Ingresa el código de 6 dígitos" : "";
  const passErr = submitted && !form.password ? "Ingresa la contraseña" : "";
  // Débil = menos de 4 de los 6 criterios. No bloquea: se pide confirmación.
  const isWeak = score < 4;
  const confirmErr = !form.confirmPassword
    ? submitted
      ? "Confirma la contraseña"
      : ""
    : !matchOk
      ? "Las contraseñas no coinciden"
      : "";
  const formValid =
    !!form.name.trim() &&
    !!form.lastname.trim() &&
    emailOk &&
    usernameOk &&
    codeOk &&
    !!form.password &&
    !!form.confirmPassword &&
    matchOk;

  const reset = () => {
    setForm(EMPTY);
    setRole("cashier");
    setError("");
    setSubmitted(false);
    setWeakConfirmOpen(false);
    setShowPass(false);
    setCodeSentTo("");
    setCooldown(0);
  };

  const handleClose = () => {
    if (saving) return;
    reset();
    onClose();
  };

  const submit = () => {
    if (saving) return;
    setSubmitted(true);
    if (!formValid) {
      setError("Revisa los campos marcados antes de continuar.");
      return;
    }
    setError("");
    if (isWeak) {
      setWeakConfirmOpen(true);
      return;
    }
    void doCreate();
  };

  const doCreate = async () => {
    setWeakConfirmOpen(false);
    setSaving(true);
    setError("");
    try {
      await onSubmit({
        ...form,
        role,
        name: form.name.trim(),
        lastname: form.lastname.trim(),
        email: form.email.trim(),
        username: isCashier ? form.username.trim().toLowerCase() : "",
        verificationCode: form.verificationCode.trim(),
      });
      reset();
    } catch (err) {
      // Si el padre ya mostró el modal de error, no se repite aquí.
      if (!(err as { handled?: boolean })?.handled) {
        setError(resolveApiErrorMessage(err, "No pudimos crear el usuario. Intenta de nuevo."));
      }
    } finally {
      setSaving(false);
    }
  };

  const passwordAdornment = {
    endAdornment: (
      <InputAdornment position="end">
        <IconButton
          size="small"
          aria-label={showPass ? "Ocultar contraseña" : "Mostrar contraseña"}
          onClick={() => setShowPass((v) => !v)}
          edge="end"
        >
          {showPass ? <EyeOff size={18} /> : <Eye size={18} />}
        </IconButton>
      </InputAdornment>
    ),
  };

  return (
    <Dialog
      open={open}
      onClose={handleClose}
      fullWidth
      maxWidth="sm"
      sx={{ zIndex: 2000 }}
      slotProps={{ paper: { className: styles.paper } }}
    >
      {saving ? (
        <div className={styles.busyOverlay} role="status" aria-live="polite">
          <CircularProgress size={38} sx={{ color: "#bb3d4b" }} />
          <span>{role === "cashier" ? "Creando cajero…" : "Creando cliente…"}</span>
        </div>
      ) : null}
      <div className={styles.header}>
        <span className={styles.headerIcon} aria-hidden>
          <UserPlus size={22} />
        </span>
        <div className={styles.headerText}>
          <h2 className={styles.title}>Agregar usuario</h2>
          <p className={styles.subtitle}>Crea una cuenta y elige qué tipo de acceso tendrá.</p>
        </div>
        <IconButton aria-label="Cerrar" onClick={handleClose} disabled={saving}>
          <X size={18} />
        </IconButton>
      </div>

      <form
        className={styles.form}
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        noValidate
        autoComplete="off"
      >
        <div className={styles.body}>
          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Tipo de usuario</h3>
            <div className={styles.roleGrid} role="radiogroup" aria-label="Tipo de usuario">
              {ROLE_OPTIONS.map(({ value, label, description, Icon }) => {
                const on = role === value;
                return (
                  <button
                    key={value}
                    type="button"
                    role="radio"
                    aria-checked={on}
                    disabled={saving}
                    className={`${styles.roleCard} ${on ? styles.roleCardOn : ""}`}
                    onClick={() => setRole(value)}
                  >
                    <span className={styles.roleIcon}>
                      <Icon size={18} />
                    </span>
                    <span>
                      <span className={styles.roleName}>{label}</span>
                      <span className={styles.roleDesc}>{description}</span>
                    </span>
                    {on ? <Check size={16} className={styles.roleCheck} /> : null}
                  </button>
                );
              })}
            </div>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Datos personales</h3>
            <div className={styles.row2}>
              <TextField
                size="small"
                label="Nombre"
                value={form.name}
                onChange={set("name")}
                error={!!nameErr}
                helperText={nameErr}
                disabled={saving}
                slotProps={{ htmlInput: { maxLength: 100 } }}
                sx={adminFieldSx}
                required
                autoFocus
              />
              <TextField
                size="small"
                label="Apellido"
                value={form.lastname}
                onChange={set("lastname")}
                error={!!lastnameErr}
                helperText={lastnameErr}
                disabled={saving}
                slotProps={{ htmlInput: { maxLength: 100 } }}
                sx={adminFieldSx}
                required
              />
            </div>
            {isCashier ? (
              <TextField
                size="small"
                label="Nombre de usuario"
                value={form.username}
                onChange={(e) =>
                  setForm((prev) => ({ ...prev, username: e.target.value.toLowerCase().replace(/\s/g, "") }))
                }
                error={!!usernameErr}
                helperText={usernameErr || "Es el usuario con el que el cajero inicia sesión."}
                disabled={saving}
                autoComplete="off"
                slotProps={{
                  htmlInput: { maxLength: 40, "data-lpignore": "true", "data-1p-ignore": "true" },
                }}
                sx={adminFieldSx}
                required
              />
            ) : null}
            <TextField
              size="small"
              type="email"
              label={isCashier ? "Correo electrónico (opcional)" : "Correo electrónico"}
              value={form.email}
              onChange={set("email")}
              error={!!emailErr}
              helperText={emailErr}
              disabled={saving}
              autoComplete="off"
              slotProps={{
                htmlInput: { maxLength: 100, "data-lpignore": "true", "data-1p-ignore": "true" },
              }}
              sx={adminFieldSx}
              required={!isCashier}
            />
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Verificación del administrador</h3>
            <div className={styles.row2}>
              <TextField
                size="small"
                label="Código de verificación"
                value={form.verificationCode}
                onChange={(e) =>
                  setForm((prev) => ({
                    ...prev,
                    verificationCode: e.target.value.replace(/\D/g, "").slice(0, 6),
                  }))
                }
                error={!!codeErr}
                helperText={
                  codeErr ||
                  (codeSentTo
                    ? `Enviado a ${codeSentTo}`
                    : "Se envía al correo del administrador.")
                }
                disabled={saving}
                autoComplete="off"
                slotProps={{
                  htmlInput: {
                    inputMode: "numeric",
                    maxLength: 6,
                    "data-lpignore": "true",
                    "data-1p-ignore": "true",
                  },
                }}
                sx={adminFieldSx}
                required
              />
              <button
                type="button"
                className="admin-btn-secondary"
                onClick={() => void sendCode()}
                disabled={saving || sendingCode || cooldown > 0}
                aria-busy={sendingCode}
              >
                {sendingCode ? <CircularProgress size={16} color="inherit" /> : null}
                {sendingCode
                  ? "Enviando..."
                  : cooldown > 0
                    ? `Reenviar en ${cooldown}s`
                    : codeSentTo
                      ? "Reenviar código"
                      : "Enviar código"}
              </button>
            </div>
          </section>

          <section className={styles.section}>
            <h3 className={styles.sectionTitle}>Acceso</h3>
            <div className={styles.row2}>
              <TextField
                size="small"
                type={showPass ? "text" : "password"}
                label="Contraseña"
                value={form.password}
                onChange={set("password")}
                autoComplete="new-password"
                error={!!passErr}
                helperText={passErr}
                disabled={saving}
                slotProps={{ input: passwordAdornment, htmlInput: { maxLength: 72 } }}
                sx={adminFieldSx}
                required
              />
              <TextField
                size="small"
                type={showPass ? "text" : "password"}
                label="Confirmar contraseña"
                value={form.confirmPassword}
                onChange={set("confirmPassword")}
                autoComplete="new-password"
                error={!!confirmErr}
                helperText={confirmErr}
                disabled={saving}
                slotProps={{ htmlInput: { maxLength: 72 } }}
                sx={adminFieldSx}
                required
              />
            </div>

            <div className={styles.strength} aria-live="polite">
              <div className={styles.strengthTop}>
                <span>Seguridad de la contraseña</span>
                <span style={{ color: strength.color }}>{strength.label}</span>
              </div>
              <div className={styles.bars} aria-hidden>
                {RULES.map((r, i) => (
                  <span
                    key={r.key}
                    className={styles.bar}
                    style={i < score ? { background: strength.color } : undefined}
                  />
                ))}
              </div>
              <ul className={styles.rules}>
                {passed.map((r) => (
                  <li
                    key={r.key}
                    className={`${styles.rule} ${
                      r.ok ? styles.ruleOk : ""
                    }`}
                  >
                    {r.ok ? <Check size={14} /> : <Circle size={10} />}
                    {r.label}
                  </li>
                ))}
              </ul>
            </div>
          </section>
        </div>

        {error ? (
          <div className={styles.errorBar} role="alert">
            <Alert severity="error" onClose={() => setError("")}>
              {error}
            </Alert>
          </div>
        ) : null}

        <div className={styles.footer}>
          <button type="button" className="admin-btn-ghost" onClick={handleClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="admin-btn-primary" disabled={saving} aria-busy={saving}>
            {saving ? <CircularProgress size={16} color="inherit" /> : <UserPlus size={16} />}
            {saving ? "Creando..." : role === "cashier" ? "Crear cajero" : "Crear cliente"}
          </button>
        </div>
      </form>

      <Dialog
        open={weakConfirmOpen}
        onClose={() => setWeakConfirmOpen(false)}
        maxWidth="xs"
        fullWidth
        sx={{ zIndex: 2100 }}
        slotProps={{ paper: { className: styles.weakPaper } }}
      >
        <div className={styles.weakBody}>
          <span className={styles.weakIcon} aria-hidden>
            <AlertTriangle size={26} />
          </span>
          <h3 className={styles.weakTitle}>Contraseña débil</h3>
          <p className={styles.weakText}>
            La contraseña de <strong>{form.name.trim() || "este usuario"}</strong> es
            fácil de adivinar. Se recomienda usar 12 o más caracteres con mayúsculas,
            minúsculas, números y símbolos.
          </p>
          <p className={styles.weakAsk}>¿Estás seguro de que quieres usarla?</p>
        </div>
        <div className={styles.weakActions}>
          <button
            type="button"
            className="admin-btn-secondary"
            onClick={() => setWeakConfirmOpen(false)}
          >
            Cambiar contraseña
          </button>
          <button
            type="button"
            className="admin-btn-primary"
            onClick={() => void doCreate()}
          >
            Usar de todos modos
          </button>
        </div>
      </Dialog>
    </Dialog>
  );
}
