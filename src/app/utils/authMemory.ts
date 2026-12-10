/**
 * Solo el rol (para pintar la UI) vive en memoria. El JWT NO se guarda en JavaScript:
 * la sesión viaja únicamente en la cookie httpOnly y el servidor decide permisos.
 */

type MemoryAdminRole = "admin" | "support" | "cashier";

let memoryAdminRole: MemoryAdminRole | null = null;

export function setAdminMemoryRole(role: MemoryAdminRole | null) {
  memoryAdminRole = role;
}

export function getAdminMemoryRole(): MemoryAdminRole | null {
  return memoryAdminRole;
}

export function clearAdminMemoryRole() {
  memoryAdminRole = null;
}

export function clearAdminMemorySession() {
  memoryAdminRole = null;
}
