"use client";

import { FormEvent, useCallback, useEffect, useRef, useState } from "react";
import { LoginI } from "../interfaces/login/login.interface";
import UtilsService from "../services/utils";
import {
  persistAdminRole,
  normalizeAdminRole,
  homePathForRole,
} from "../constants/permissions";
import { useTheContext } from "./global.hook";
import { clearVoluntaryLogout } from "../utils/sessionAuth";
import { setAdminMemoryToken } from "../utils/authMemory";

/** Identificador estable de este navegador (para limitar envíos de códigos por dispositivo). */
function getDeviceId(): string {
  try {
    let id = localStorage.getItem("deviceId");
    if (!id) {
      id =
        typeof crypto !== "undefined" && "randomUUID" in crypto
          ? crypto.randomUUID()
          : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      localStorage.setItem("deviceId", id);
    }
    return id;
  } catch {
    return "";
  }
}

/** Llave del navegador habitual (la emite el servidor tras verificar el código). */
const trustKey = (email: string) => `staffTrust:${email.trim().toLowerCase()}`;
function readTrust(email: string): string {
  try {
    return localStorage.getItem(trustKey(email)) || "";
  } catch {
    return "";
  }
}
function writeTrust(email: string, token: string | null) {
  try {
    if (token) localStorage.setItem(trustKey(email), token);
    else localStorage.removeItem(trustKey(email));
  } catch {
    /* sin almacenamiento: simplemente pedirá código cada vez */
  }
}

const useLogin = () => {
  const [dataLogin, setDataLogin] = useState<LoginI>({
    email: "",
    password: "",
  });

  const [loadingLogin, setLoadingLogin] = useState<boolean>(false);

  // Paso 2 (admin y cajero): código de verificación enviado al correo.
  const [challenge, setChallenge] = useState<{
    challengeId: string;
    email: string;
    expiresInMinutes: number;
    trustDays: number;
  } | null>(null);
  const [code, setCode] = useState("");
  const [codeError, setCodeError] = useState("");
  const [cooldown, setCooldown] = useState(0);
  const [resendInfo, setResendInfo] = useState("");
  // Estados de carga separados + cerrojo síncrono (evita doble envío con Enter o clics rápidos).
  const [trustDevice, setTrustDevice] = useState(true);
  const [verifying, setVerifying] = useState(false);
  const [resending, setResending] = useState(false);
  const [redirecting, setRedirecting] = useState(false);
  const actionLockRef = useRef(false);

  useEffect(() => {
    if (cooldown <= 0) return;
    const t = setTimeout(() => setCooldown((c) => c - 1), 1000);
    return () => clearTimeout(t);
  }, [cooldown]);

  const finishLogin = useCallback(
    (data: any, email: string) => {
      const role = normalizeAdminRole(data?.data?.role);
      if (role === "admin" || role === "support" || role === "cashier") {
        clearVoluntaryLogout();
        // Cookie httpOnly + JWT/email en memoria (no identidad en localStorage).
        localStorage.removeItem("token");
        localStorage.removeItem("email");
        setAdminMemoryToken(data?.data?.token || data?.token || null);
        persistAdminRole(role);
        // Se mantiene el bloqueo y la carga hasta que la navegación termine.
        setRedirecting(true);
        onRouterPushRef(homePathForRole(role));
      } else {
        alert("Cuenta no permitida");
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );

  const { requestPost, onRouterPush } = UtilsService();
  const onRouterPushRef = onRouterPush;

  const { setDataModal } = useTheContext();

  const handleOnChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const { name, value } = event.target;

    setDataLogin((prevDataLogin) => ({
      ...prevDataLogin,
      [name]: value,
    }));
  };

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();

    const { email, password } = dataLogin;

    if (!email || !password) {
      setDataModal({
        isOpen: true,
        content: "Completa los campos",
        title: "Error",
        type: "error",
        onConfirm: () => {
          setDataModal((prev) => ({ ...prev, isOpen: false }));
        },
        onClose: () => {
          setDataModal((prev) => ({ ...prev, isOpen: false }));
        },
        showActions: true,
      });
      return;
    }

    try {
      setLoadingLogin(true);
      const resp = await requestPost(
        {
          ...dataLogin,
          deviceId: getDeviceId(),
          trustToken: readTrust(dataLogin.email) || undefined,
        },
        "/user/login",
      );
      setLoadingLogin(false);
      if (resp && resp.status == 200) {
        const data = resp.data;

        if (data?.requiresVerification && data?.data?.challengeId) {
          // La llave guardada ya no sirve (venció o se revocó): se descarta.
          writeTrust(email, null);
          setChallenge({
            challengeId: data.data.challengeId,
            email: data.data.email,
            expiresInMinutes: data.data.expiresInMinutes,
            trustDays: Number(data.data.trustDays) || 7,
          });
          setCode("");
          setCodeError("");
          setResendInfo("");
          setCooldown(Number(data.data.cooldownSeconds) || 60);
          return;
        }

        finishLogin(data, email);
      } else {
        setDataModal({
          isOpen: true,
          content:
            resp?.data?.message ||
            "No pudimos iniciar sesión. Verifica tu correo y contraseña.",
          title: "Error",
          type: "error",
          onConfirm: () => {
            setDataModal((prev) => ({ ...prev, isOpen: false }));
          },
          onClose: () => {
            setDataModal((prev) => ({ ...prev, isOpen: false }));
          },
          showActions: true,
        });
      }
    } catch (error: any) {
      setLoadingLogin(false);
      setDataModal({
        isOpen: true,
        content:
          error?.response?.data?.message ||
          "No pudimos iniciar sesión. Verifica tu correo y contraseña.",
        title: "Error",
        type: "error",
        onConfirm: () => {
          setDataModal((prev) => ({ ...prev, isOpen: false }));
        },
        onClose: () => {
          setDataModal((prev) => ({ ...prev, isOpen: false }));
        },
        showActions: true,
      });
    }
  };

  const handleVerify = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (!challenge || loadingLogin || verifying || resending || redirecting) return;
    if (actionLockRef.current) return;
    const clean = code.replace(/\s+/g, "");
    if (!/^\d{6}$/.test(clean)) {
      setCodeError("Ingresa el código de 6 dígitos.");
      return;
    }
    setCodeError("");
    setResendInfo("");
    actionLockRef.current = true;
    setVerifying(true);
    try {
      const resp = await requestPost(
        { challengeId: challenge.challengeId, code: clean, trustDevice },
        "/user/login/verify",
        { silent: true },
      );
      const newTrust = resp.data?.data?.trustToken;
      if (trustDevice && typeof newTrust === "string") {
        writeTrust(dataLogin.email, newTrust);
      }
      finishLogin(resp.data, dataLogin.email);
    } catch (error: any) {
      setCodeError(
        error?.response?.data?.message ||
          "No pudimos verificar el código. Intenta de nuevo.",
      );
      // Bloqueo por intentos fallidos o código vencido: volver al inicio de sesión.
      const locked = error?.response?.status === 429;
      if (locked || /Inicia sesión de nuevo/i.test(error?.response?.data?.message || "")) {
        setChallenge(null);
        setCodeError("");
        setDataLogin((p) => ({ ...p, password: "" }));
        setDataModal({
          isOpen: true,
          type: locked ? "error" : "warning",
          title: locked ? "Acceso bloqueado temporalmente" : "Verificación expirada",
          content:
            error?.response?.data?.message ||
            "Inicia sesión de nuevo para recibir otro código.",
          showActions: true,
          showCancel: false,
          onClose: () => setDataModal((prev) => ({ ...prev, isOpen: false })),
          onConfirm: () => setDataModal((prev) => ({ ...prev, isOpen: false })),
        });
      }
    } finally {
      actionLockRef.current = false;
      setVerifying(false);
    }
  };

  const handleResend = async () => {
    if (!challenge || cooldown > 0 || loadingLogin || verifying || resending || redirecting) return;
    if (actionLockRef.current) return;
    setCodeError("");
    setResendInfo("");
    actionLockRef.current = true;
    setResending(true);
    try {
      const resp = await requestPost(
        { challengeId: challenge.challengeId },
        "/user/login/resend-code",
        { silent: true },
      );
      setResendInfo(resp?.data?.message || "Enviamos un nuevo código.");
      setCooldown(Number(resp?.data?.data?.cooldownSeconds) || 60);
      setCode("");
    } catch (error: any) {
      setCodeError(
        error?.response?.data?.message || "No pudimos reenviar el código.",
      );
      const wait = Number(error?.response?.headers?.["retry-after"]);
      if (Number.isFinite(wait) && wait > 0) setCooldown(wait);
    } finally {
      actionLockRef.current = false;
      setResending(false);
    }
  };

  const cancelVerification = () => {
    if (verifying || resending || redirecting) return;
    setChallenge(null);
    setCode("");
    setCodeError("");
    setResendInfo("");
    setDataLogin((p) => ({ ...p, password: "" }));
  };

  return {
    loadingLogin,
    dataLogin,
    handleSubmit,
    handleOnChange,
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
  };
};

export default useLogin;
