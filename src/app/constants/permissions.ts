export type AdminRole = "admin" | "support" | "cashier";

export type AdminPermission =
  | "orders.view"
  | "orders.update_status_pay"
  | "orders.update_status_ship"
  | "orders.cancel"
  | "orders.cancel.override"
  | "techsmart.manage"
  | "reservas.manage"
  | "quotes.manage"
  | "quotes.archive"
  | "catalog.manage"
  | "users.view"
  | "users.deactivate"
  | "users.create"
  | "users.reset_password"
  | "users.edit"
  | "settings.manage"
  | "pos.manage"
  | "pos.cash"
  | "pos.cancel"
  | "pos.cancel.override";

export const ROLE_PERMISSIONS: Record<AdminRole, AdminPermission[]> = {
  admin: [
    "orders.view",
    "orders.update_status_pay",
    "orders.update_status_ship",
    "orders.cancel",
    "orders.cancel.override",
    "techsmart.manage",
    "reservas.manage",
    "quotes.manage",
    "quotes.archive",
    "catalog.manage",
    "users.view",
    "users.deactivate",
    "users.create",
    "users.reset_password",
    "users.edit",
    "settings.manage",
    "pos.manage",
    "pos.cash",
    "pos.cancel",
    "pos.cancel.override",
  ],
  support: [
    "orders.view",
    "orders.update_status_pay",
    "orders.update_status_ship",
    "orders.cancel",
    "reservas.manage",
    "users.view",
    "pos.manage",
    "pos.cash",
    "pos.cancel",
  ],
  // Cajero: Punto de Venta (sin pestaña Caja) y Cotizaciones; el backend limita su
  // historial de cobros a los propios.
  cashier: ["pos.manage", "quotes.manage"],
};

export const NAV_PERMISSIONS: Record<string, AdminPermission> = {
  ventas: "orders.view",
  proveedores: "catalog.manage",
  clientes: "users.view",
  reservas: "reservas.manage",
  cotizaciones: "quotes.manage",
  ajustes: "settings.manage",
  puntoDeVenta: "pos.manage",
};

export function normalizeAdminRole(raw: string | null | undefined): AdminRole | null {
  if (raw === "admin") return "admin";
  if (raw === "support") return "support";
  if (raw === "cashier") return "cashier";
  return null;
}

export function roleHasPermission(
  role: AdminRole | null,
  permission: AdminPermission,
): boolean {
  if (!role) return false;
  return ROLE_PERMISSIONS[role]?.includes(permission) ?? false;
}

const ROLE_STORAGE_KEY = "adminRole";

export function persistAdminRole(role: AdminRole) {
  if (typeof window === "undefined") return;
  localStorage.setItem(ROLE_STORAGE_KEY, role);
}

export function readAdminRole(): AdminRole | null {
  if (typeof window === "undefined") return null;
  return normalizeAdminRole(localStorage.getItem(ROLE_STORAGE_KEY));
}

export function clearAdminRole() {
  if (typeof window === "undefined") return;
  localStorage.removeItem(ROLE_STORAGE_KEY);
}

/** Página de inicio según rol (el cajero solo opera el POS). */
export function homePathForRole(role: AdminRole | null): string {
  return role === "cashier" ? "/punto-de-venta" : "/dashboard";
}

const CASHIER_PATHS = ["/punto-de-venta", "/cotizaciones"];

/** El cajero solo puede navegar dentro del Punto de Venta y Cotizaciones. */
export function isPathAllowedForRole(
  role: AdminRole | null,
  pathname: string,
): boolean {
  if (role !== "cashier") return true;
  return CASHIER_PATHS.some(
    (base) => pathname === base || pathname.startsWith(`${base}/`),
  );
}

export const ROLE_LABELS: Record<AdminRole, string> = {
  admin: "Admin",
  support: "Soporte",
  cashier: "Cajero",
};
