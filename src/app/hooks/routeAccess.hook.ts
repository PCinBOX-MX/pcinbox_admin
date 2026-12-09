"use client";

import { useLayoutEffect, useState } from "react";
import { isAuthPathname } from "../utils/authRoutes";
import { isPathAllowedForRole } from "../constants/permissions";
import { readAdminRole } from "../constants/permissions";
import { roleFromToken } from "./usePermissions";

export type RouteAccess = "checking" | "allowed" | "denied";

/**
 * Decide, de forma síncrona en cada render, si la ruta puede mostrarse.
 * AppContent NO monta la página mientras el resultado no sea "allowed", así una
 * ruta prohibida (o sin sesión) nunca se pinta ni dispara sus peticiones.
 * (El redirect real lo hace useProtectedRoute; la seguridad de datos la da el backend.)
 */
export default function useRouteAccess(pathname: string | null): RouteAccess {
  // El servidor y el primer render del cliente no conocen localStorage: "checking".
  const [mounted, setMounted] = useState(false);
  useLayoutEffect(() => setMounted(true), []);

  if (isAuthPathname(pathname)) return "allowed";
  if (!mounted) return "checking";

  const token = localStorage.getItem("token");
  if (!token) return "denied";

  const role = readAdminRole() ?? roleFromToken();
  return isPathAllowedForRole(role, pathname ?? "") ? "allowed" : "denied";
}
