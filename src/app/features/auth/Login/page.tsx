"use client";

import { useEffect, useState } from "react";
import { Eye, EyeOff } from "lucide-react";
import UtilsService from "@/app/services/utils";
import authStyle from "../auth.module.css";
import useLogin from "@/app/hooks/login.hook";
import {
  Alert,
  Box,
  Button,
  Checkbox,
  CircularProgress,
  FormControlLabel,
  IconButton,
  InputAdornment,
  Link,
  TextField,
  Typography,
} from "@mui/material";
import { useTheContext } from "@/app/hooks/global.hook";
import { isVoluntaryLogoutPending } from "@/app/utils/sessionAuth";

const LoginComponent = () => {
  const { onRouterPush } = UtilsService();
  const {
    handleOnChange,
    handleSubmit,
    dataLogin,
    loadingLogin,
    challenge,
    code,
    setCode,
    codeError,
    resendInfo,
    cooldown,
    trustDevice,
    setTrustDevice,
    verifying,
    resending,
    redirecting,
    handleVerify,
    handleResend,
    cancelVerification,
  } = useLogin();
  const { setDataModal } = useTheContext();
  const busy = loadingLogin || verifying || resending || redirecting;
  const [showPassword, setShowPassword] = useState(false);

  // Si llegamos por logout voluntario, no dejar abierto «Sesión expirada».
  useEffect(() => {
    if (!isVoluntaryLogoutPending()) return;
    setDataModal((prev) => {
      if (!prev.isOpen) return prev;
      if (prev.title === "Sesión expirada") {
        return { ...prev, isOpen: false };
      }
      return prev;
    });
  }, [setDataModal]);

  return (
    <div className={authStyle.card}>
      <div className={authStyle.logoWrap}>
        <img
          src="https://ik.imagekit.io/pcinboxkit/logos/logo.png?updatedAt=1759534318587"
          className={authStyle.logoImg}
          alt="PCinBOX"
          loading="lazy"
        />
      </div>

      <div className={authStyle.heading}>
        <Typography component="h1" variant="h4">
          Bienvenido
        </Typography>
        <Typography component="p" variant="body2">
          {challenge
            ? "Verifica que eres tú"
            : "Accede al panel de administración"}
        </Typography>
      </div>

      {challenge ? (
        <Box
          component="form"
          id="verifyForm"
          onSubmit={handleVerify}
          className={authStyle.form}
          autoComplete="off"
          aria-busy={busy}
          style={{ position: "relative" }}
        >
          {verifying || redirecting ? (
            <div
              role="status"
              aria-live="polite"
              style={{
                position: "absolute",
                inset: -8,
                zIndex: 5,
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: 12,
                borderRadius: 16,
                background: "rgba(255,255,255,0.85)",
                backdropFilter: "blur(2px)",
                fontWeight: 600,
                color: "#334155",
                textAlign: "center",
              }}
            >
              <CircularProgress size={38} sx={{ color: "#bb3d4b" }} />
              <span>
                {redirecting
                  ? "Código correcto. Entrando al panel…"
                  : "Verificando código…"}
              </span>
            </div>
          ) : null}
          <Typography variant="body2">
            Enviamos un código de 6 dígitos a <strong>{challenge.email}</strong>.
            Vence en {challenge.expiresInMinutes} minutos.
          </Typography>
          <TextField
            fullWidth
            required
            autoFocus
            id="code"
            name="code"
            disabled={busy}
            label="Código de verificación"
            placeholder="000000"
            value={code}
            onChange={(e) =>
              setCode(e.target.value.replace(/\D/g, "").slice(0, 6))
            }
            slotProps={{
              htmlInput: {
                inputMode: "numeric",
                autoComplete: "one-time-code",
                maxLength: 6,
                style: { letterSpacing: "0.5em", textAlign: "center", fontSize: 22 },
              },
            }}
          />
          <FormControlLabel
            control={
              <Checkbox
                checked={trustDevice}
                onChange={(e) => setTrustDevice(e.target.checked)}
                disabled={busy}
                size="small"
              />
            }
            label={`Recordar este navegador por ${challenge.trustDays} días (no lo uses en equipos compartidos)`}
            sx={{ alignItems: "flex-start", "& .MuiFormControlLabel-label": { fontSize: 13 } }}
          />
          {codeError ? <Alert severity="error">{codeError}</Alert> : null}
          {resendInfo && !codeError ? (
            <Alert severity="success">{resendInfo}</Alert>
          ) : null}
          <Button
            fullWidth
            size="large"
            type="submit"
            variant="contained"
            color="primary"
            disabled={busy || code.length !== 6}
            sx={{ mt: 0.5, py: 1.35, borderRadius: "12px" }}
          >
            {verifying || redirecting ? (
              <>
                <CircularProgress size={20} color="inherit" sx={{ mr: 1 }} />
                {redirecting ? "Entrando…" : "Verificando…"}
              </>
            ) : (
              "Verificar y entrar"
            )}
          </Button>
          <Button
            fullWidth
            type="button"
            variant="text"
            disabled={busy || cooldown > 0}
            onClick={() => void handleResend()}
          >
            {resending ? (
              <>
                <CircularProgress size={18} color="inherit" sx={{ mr: 1 }} />
                Enviando código…
              </>
            ) : cooldown > 0 ? (
              `Reenviar código en ${cooldown}s`
            ) : (
              "Reenviar código"
            )}
          </Button>
          <Button
            fullWidth
            type="button"
            variant="text"
            color="inherit"
            disabled={busy}
            onClick={cancelVerification}
          >
            Volver
          </Button>
        </Box>
      ) : (
      <Box
        component="form"
        id="loginForm"
        onSubmit={handleSubmit}
        className={authStyle.form}
      >
        <TextField
          fullWidth
          required
          type="text"
          id="email"
          name="email"
          label="Correo o usuario"
          placeholder="tu@email.com o usuario"
          value={dataLogin.email}
          onChange={handleOnChange}
          autoComplete="username"
          disabled={busy}
        />

        <TextField
          fullWidth
          required
          type={showPassword ? "text" : "password"}
          id="password"
          name="password"
          label="Contraseña"
          placeholder="••••••••"
          value={dataLogin.password}
          onChange={handleOnChange}
          autoComplete="current-password"
          disabled={busy}
          slotProps={{
            input: {
              endAdornment: (
                <InputAdornment position="end">
                  <IconButton
                    size="small"
                    edge="end"
                    disabled={busy}
                    aria-label={
                      showPassword ? "Ocultar contraseña" : "Mostrar contraseña"
                    }
                    aria-pressed={showPassword}
                    onClick={() => setShowPassword((v) => !v)}
                    onMouseDown={(e) => e.preventDefault()}
                  >
                    {showPassword ? <EyeOff size={18} /> : <Eye size={18} />}
                  </IconButton>
                </InputAdornment>
              ),
            },
          }}
        />

        <Button
          fullWidth
          size="large"
          type="submit"
          variant="contained"
          color="primary"
          disabled={busy}
          aria-busy={busy}
          sx={{ mt: 0.5, py: 1.35, borderRadius: "12px" }}
        >
          {loadingLogin || redirecting ? (
            <CircularProgress size={22} color="inherit" />
          ) : (
            "Iniciar sesión"
          )}
        </Button>
      </Box>
      )}
    </div>
  );
};

export default LoginComponent;
