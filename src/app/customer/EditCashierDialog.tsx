"use client";

import { useEffect, useState } from "react";
import { Alert, CircularProgress, Dialog, IconButton, TextField } from "@mui/material";
import { Pencil, X } from "lucide-react";
import { adminFieldSx } from "../theme/adminFieldSx";
import { resolveApiErrorMessage } from "../utils/apiErrorMessage";
import type { CustomerRow } from "./gridCustomer";
import styles from "./createUserDialog.module.css";

export type EditCashierValues = {
  name: string;
  lastname: string;
  email: string;
  username: string;
  phone: string;
};

type Props = {
  target: CustomerRow | null;
  onClose: () => void;
  onSubmit: (values: EditCashierValues) => Promise<void>;
};

const EMAIL_REGEX = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

export default function EditCashierDialog({ target, onClose, onSubmit }: Props) {
  const [form, setForm] = useState<EditCashierValues>({
    name: "",
    lastname: "",
    email: "",
    username: "",
    phone: "",
  });
  const [saving, setSaving] = useState(false);
  const [submitted, setSubmitted] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (!target) return;
    setForm({
      name: target.name ?? "",
      lastname: target.lastname ?? "",
      email: String(target.email ?? "").endsWith("@sin-correo.local") ? "" : (target.email ?? ""),
      username: target.username ?? "",
      phone: target.phone ?? "",
    });
    setSubmitted(false);
    setError("");
  }, [target]);

  const set =
    (key: keyof EditCashierValues) =>
    (e: React.ChangeEvent<HTMLInputElement>) =>
      setForm((f) => ({ ...f, [key]: e.target.value }));

  const nameErr = submitted && !form.name.trim() ? "Indica el nombre." : "";
  const lastnameErr = submitted && !form.lastname.trim() ? "Indica el apellido." : "";
  const emailFilled = form.email.trim().length > 0;
  const usernameFilled = form.username.trim().length > 0;
  const usernameBad = usernameFilled && !/^[a-z0-9][a-z0-9._-]{2,39}$/.test(form.username.trim());
  const emailBad = emailFilled && !EMAIL_REGEX.test(form.email.trim());
  const emailErr = emailBad
    ? "Correo electrónico inválido."
    : submitted && !emailFilled && !usernameFilled
      ? "Indica un correo o un nombre de usuario."
      : "";
  const usernameErr = usernameBad
    ? "3 a 40 caracteres: minúsculas, números, punto, guion o guion bajo"
    : "";

  const close = () => {
    if (!saving) onClose();
  };

  const submit = async () => {
    if (saving) return;
    setSubmitted(true);
    setError("");
    if (
      !form.name.trim() ||
      !form.lastname.trim() ||
      emailBad ||
      usernameBad ||
      (!emailFilled && !usernameFilled)
    ) {
      return;
    }
    setSaving(true);
    try {
      await onSubmit(form);
      onClose();
    } catch (e) {
      if (!(e as { handled?: boolean })?.handled) {
        setError(resolveApiErrorMessage(e, "No se pudo guardar los cambios."));
      }
    } finally {
      setSaving(false);
    }
  };

  return (
    <Dialog
      open={!!target}
      onClose={close}
      fullWidth
      maxWidth="sm"
      sx={{ zIndex: 2000 }}
      slotProps={{ paper: { className: styles.paper } }}
    >
      {saving ? (
        <div className={styles.busyOverlay} role="status" aria-live="polite">
          <CircularProgress size={38} sx={{ color: "#bb3d4b" }} />
          <span>Guardando cambios…</span>
        </div>
      ) : null}
      <div className={styles.header}>
        <span className={styles.headerIcon} aria-hidden>
          <Pencil size={22} />
        </span>
        <div className={styles.headerText}>
          <h2 className={styles.title}>Editar cajero</h2>
          <p className={styles.subtitle}>Actualiza la información de la cuenta.</p>
        </div>
        <IconButton aria-label="Cerrar" onClick={close} disabled={saving}>
          <X size={18} />
        </IconButton>
      </div>

      <form
        className={styles.form}
        noValidate
        autoComplete="off"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className={styles.body}>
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
            <TextField
              size="small"
              label="Nombre de usuario"
              value={form.username}
              onChange={(e) =>
                setForm((f) => ({ ...f, username: e.target.value.toLowerCase().replace(/\s/g, "") }))
              }
              error={!!usernameErr}
              helperText={usernameErr || "Es el usuario con el que el cajero inicia sesión."}
              disabled={saving}
              slotProps={{ htmlInput: { maxLength: 40 } }}
              sx={adminFieldSx}
            />
            <TextField
              size="small"
              type="email"
              label="Correo electrónico (opcional)"
              value={form.email}
              onChange={set("email")}
              error={!!emailErr}
              helperText={emailErr || "También puede iniciar sesión con este correo."}
              disabled={saving}
              slotProps={{ htmlInput: { maxLength: 100 } }}
              sx={adminFieldSx}
            />
            <TextField
              size="small"
              label="Teléfono (opcional)"
              value={form.phone}
              onChange={set("phone")}
              disabled={saving}
              slotProps={{ htmlInput: { maxLength: 45 } }}
              sx={adminFieldSx}
            />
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
          <button type="button" className="admin-btn-ghost" onClick={close} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="admin-btn-primary" disabled={saving} aria-busy={saving}>
            {saving ? <CircularProgress size={16} color="inherit" /> : <Pencil size={16} />}
            {saving ? "Guardando..." : "Guardar cambios"}
          </button>
        </div>
      </form>
    </Dialog>
  );
}
