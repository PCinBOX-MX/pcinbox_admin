"use client";

import { useRouter } from "next/navigation";
import { useEffect, useLayoutEffect, useState } from "react";
import { isAuthPathname } from "../utils/authRoutes";
import UtilsService from "../services/utils";
import {
  AdminRole,
  clearAdminRole,
  isPathAllowedForRole,
  normalizeAdminRole,
  persistAdminRole,
} from "../constants/permissions";
import { clearAdminMemoryToken } from "../utils/authMemory";

export type RouteAccess = "checking" | "allowed" | "denied";

type Verified = { role: AdminRole | null };

/** Última sesión confirmada por el servidor (vive mientras la pestaña esté abierta). */
let verified: Verified | null = null;

const RETRY_MS = 3000;

/**
 * Decide si la ruta puede mostrarse. Una página protegida SOLO se monta cuando el
 * servidor confirmó (cookie httpOnly) que la sesión es válida y cuál es el rol real
 * de la cuenta: un rol escrito a mano en el navegador no muestra nada (ni el menú).
 * Mientras se valida —o si no hay sesión— no se pinta nada.
 * (La seguridad de los datos sigue siendo el backend; esto evita ver la interfaz.)
 */
export default function useRouteAccess(pathname: string | null): RouteAccess {
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);
  const [, force] = useState(0);
  const router = useRouter();
  const { requestGet } = UtilsService();

  const authPage = isAuthPathname(pathname);

  useEffect(() => {
    if (!mounted || authPage) return;
    if (verified) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const run = async () => {
      let role: AdminRole | null = null;
      try {
        const resp = await requestGet("/user/session", { silent: true });
        if (cancelled) return;
        if (resp && resp.status === 200) {
          role = normalizeAdminRole(resp.data?.data?.role);
        } else if (resp && resp.status !== 401 && resp.status !== 403) {
          // Sin conexión con el servidor: sigue sin mostrarse nada y se reintenta.
          timer = setTimeout(run, RETRY_MS);
          return;
        }
      } catch (error: any) {
        if (cancelled) return;
        const status = error?.response?.status;
        if (status !== 401 && status !== 403) {
          timer = setTimeout(run, RETRY_MS);
          return;
        }
      }
      if (!role) {
        // Sesión inexistente, vencida o cuenta desactivada: se limpia la sesión local.
        clearAdminMemoryToken();
        clearAdminRole();
        verified = null;
        router.replace("/features/auth/Login");
      } else {
        verified = { role };
        persistAdminRole(role);
      }
      force((n) => n + 1);
    };
    void run();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mounted, authPage, router]);

  if (authPage) return "allowed";
  if (!mounted) return "checking";
  if (!verified) return "checking";
  if (!verified.role) return "denied";
  return isPathAllowedForRole(verified.role, pathname ?? "") ? "allowed" : "denied";
}
