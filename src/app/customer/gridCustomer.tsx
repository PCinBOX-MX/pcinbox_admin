"use client";

import styles from "./customer.module.css";
import gridStyles from "@/app/shared/styles/grid-cells.module.css";
import { GridColDef } from "@mui/x-data-grid";
import {
  Headset,
  KeyRound,
  Pencil,
  Mail,
  Phone,
  ShieldCheck,
  ShoppingBag,
  Store,
  Trash2,
  Truck,
  type LucideIcon,
} from "lucide-react";
import { useMemo } from "react";

function initialsFromName(name?: string, lastname?: string) {
  const first = (name || "").trim().charAt(0);
  const last = (lastname || "").trim().charAt(0);
  const value = `${first}${last}`.toUpperCase();
  return value || "?";
}

function fullName(name?: string, lastname?: string) {
  return [name, lastname].filter(Boolean).join(" ").trim() || "Sin nombre";
}

function formatDateParts(value: unknown) {
  if (!value) return { date: "—", time: "" };
  const d = new Date(String(value));
  if (Number.isNaN(d.getTime())) return { date: "—", time: "" };
  return {
    date: d.toLocaleDateString("es-MX", {
      day: "2-digit",
      month: "short",
      year: "numeric",
    }),
    time: d.toLocaleTimeString("es-MX", {
      hour: "2-digit",
      minute: "2-digit",
    }),
  };
}

function avatarTone(id: unknown) {
  const n = Number(id) || 0;
  const tones = [
    styles.avatarToneA,
    styles.avatarToneB,
    styles.avatarToneC,
    styles.avatarToneD,
  ];
  return tones[Math.abs(n) % tones.length];
}

const ROLE_TAGS: Record<
  string,
  { label: string; className: string; Icon: LucideIcon }
> = {
  admin: { label: "Administrador", className: styles.roleAdmin, Icon: ShieldCheck },
  support: { label: "Soporte", className: styles.roleSupport, Icon: Headset },
  provider: { label: "Proveedor", className: styles.roleProvider, Icon: Truck },
  cashier: { label: "Cajero", className: styles.roleCashier, Icon: Store },
  customer: { label: "Cliente", className: styles.roleCustomer, Icon: ShoppingBag },
};

function roleTag(role?: string) {
  return ROLE_TAGS[String(role || "")] ?? ROLE_TAGS.customer;
}

export type CustomerRow = {
  idUser?: number | string;
  name?: string;
  lastname?: string;
  email?: string;
  username?: string | null;
  phone?: string;
  active?: number | boolean;
  createdAT?: string;
  role?: string;
};

type GridCustomerProps = {
  rows: {
    totalRows: number;
    data: CustomerRow[];
  };
  canDeactivate?: boolean;
  canResetPassword?: boolean;
  canEdit?: boolean;
  onEdit?: (row: CustomerRow) => void;
  onResetPassword?: (row: CustomerRow) => void;
  deactivatingId?: number | string | null;
  onDeleteAccount?: (row: CustomerRow) => void;
};

const GridCustomer = ({
  rows,
  canDeactivate = false,
  canResetPassword = false,
  canEdit = false,
  onEdit,
  onResetPassword,
  deactivatingId = null,
  onDeleteAccount,
}: GridCustomerProps) => {
  const columns: GridColDef[] = useMemo(
    () => {
      const base: GridColDef[] = [
        {
          field: "idUser",
          headerName: "ID",
          minWidth: 96,
          width: 110,
          align: "center",
          headerAlign: "center",
          renderCell: (params) => (
            <div className={`${styles.truncateCell} ${gridStyles.cell}`}>
              <span className={styles.idPill}>#{params.value}</span>
            </div>
          ),
        },
        {
          field: "name",
          headerName: "Cliente",
          minWidth: 240,
          flex: 1.35,
          renderCell: (params) => {
            const name = params.row?.name;
            const lastname = params.row?.lastname;
            const isActive =
              params.row?.active == 1 || params.row?.active === true;
            return (
              <div className={`${styles.truncateCell} ${styles.identity}`}>
                <span
                  className={`${styles.avatar} ${avatarTone(params.row?.idUser)} ${
                    !isActive ? styles.avatarMuted : ""
                  }`}
                  aria-hidden
                >
                  {initialsFromName(name, lastname)}
                </span>
                <div className={styles.identityText}>
                  <span className={styles.identityName}>
                    {fullName(name, lastname)}
                  </span>
                  {(() => {
                    const { label, className, Icon } = roleTag(params.row?.role);
                    return (
                      <span className={`${styles.identityMeta} ${className}`}>
                        <Icon size={12} strokeWidth={2.4} aria-hidden />
                        {label}
                      </span>
                    );
                  })()}
                </div>
              </div>
            );
          },
        },
        {
          field: "email",
          headerName: "Contacto",
          minWidth: 240,
          flex: 1.25,
          renderCell: (params) => {
            const phone = String(params.row?.phone || "").trim();
            return (
              <div className={`${styles.truncateCell} ${styles.contactCell}`}>
                <span className={styles.contactLine} title={params.value || undefined}>
                  <Mail size={14} className={styles.contactIcon} aria-hidden />
                  <span className={styles.email}>
                    {params.row?.username
                      ? `@${params.row.username}${
                          params.value && !String(params.value).endsWith("@sin-correo.local")
                            ? ` · ${params.value}`
                            : ""
                        }`
                      : params.value || "Sin correo"}
                  </span>
                </span>
                <span className={styles.contactLine}>
                  <Phone size={14} className={styles.contactIcon} aria-hidden />
                  {phone ? (
                    <span className={styles.phone}>{phone}</span>
                  ) : (
                    <span className={styles.phoneEmpty}>Sin teléfono</span>
                  )}
                </span>
              </div>
            );
          },
        },
        {
          field: "active",
          headerName: "Estado",
          minWidth: 130,
          width: 150,
          align: "center",
          headerAlign: "center",
          renderCell: (params) => {
            const isActive = params.value == 1 || params.value === true;
            return (
              <div className={`${styles.truncateCell} ${gridStyles.cell}`}>
                <span
                  className={`${styles.statusPill} ${
                    isActive ? styles.statusActive : styles.statusInactive
                  }`}
                >
                  <span className={styles.statusDot} aria-hidden />
                  {isActive ? "Activo" : "Inactivo"}
                </span>
              </div>
            );
          },
        },
        {
          field: "createdAT",
          headerName: "Registro",
          minWidth: 140,
          width: 160,
          align: "center",
          headerAlign: "center",
          renderCell: (params) => {
            const { date, time } = formatDateParts(params.value);
            return (
              <div className={`${styles.truncateCell} ${styles.dateCell}`}>
                <span className={styles.datePrimary}>{date}</span>
                {time ? (
                  <span className={styles.dateSecondary}>{time}</span>
                ) : null}
              </div>
            );
          },
        },
      ];

      if (canDeactivate || canResetPassword || canEdit) {
        base.push({
          field: "actions",
          headerName: "Acciones",
          minWidth: 160,
          width: 190,
          sortable: false,
          filterable: false,
          align: "center",
          headerAlign: "center",
          renderCell: (params) => {
            const isActive =
              params.row?.active == 1 || params.row?.active === true;
            const isAdmin = params.row?.role === "admin";
            const busy =
              deactivatingId != null &&
              String(deactivatingId) === String(params.row?.idUser);
            const disabled = !isActive || isAdmin || busy;

            const canReset =
              canResetPassword && params.row?.role === "cashier" && isActive;
            const canEditRow =
              canEdit && params.row?.role === "cashier" && isActive;
            return (
              <div
                className={`${styles.truncateCell} ${gridStyles.cell}`}
                style={{ display: "flex", gap: 6, justifyContent: "center" }}
              >
                {canEditRow ? (
                  <button
                    type="button"
                    className={styles.actionDelete}
                    title="Editar información"
                    aria-label={`Editar a ${fullName(
                      params.row?.name,
                      params.row?.lastname,
                    )}`}
                    onClick={() => onEdit?.(params.row as CustomerRow)}
                  >
                    <Pencil size={16} strokeWidth={2.25} />
                  </button>
                ) : null}
                {canReset ? (
                  <button
                    type="button"
                    className={styles.actionDelete}
                    title="Restablecer contraseña"
                    aria-label={`Restablecer contraseña de ${fullName(
                      params.row?.name,
                      params.row?.lastname,
                    )}`}
                    onClick={() => onResetPassword?.(params.row as CustomerRow)}
                  >
                    <KeyRound size={16} strokeWidth={2.25} />
                  </button>
                ) : null}
                {canDeactivate ? (
                <button
                  type="button"
                  className={`${styles.actionDelete} ${
                    disabled ? styles.actionDeleteDisabled : ""
                  }`}
                  disabled={disabled}
                  title={
                    isAdmin
                      ? "No se puede eliminar una cuenta admin"
                      : !isActive
                        ? "Cuenta ya eliminada"
                        : "Eliminar cuenta"
                  }
                  aria-label={
                    isActive
                      ? `Eliminar cuenta de ${fullName(
                          params.row?.name,
                          params.row?.lastname,
                        )}`
                      : "Cuenta ya eliminada"
                  }
                  onClick={() => {
                    if (disabled || !onDeleteAccount) return;
                    onDeleteAccount(params.row as CustomerRow);
                  }}
                >
                  <Trash2 size={16} strokeWidth={2.25} />
                </button>
                ) : null}
              </div>
            );
          },
        });
      }

      return base;
    },
    [rows, canDeactivate, canResetPassword, onResetPassword, canEdit, onEdit, deactivatingId, onDeleteAccount],
  );

  return {
    columns,
  };
};

export default GridCustomer;
