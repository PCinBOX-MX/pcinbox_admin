"use client";

import { useEffect, useRef, useState } from "react";
import Link from "next/link";
import { CircularProgress } from "@mui/material";
import {
  ArrowLeft,
  Check,
  Copy,
  ExternalLink,
  Eye,
  MessageCircle,
  RefreshCw,
  RotateCcw,
  Search,
  X,
} from "lucide-react";
import AdminPageShell from "../../shared/components/layout/AdminPageShell";
import EmptyState from "../../shared/components/common/emptyState/EmptyState";
import ModernPagination from "../../shared/components/common/paginator/ModernPagination";
import usePermissions from "../../hooks/usePermissions";
import {
  POS_PAYMENT_LINK_PROVIDER_LABELS,
  POS_PAYMENT_LINK_STATUS_LABELS,
  PosPaymentLinkRow,
  PosPaymentLinkStatus,
} from "../../interfaces/pos/pos.interface";
import { formatMoney, formatPosFolio } from "../posFormat";
import useLinksHistory, { LINKS_PAGE_SIZE } from "./useLinksHistory";
import RegenerateLinkDialog from "./RegenerateLinkDialog";
import styles from "./links.module.css";

const STATUS_TILES: Array<{ key: PosPaymentLinkStatus; hint: string }> = [
  { key: "pending", hint: "Esperando el pago del cliente" },
  { key: "paid", hint: "Cobrados y venta completada" },
  { key: "expired", hint: "Vencieron sin pagarse" },
  { key: "cancelled", hint: "Ventas canceladas" },
];

const fmtDateTime = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleString("es-MX", {
        day: "2-digit",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      })
    : "—";

/** Página pública de estatus del link (hospedada en la pasarela). */
function statusHref(row: PosPaymentLinkRow) {
  const base = (process.env.NEXT_PUBLIC_API_URL_PAGOS || "").replace(/\/$/, "");
  return row.linkReferencia && base
    ? `${base}/views/pos-pago/${encodeURIComponent(row.linkReferencia)}`
    : null;
}

function waHref(row: PosPaymentLinkRow) {
  const digits = String(row.customerPhone || "").replace(/\D/g, "");
  if (digits.length < 10 || !row.paymentLinkUrl) return null;
  const full = digits.length === 10 ? `52${digits}` : digits;
  const text = `Hola, aquí está tu link de pago de PCinBOX por ${formatMoney(row.total)} (venta ${formatPosFolio(row.folio)}). Vence a los 15 minutos: ${row.paymentLinkUrl}${row.paymentLinkCode ? ` Tu código de verificación para abrirlo es ${row.paymentLinkCode}.` : ""}`;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

export default function PosPaymentLinksPage() {
  const { hydrated, can } = usePermissions();
  const allowed = hydrated && can("pos.manage");
  const h = useLinksHistory(allowed);
  const tableRef = useRef<HTMLElement | null>(null);
  const [search, setSearch] = useState(h.filters.q);
  const [copiedId, setCopiedId] = useState<number | null>(null);

  // Último valor de búsqueda enviado al server (para no pisar lo que el usuario sigue escribiendo).
  const sentQ = useRef(h.filters.q);
  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const { setFilters } = h;

  // Mantiene el input sincronizado solo ante cambios externos de la URL (p. ej. "Limpiar").
  useEffect(() => {
    if (h.filters.q !== sentQ.current) {
      sentQ.current = h.filters.q;
      setSearch(h.filters.q);
    }
  }, [h.filters.q]);

  // Debounce: espera 500 ms sin teclear antes de consultar al server.
  useEffect(() => {
    const next = search.trim();
    if (next === sentQ.current) return;
    const t = window.setTimeout(() => {
      sentQ.current = next;
      setFilters({ q: next || null });
    }, 500);
    return () => window.clearTimeout(t);
  }, [search, setFilters]);

  const hasFilters = Boolean(
    h.filters.q ||
      h.filters.provider ||
      h.filters.status ||
      h.filters.from ||
      h.filters.to,
  );

  const copy = async (row: PosPaymentLinkRow) => {
    const text = row.linkStatus === "pending" ? row.paymentLinkUrl : row.linkReferencia;
    if (!text) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(row.idPosSale);
      window.setTimeout(() => setCopiedId(null), 1800);
    } catch {
      // Sin permiso de portapapeles: se puede copiar desde "Abrir".
    }
  };

  if (hydrated && !can("pos.manage")) {
    return (
      <AdminPageShell title="Links de pago" subtitle="Acceso restringido">
        <EmptyState
          title="Sin permiso"
          description="Tu rol no puede consultar el Punto de Venta."
        />
      </AdminPageShell>
    );
  }

  return (
    <AdminPageShell
      title="Links de pago"
      subtitle="Historial de links de Mercado Pago y OpenPay generados desde el POS"
      actions={
        <div className={styles.headActions}>
          <span className={styles.liveInfo} aria-live="polite">
            {h.live ? <i className={styles.liveDot} aria-hidden /> : null}
            {h.live ? "En vivo · " : ""}
            {h.lastSyncAt
              ? `Actualizado ${h.lastSyncAt.toLocaleTimeString("es-MX")}`
              : ""}
          </span>
          <button
            type="button"
            className={styles.syncBtn}
            disabled={h.syncing || h.loading}
            onClick={() => void h.syncNow(true)}
            title="Consulta a Mercado Pago y OpenPay el estado real de los links pendientes"
          >
            <RefreshCw size={15} className={h.syncing ? styles.spin : undefined} />
            {h.syncing ? "Sincronizando…" : "Sincronizar"}
          </button>
          <Link href="/punto-de-venta" className={styles.backLink}>
            <ArrowLeft size={15} strokeWidth={2.25} />
            Volver al POS
          </Link>
        </div>
      }
    >
      <RegenerateLinkDialog regen={h.regen} />
      <div className={styles.page}>
        {h.staleError ? (
          <div className={styles.bannerWarn} role="alert">
            <span>
              No se pudo actualizar la lista ({h.staleError}). Estás viendo datos
              {h.lastSyncAt
                ? ` de las ${h.lastSyncAt.toLocaleTimeString("es-MX")}`
                : " anteriores"}
              .
            </span>
            <button type="button" onClick={() => void h.reload()}>
              Reintentar
            </button>
          </div>
        ) : null}
        {h.summary.unrefunded > 0 ? (
          <div className={styles.bannerDanger} role="alert">
            <span>
              <strong>
                {h.summary.unrefunded} pago{h.summary.unrefunded === 1 ? "" : "s"} recibido
                {h.summary.unrefunded === 1 ? "" : "s"} de ventas canceladas sin reembolsar.
              </strong>{" "}
              El reembolso automático no fue posible (p. ej. efectivo o SPEI): devuelve el
              dinero manualmente desde el panel del proveedor.
            </span>
            <button type="button" onClick={() => h.setFilters({ status: "cancelled" })}>
              Ver canceladas
            </button>
          </div>
        ) : null}
        {h.notice ? (
          <div className={styles.bannerOk} role="status">
            {h.notice}
          </div>
        ) : null}

        {/* Resumen: cada tarjeta también filtra por estatus */}
        <section className={styles.tiles} aria-label="Resumen por estatus">
          {STATUS_TILES.map((t) => {
            const active = h.filters.status === t.key;
            return (
              <button
                key={t.key}
                type="button"
                className={`${styles.tile} ${styles[`tile_${t.key}`]} ${active ? styles.tileActive : ""}`}
                aria-pressed={active}
                onClick={() => h.setFilters({ status: active ? null : t.key })}
              >
                <span className={styles.tileLabel}>
                  {POS_PAYMENT_LINK_STATUS_LABELS[t.key]}
                </span>
                <strong className={styles.tileValue}>
                  {h.summary[t.key].toLocaleString("es-MX")}
                </strong>
                <span className={styles.tileHint}>
                  {t.key === "paid"
                    ? `${formatMoney(h.summary.paidAmount)} cobrados`
                    : t.hint}
                </span>
              </button>
            );
          })}
        </section>

        {/* Filtros */}
        <form
          className={styles.filters}
          onSubmit={(e) => {
            e.preventDefault();
            const next = search.trim();
            if (next !== sentQ.current) {
              sentQ.current = next;
              h.setFilters({ q: next || null });
            }
          }}
        >
          <label className={`${styles.field} ${styles.fieldSearch}`}>
            <span>Buscar</span>
            <div className={styles.searchBox}>
              <Search size={15} />
              <input
                ref={searchInputRef}
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Folio, cliente, teléfono, correo o referencia"
              />
              {search ? (
                <button
                  type="button"
                  className={styles.clearInput}
                  aria-label="Borrar búsqueda"
                  title="Borrar búsqueda"
                  onClick={() => {
                    // Limpia al instante (sin esperar el debounce) y devuelve el foco al campo.
                    setSearch("");
                    sentQ.current = "";
                    h.setFilters({ q: null });
                    searchInputRef.current?.focus();
                  }}
                >
                  <X size={14} />
                </button>
              ) : null}
            </div>
          </label>
          <label className={styles.field}>
            <span>Proveedor</span>
            <select
              value={h.filters.provider}
              onChange={(e) => h.setFilters({ provider: e.target.value || null })}
            >
              <option value="">Todos</option>
              <option value="mercadopago">Mercado Pago</option>
              <option value="openpay">OpenPay</option>
            </select>
          </label>
          <label className={styles.field}>
            <span>Estatus</span>
            <select
              value={h.filters.status}
              onChange={(e) => h.setFilters({ status: e.target.value || null })}
            >
              <option value="">Todos</option>
              {(Object.keys(POS_PAYMENT_LINK_STATUS_LABELS) as PosPaymentLinkStatus[]).map(
                (k) => (
                  <option key={k} value={k}>
                    {POS_PAYMENT_LINK_STATUS_LABELS[k]}
                  </option>
                ),
              )}
            </select>
          </label>
          <label className={styles.field}>
            <span>Desde</span>
            <input
              type="date"
              value={h.filters.from}
              max={h.filters.to || undefined}
              onChange={(e) => h.setFilters({ from: e.target.value || null })}
            />
          </label>
          <label className={styles.field}>
            <span>Hasta</span>
            <input
              type="date"
              value={h.filters.to}
              min={h.filters.from || undefined}
              onChange={(e) => h.setFilters({ to: e.target.value || null })}
            />
          </label>
          <div className={styles.filterActions}>
            <button type="submit" className={styles.primaryBtn}>
              <Search size={14} /> Buscar
            </button>
            {hasFilters ? (
              <button
                type="button"
                className={styles.ghostBtn}
                onClick={() =>
                  h.setFilters({
                    q: null,
                    provider: null,
                    status: null,
                    from: null,
                    to: null,
                  })
                }
              >
                <X size={14} /> Limpiar
              </button>
            ) : null}
          </div>
        </form>

        {/* Tabla */}
        <section
          className={`${styles.tableCard} ${h.refreshing ? styles.tableBusy : ""}`}
          ref={tableRef}
          aria-busy={h.loading || h.refreshing}
        >
          {h.refreshing ? <div className={styles.progressBar} aria-hidden /> : null}
          {h.loading ? (
            <div className={styles.loading}>
              <CircularProgress size={22} sx={{ color: "#bb3d4b" }} />
              Cargando links…
            </div>
          ) : h.error ? (
            <div className={styles.errorBox}>
              <EmptyState title="No se pudo cargar el historial" description={h.error} />
              <button
                type="button"
                className={styles.primaryBtn}
                onClick={() => void h.reload()}
              >
                <RefreshCw size={14} /> Reintentar
              </button>
            </div>
          ) : h.rows.length === 0 ? (
            <EmptyState
              title={hasFilters ? "Sin resultados" : "Aún no hay links de pago"}
              description={
                hasFilters
                  ? "Prueba con otros filtros o límpialos."
                  : "Genera un link desde Cobrar con los botones Mercado Pago u OpenPay y aparecerá aquí."
              }
            />
          ) : (
            <div className={styles.tableScroll}>
              <table className={styles.table}>
                <colgroup>
                  <col style={{ width: "11%" }} />
                  <col style={{ width: "19%" }} />
                  <col style={{ width: "14%" }} />
                  <col style={{ width: "23%" }} />
                  <col style={{ width: "15%" }} />
                  <col style={{ width: 150 }} />
                </colgroup>
                <thead>
                  <tr>
                    <th>Venta</th>
                    <th>Cliente</th>
                    <th className={styles.num}>Monto</th>
                    <th>Estatus</th>
                    <th>Fechas</th>
                    <th className={styles.actionsCol}>Acciones</th>
                  </tr>
                </thead>
                <tbody>
                  {h.rows.map((row) => {
                    const busy = h.busyId === row.idPosSale;
                    const isPending = row.linkStatus === "pending";
                    const wa = isPending ? waHref(row) : null;
                    const status = statusHref(row);
                    return (
                      <tr key={row.idPosSale} className={busy ? styles.rowBusy : undefined} aria-busy={busy}>
                        <td data-label="Venta">
                          <strong className={styles.folio}>
                            {formatPosFolio(row.folio)}
                          </strong>
                        </td>
                        <td data-label="Cliente">
                          <strong title={row.customerName || undefined}>{row.customerName || "Sin nombre"}</strong>
                          <span
                            className={styles.sub}
                            title={[row.customerPhone, row.customerEmail].filter(Boolean).join(" · ")}
                          >
                            {[row.customerPhone, row.customerEmail]
                              .filter(Boolean)
                              .join(" · ") || "Sin contacto"}
                          </span>
                        </td>
                        <td className={styles.num} data-label="Monto">
                          <strong>{formatMoney(row.total)}</strong>
                          <span
                            className={`${styles.provider} ${styles[`provider_${row.provider}`]}`}
                          >
                            {POS_PAYMENT_LINK_PROVIDER_LABELS[row.provider]}
                          </span>
                        </td>
                        <td data-label="Estatus">
                          <span
                            className={`${styles.badge} ${styles[`badge_${row.linkStatus}`]}`}
                          >
                            {POS_PAYMENT_LINK_STATUS_LABELS[row.linkStatus]}
                          </span>
                          {row.linkStatus === "paid" && (row.installments ?? 1) > 1 ? (
                            <span
                              className={styles.cbWarn}
                              title="Este cobro se hizo a meses. Debe ser en una sola exhibición: desactiva los meses sin intereses en el proveedor."
                            >
                              Pagado a {row.installments} meses
                            </span>
                          ) : null}
                          {row.chargeback ? (
                            <span
                              className={row.chargeback === "chargeback" ? styles.cbBad : styles.cbWarn}
                              title={
                                row.chargeback === "chargeback"
                                  ? "El banco devolvió este cobro al titular. Reúne evidencia (folio, series, entrega) y responde al proveedor."
                                  : "El titular abrió una disputa sobre este pago. Responde al proveedor con tu evidencia antes del plazo."
                              }
                            >
                              {row.chargeback === "chargeback" ? "Contracargo" : "Disputa abierta"}
                            </span>
                          ) : null}
                          {row.linkStatus === "pending" && row.paymentLinkCode ? (
                            <span
                              className={styles.codeChip}
                              title="Código que el cliente debe escribir al abrir el link"
                            >
                              Código <b>{row.paymentLinkCode}</b>
                            </span>
                          ) : null}
                          {row.lateAlert === "unrefunded" ? (
                            <span className={styles.lateBad}>Cobrado · reembolsar manualmente</span>
                          ) : row.lateAlert === "refunded" ? (
                            <span className={styles.lateOk}>Reembolsado automáticamente</span>
                          ) : null}
                          {row.linkStatus === "paid" &&
                          (row.payMethodDetail || row.payMethodLabel) ? (
                            <span className={styles.sub} title={row.payMethodDetail || row.payMethodLabel || undefined}>
                              {row.payMethodDetail || row.payMethodLabel}
                            </span>
                          ) : null}
                          {row.failureReason ? (
                            <span className={styles.failure} title={row.failureReason}>
                              Último intento: {row.failureReason}
                            </span>
                          ) : null}
                          {row.linkStatus === "no_link" ? (
                            <span className={styles.failure}>
                              No se pudo generar el link
                            </span>
                          ) : null}
                        </td>
                        <td data-label="Fechas">
                          <span className={styles.sub}>
                            Creado {fmtDateTime(row.createdAt)}
                          </span>
                          {row.linkStatus === "paid" ? (
                            <span className={styles.subOk}>
                              Pagado {fmtDateTime(row.paidAt)}
                            </span>
                          ) : row.linkStatus === "pending" ? (
                            <span className={styles.subWarn}>
                              Vence {fmtDateTime(row.expiresAt)}
                            </span>
                          ) : row.linkStatus === "expired" ? (
                            <span className={styles.sub}>
                              Venció {fmtDateTime(row.expiresAt)}
                            </span>
                          ) : null}
                        </td>
                        <td className={styles.actionsCol}>
                          <div className={styles.rowActions}>
                            {/* 5 casillas fijas: los iconos quedan alineados en todas las filas */}
                            <span className={styles.slot}>
                              {status ? (
                                <a
                                  className={styles.iconBtn}
                                  title="Ver estatus del pago"
                                  aria-label="Ver estatus del pago"
                                  href={status}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <Eye size={15} />
                                </a>
                              ) : null}
                            </span>
                            <span className={styles.slot}>
                              {(isPending ? row.paymentLinkUrl : row.linkReferencia) ? (
                                <button
                                  type="button"
                                  className={styles.iconBtn}
                                  title={isPending ? "Copiar link de pago" : "Copiar referencia"}
                                  aria-label={isPending ? "Copiar link de pago" : "Copiar referencia"}
                                  onClick={() => void copy(row)}
                                >
                                  {copiedId === row.idPosSale ? (
                                    <Check size={15} />
                                  ) : (
                                    <Copy size={15} />
                                  )}
                                </button>
                              ) : null}
                            </span>
                            <span className={styles.slot}>
                              {row.linkStatus === "expired" || row.canReplace ? (
                                <button
                                  type="button"
                                  className={`${styles.iconBtn} ${styles.iconBtnAccent}`}
                                  title="Generar un link nuevo (puedes cambiar de proveedor)"
                                  aria-label="Generar un link nuevo"
                                  disabled={busy}
                                  onClick={() => h.regenerateRow(row)}
                                >
                                  {busy ? (
                                    <RefreshCw size={15} className={styles.spin} />
                                  ) : (
                                    <RotateCcw size={15} />
                                  )}
                                </button>
                              ) : null}
                              {isPending && row.paymentLinkUrl ? (
                                <a
                                  className={styles.iconBtn}
                                  title="Abrir link de pago"
                                  aria-label="Abrir link de pago"
                                  href={row.paymentLinkUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <ExternalLink size={15} />
                                </a>
                              ) : null}
                            </span>
                            <span className={styles.slot}>
                              {wa ? (
                                <a
                                  className={styles.iconBtn}
                                  title="Enviar por WhatsApp"
                                  aria-label="Enviar por WhatsApp"
                                  href={wa}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                >
                                  <MessageCircle size={15} />
                                </a>
                              ) : null}
                            </span>
                            <span className={styles.slot}>
                              {isPending || row.linkStatus === "expired" ? (
                                <button
                                  type="button"
                                  className={styles.iconBtn}
                                  title="Consultar estado con el proveedor"
                                  aria-label="Consultar estado con el proveedor"
                                  disabled={busy}
                                  onClick={() => void h.refreshRow(row.idPosSale)}
                                >
                                  <RefreshCw
                                    size={15}
                                    className={busy ? styles.spin : undefined}
                                  />
                                </button>
                              ) : null}
                              {row.linkStatus === "no_link" ? (
                                <button
                                  type="button"
                                  className={`${styles.iconBtn} ${styles.iconBtnAccent}`}
                                  title="Generar un link nuevo"
                                  aria-label="Generar un link nuevo"
                                  disabled={busy}
                                  onClick={() => h.regenerateRow(row)}
                                >
                                  {busy ? (
                                    <RefreshCw size={15} className={styles.spin} />
                                  ) : (
                                    <RotateCcw size={15} />
                                  )}
                                </button>
                              ) : null}
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {!h.loading && !h.error && h.total > 0 ? (
            <div className={styles.pager}>
              <ModernPagination
                page={h.page}
                pageCount={Math.max(h.totalPages, 1)}
                totalItems={h.total}
                pageSize={h.limit}
                pageSizeOptions={[LINKS_PAGE_SIZE, 50, 100]}
                label="links"
                scrollTargetRef={tableRef}
                onPageChange={h.goPage}
                onPageSizeChange={h.setLimit}
              />
            </div>
          ) : null}
        </section>
      </div>
    </AdminPageShell>
  );
}
