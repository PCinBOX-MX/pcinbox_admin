"use client";

import { useMemo, useState } from "react";
import {
  Alert,
  CircularProgress,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  InputAdornment,
  TextField,
} from "@mui/material";
import { Eye, EyeOff, UserPlus, X } from "lucide-react";
import { adminFieldSx } from "../theme/adminFieldSx";
import { resolveApiErrorMessage } from "../utils/apiErrorMessage";

type Props = {
  open: boolean;
  onClose: () => void;
  onSubmit: (data: {
    name: string;
    lastname: string;
    email: string;
    password: string;
    confirmPassword: string;
  }) => Promise<void>;
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

const RULES = [
  { key: "len", label: "12 caracteres o más", test: (p: string) => p.length >= 12 },
  { key: "lower", label: "Una minúscula", test: (p: string) => /[a-z]/.test(p) },
  { key: "upper", label: "Una mayúscula", test: (p: string) => /[A-Z]/.test(p) },
  { key: "num", label: "Un número", test: (p: string) => /\d/.test(p) },
  { key: "sym", label: "Un símbolo", test: (p: string) => /[^A-Za-z0-9]/.test(p) },
  { key: "space", label: "Sin espacios", test: (p: string) => p.length > 0 && !/\s/.test(p) },
];

const EMPTY = { name: "", lastname: "", email: "", password: "", confirmPassword: "" };

export default function CreateUserDialog({ open, onClose, onSubmit }: Props) {
  const [form, setForm] = useState(EMPTY);
  const [showPass, setShowPass] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [submitted, setSubmitted] = useState(false);

  const set = (k: keyof typeof EMPTY) => (e: React.ChangeEvent<HTMLInputElement>) =>
    setForm((prev) => ({ ...prev, [k]: e.target.value }));

  const passed = useMemo(
    () => RULES.map((r) => ({ ...r, ok: r.test(form.password) })),
    [form.password],
  );
  const strongOk = passed.every((r) => r.ok);
  const emailOk = EMAIL_REGEX.test(form.email.trim());
  const matchOk = form.password === form.confirmPassword;
  const nameErr = submitted && !form.name.trim() ? "Ingresa el nombre" : "";
  const lastnameErr = submitted && !form.lastname.trim() ? "Ingresa el apellido" : "";
  const emailErr =
    form.email && !emailOk
      ? "Correo inválido"
      : submitted && !form.email.trim()
        ? "Ingresa el correo"
        : "";
  const passErr =
    submitted && !strongOk ? "La contraseña no cumple los requisitos" : "";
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
    strongOk &&
    !!form.confirmPassword &&
    matchOk;

  const handleClose = () => {
    if (saving) return;
    setForm(EMPTY);
    setError("");
    setSubmitted(false);
    setShowPass(false);
    onClose();
  };

  const submit = async () => {
    if (saving) return;
    setSubmitted(true);
    if (!formValid) {
      setError("Revisa los campos marcados antes de continuar.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      await onSubmit({
        ...form,
        name: form.name.trim(),
        lastname: form.lastname.trim(),
        email: form.email.trim(),
      });
      setForm(EMPTY);
      setSubmitted(false);
      setShowPass(false);
    } catch (err) {
      setError(resolveApiErrorMessage(err, "No pudimos crear el usuario. Intenta de nuevo."));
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
    <Dialog open={open} onClose={handleClose} fullWidth maxWidth="sm" sx={{ zIndex: 2000 }}>
      <DialogTitle sx={{ display: "flex", alignItems: "center", gap: 1, pr: 6 }}>
        <UserPlus size={20} /> Agregar usuario
        <IconButton
          aria-label="Cerrar"
          onClick={handleClose}
          disabled={saving}
          sx={{ position: "absolute", right: 12, top: 12 }}
        >
          <X size={18} />
        </IconButton>
      </DialogTitle>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
        noValidate
      >
        <DialogContent sx={{ display: "grid", gap: 2, pt: "8px !important" }}>
          {error ? <Alert severity="error">{error}</Alert> : null}
          <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: 16 }}>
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
          <TextField
            size="small"
            type="email"
            label="Correo"
            value={form.email}
            onChange={set("email")}
            error={!!emailErr}
            helperText={emailErr || " "}
            disabled={saving}
            slotProps={{ htmlInput: { maxLength: 100 } }}
            sx={adminFieldSx}
            required
          />
          <TextField
            size="small"
            type={showPass ? "text" : "password"}
            label="Contraseña"
            value={form.password}
            onChange={set("password")}
            autoComplete="new-password"
            error={!!passErr}
            disabled={saving}
            slotProps={{ input: passwordAdornment, htmlInput: { maxLength: 72 } }}
            sx={adminFieldSx}
            required
          />
          <ul
            style={{
              margin: 0,
              padding: 0,
              listStyle: "none",
              display: "grid",
              gridTemplateColumns: "1fr 1fr",
              gap: "4px 16px",
              fontSize: "0.8rem",
            }}
          >
            {passed.map((r) => (
              <li key={r.key} style={{ color: r.ok ? "#15803d" : submitted ? "#b91c1c" : "#64748b" }}>
                {r.ok ? "✓" : "○"} {r.label}
              </li>
            ))}
          </ul>
          <TextField
            size="small"
            type={showPass ? "text" : "password"}
            label="Confirmar contraseña"
            value={form.confirmPassword}
            onChange={set("confirmPassword")}
            autoComplete="new-password"
            error={!!confirmErr}
            helperText={confirmErr || " "}
            disabled={saving}
            slotProps={{ htmlInput: { maxLength: 72 } }}
            sx={adminFieldSx}
            required
          />
        </DialogContent>
        <DialogActions sx={{ px: 3, pb: 2 }}>
          <button type="button" className="admin-btn-ghost" onClick={handleClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="admin-btn-primary" disabled={saving} aria-busy={saving}>
            {saving ? <CircularProgress size={16} color="inherit" /> : <UserPlus size={16} />}
            {saving ? "Creando..." : "Crear usuario"}
          </button>
        </DialogActions>
      </form>
    </Dialog>
  );
}
