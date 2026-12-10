"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { isAuthPathname } from "../utils/authRoutes";
import {
  AdminRole,
  clearAdminRole,
  isPathAllowedForRole,
  normalizeAdminRole,
  persistAdminRole,
} from "../constants/permissions";

export type RouteAccess = "checking" | "allowed" | "denied";

type Verified = { token: string; role: AdminRole | null };

/** Última sesión confirmada por el servidor (vive mientras la pestaña esté abierta). */
let verified: Verified | null = null;

const RETRY_MS = 3000;

async function fetchSession(token: string): Promise<Verified | "network"> {
  try {
    const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
    const res = await fetch(`${base}/user/session`, {
      headers: { Authorization: `Bearer ${token}` },
      cache: "no-store",
    });
    if (res.status === 401 || res.status === 403) return { token, role: null };
    if (!res.ok) return "network";
    const data = await res.json();
    return { token, role: normalizeAdminRole(data?.role) };
  } catch {
    return "network";
  }
}

/**
 * Decide si la ruta puede mostrarse. Una página protegida SOLO se monta cuando el
 * servidor confirmó que el token es válido y cuál es el rol real de la cuenta:
 * un token o rol escritos a mano en el navegador no muestran nada (ni el menú).
 * Mientras se valida —o si no hay sesión— no se pinta nada.
 * (La seguridad de los datos sigue siendo el backend; esto evita ver la interfaz.)
 */
export default function useRouteAccess(pathname: string | null): RouteAccess {
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const [, force] = useState(0);
  const router = useRouter();

  const authPage = isAuthPathname(pathname);
  const token =
    mounted && !authPage && typeof window !== "undefined"
      ? localStorage.getItem("token")
      : null;

  useEffect(() => {
    if (!token) return;
    if (verified?.token === token) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      const result = await fetchSession(token);
      if (cancelled) return;
      if (result === "network") {
        // Sin conexión con el servidor: sigue sin mostrarse nada y se reintenta.
        timer = setTimeout(run, RETRY_MS);
        return;
      }
      if (!result.role) {
        // Token inventado, vencido o cuenta desactivada: se limpia la sesión local.
        localStorage.removeItem("token");
        clearAdminRole();
        verified = null;
        router.replace("/features/auth/Login");
      } else {
        verified = result;
        persistAdminRole(result.role);
      }
      force((n) => n + 1);
    };
    void run();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [token, router]);

  if (authPage) return "allowed";
  if (!mounted) return "checking";
  if (!token) return "denied";
  if (verified?.token !== token) return "checking";
  return isPathAllowedForRole(verified.role, pathname ?? "") ? "allowed" : "denied";
}
