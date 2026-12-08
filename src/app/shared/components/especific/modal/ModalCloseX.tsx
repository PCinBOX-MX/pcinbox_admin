"use client";

import { X } from "lucide-react";

/**
 * Botón "X" para cerrar un modal propio (esquina superior derecha).
 * El contenedor del modal debe tener `position: relative`.
 */
export default function ModalCloseX({
  onClick,
  disabled = false,
}: {
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      className="admin-modal-close"
      onClick={onClick}
      disabled={disabled}
      aria-label="Cerrar"
      style={{ position: "absolute", top: 12, right: 12, zIndex: 2 }}
    >
      <X size={18} strokeWidth={2.5} />
    </button>
  );
}
