"use client";

import { useEffect, useState } from "react";
import {
  Alert,
  CircularProgress,
  Dialog,
  IconButton,
  InputAdornment,
  TextField,
} from "@mui/material";
import { Dices, Eye, EyeOff, KeyRound, X } from "lucide-react";
import { adminFieldSx } from "../theme/adminFieldSx";
import { resolveApiErrorMessage } from "../utils/apiErrorMessage";
import type { CustomerRow } from "./gridCustomer";
import styles from "./createUserDialog.module.css";

type Props = {
  target: CustomerRow | null;
  onClose: () => void;
  onSubmit: (password: string, confirmPassword: string) => Promise<void>;
};

function generatePassword(): string {
  const sets = [
    "abcdefghijkmnpqrstuvwxyz",
    "ABCDEFGHJKLMNPQRSTUVWXYZ",
    "23456789",
    "!@#$%&*?",
  ];
  const all = sets.join("");
  const rand = (n: number) => {
    const buf = new Uint32Array(1);
    crypto.getRandomValues(buf);
    return buf[0] % n;
  };
  const chars = sets.map((s) => s[rand(s.length)]);
  while (chars.length < 14) chars.push(all[rand(all.length)]);
  for (let i = chars.length - 1; i > 0; i--) {
    const j = rand(i + 1);
    [chars[i], chars[j]] = [chars[j], chars[i]];
  }
  return chars.join("");
}

export default function ResetPasswordDialog({ target, onClose, onSubmit }: Props) {
  const [password, setPassword] = useState("");
  const [confirm, setConfirm] = useState("");
  const [showPass, setShowPass] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (target) {
      setPassword("");
      setConfirm("");
      setShowPass(false);
      setShowConfirm(false);
      setError("");
      setDone(false);
    }
  }, [target]);

  const name =
    [target?.name, target?.lastname].filter(Boolean).join(" ").trim() || "este cajero";

  const close = () => {
    if (!saving) onClose();
  };

  const submit = async () => {
    if (saving) return;
    if (!password) return setError("Indica la nueva contraseña.");
    if (password !== confirm) return setError("Las contraseñas no coinciden.");
    setError("");
    setSaving(true);
    try {
      await onSubmit(password, confirm);
      setDone(true);
    } catch (e) {
      if (!(e as { handled?: boolean })?.handled) {
        setError(resolveApiErrorMessage(e, "No se pudo restablecer la contraseña."));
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
      maxWidth="xs"
      sx={{ zIndex: 2000 }}
      slotProps={{ paper: { className: styles.paper } }}
    >
      {saving ? (
        <div className={styles.busyOverlay} role="status" aria-live="polite">
          <CircularProgress size={38} sx={{ color: "#bb3d4b" }} />
          <span>Restableciendo contraseña…</span>
        </div>
      ) : null}
      <div className={styles.header}>
        <span className={styles.headerIcon} aria-hidden>
          <KeyRound size={22} />
        </span>
        <div className={styles.headerText}>
          <h2 className={styles.title}>Restablecer contraseña</h2>
          <p className={styles.subtitle}>{name}</p>
        </div>
        <IconButton aria-label="Cerrar" onClick={close} disabled={saving}>
          <X size={18} />
        </IconButton>
      </div>

      <form
        className={styles.form}
        autoComplete="off"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (!done) void submit();
        }}
      >
        <div className={styles.body}>
          {done ? (
            <Alert severity="success">
              Contraseña restablecida. Compártela con el cajero por un medio seguro.
              <div style={{ marginTop: 8, fontFamily: "monospace", userSelect: "all" }}>
                {password}
              </div>
            </Alert>
          ) : (
            <section className={styles.section}>
              <TextField
                size="small"
                type={showPass ? "text" : "password"}
                label="Nueva contraseña"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                autoComplete="new-password"
                disabled={saving}
                autoFocus
                required
                sx={adminFieldSx}
                slotProps={{
                  htmlInput: { maxLength: 72 },
                  input: {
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
                  },
                }}
              />
              <TextField
                size="small"
                type={showConfirm ? "text" : "password"}
                label="Confirmar contraseña"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                autoComplete="new-password"
                disabled={saving}
                required
                sx={adminFieldSx}
                slotProps={{
                  htmlInput: { maxLength: 72 },
                  input: {
                    endAdornment: (
                      <InputAdornment position="end">
                        <IconButton
                          size="small"
                          aria-label={showConfirm ? "Ocultar confirmación" : "Mostrar confirmación"}
                          onClick={() => setShowConfirm((v) => !v)}
                          edge="end"
                        >
                          {showConfirm ? <EyeOff size={18} /> : <Eye size={18} />}
                        </IconButton>
                      </InputAdornment>
                    ),
                  },
                }}
              />
              <button
                type="button"
                className="admin-btn-ghost"
                disabled={saving}
                onClick={() => {
                  const p = generatePassword();
                  setPassword(p);
                  setConfirm(p);
                  setShowPass(true);
                  setShowConfirm(true);
                }}
              >
                <Dices size={16} />
                Generar contraseña segura
              </button>
            </section>
          )}
        </div>

        {error ? (
          <div className={styles.errorBar} role="alert">
            <Alert severity="error" onClose={() => setError("")}>
              {error}
            </Alert>
          </div>
        ) : null}

        <div className={styles.footer}>
          {done ? (
            <button type="button" className="admin-btn-primary" onClick={onClose}>
              Listo
            </button>
          ) : (
            <>
              <button type="button" className="admin-btn-ghost" onClick={close} disabled={saving}>
                Cancelar
              </button>
              <button type="submit" className="admin-btn-primary" disabled={saving} aria-busy={saving}>
                {saving ? <CircularProgress size={16} color="inherit" /> : <KeyRound size={16} />}
                {saving ? "Guardando..." : "Restablecer"}
              </button>
            </>
          )}
        </div>
      </form>
    </Dialog>
  );
}
