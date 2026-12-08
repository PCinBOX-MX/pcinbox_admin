"use client";

import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { CheckCircle2, Copy, ExternalLink, Loader2, MessageCircle, Printer } from "lucide-react";
import type { PosPaymentLinkProvider, PosSale } from "../interfaces/pos/pos.interface";
import { formatMoney, formatPosFolio } from "./posFormat";
import ModalCloseX from "../shared/components/especific/modal/ModalCloseX";
import styles from "./punto-de-venta.module.css";

const POLL_MS = 5000;

type Props = {
  sale: PosSale;
  error: string | null;
  busy: boolean;
  onClose: () => void;
  onRefresh: (idPosSale: number) => Promise<PosSale | null>;
  /** Link vencido o rechazado: abre la revisión previa para generar uno nuevo. */
  onRegenerate: (idPosSale: number) => void;
  /** El link nunca se generó (falló al crear la venta): reintenta directo, sin otro modal. */
  onRetry: (idPosSale: number, provider?: PosPaymentLinkProvider) => void;
  onPrintTicket: (sale: PosSale) => void;
};

function whatsappHref(phone: string | null | undefined, text: string) {
  const digits = String(phone || "").replace(/\D/g, "");
  if (digits.length < 10) return null;
  // 10 dígitos = México sin lada; si ya trae lada se respeta.
  const full = digits.length === 10 ? `52${digits}` : digits;
  return `https://wa.me/${full}?text=${encodeURIComponent(text)}`;
}

export default function PosPaymentLinkModal({
  sale,
  error,
  busy,
  onClose,
  onRefresh,
  onRegenerate,
  onRetry,
  onPrintTicket,
}: Props) {
  const [copied, setCopied] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const refreshRef = useRef(onRefresh);
  refreshRef.current = onRefresh;

  const isOpenPay = (sale.payments || []).some((p) => p.method === "openpay_link");
  const providerLabel = isOpenPay ? "OpenPay" : "Mercado Pago";
  const link = sale.paymentLinkUrl || "";
  const paid = sale.status === "completed";
  const cancelled = sale.status === "cancelled";
  const expiresAtMs = sale.paymentLinkExpiresAt
    ? new Date(sale.paymentLinkExpiresAt).getTime()
    : null;
  const expired =
    !paid && !cancelled && expiresAtMs != null && expiresAtMs <= now;
  const msLeft = expiresAtMs != null ? Math.max(0, expiresAtMs - now) : null;
  const waiting = !paid && !cancelled && !expired;

  // Reloj para el contador (solo mientras el link esté vigente).
  useEffect(() => {
    if (!waiting || expiresAtMs == null) return;
    const t = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(t);
  }, [waiting, expiresAtMs]);

  // Consulta el estado mientras la venta siga pendiente (el webhook la confirma).
  useEffect(() => {
    // Sigue consultando aunque venza: un pago en tienda/transferencia puede acreditarse después.
    if (paid || cancelled || !link) return;
    const timer = window.setInterval(() => {
      void refreshRef.current(sale.idPosSale);
    }, POLL_MS);
    return () => window.clearInterval(timer);
  }, [paid, cancelled, link, sale.idPosSale]);

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(link);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Sin permiso de portapapeles: el campo es seleccionable.
    }
  };

  const message = `Hola, aquí está tu link de pago de PCinBOX por ${formatMoney(sale.total)} (folio ${formatPosFolio(sale.folio)}): ${link}${sale.paymentLinkCode ? ` Tu código de verificación para abrirlo es ${sale.paymentLinkCode}.` : ""}`;
  const wa = link ? whatsappHref(sale.customerPhone, message) : null;
  const mail = link && sale.customerEmail
    ? `mailto:${sale.customerEmail}?subject=${encodeURIComponent(`Link de pago PCinBOX ${formatPosFolio(sale.folio)}`)}&body=${encodeURIComponent(message)}`
    : null;

  if (typeof document === "undefined") return null;

  return createPortal(
    <div
      className={`${styles.drawer} ${styles.posDrawerPortal}`}
      role="dialog"
      aria-modal="true"
      onClick={onClose}
    >
      <div
        className={styles.drawerPanel}
        style={{
          height: "auto",
          maxHeight: "90vh",
          placeSelf: "center",
          borderRadius: 16,
          width: "min(480px, 94vw)",
          position: "relative",
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <ModalCloseX onClick={onClose} />
        {paid ? (
          <div style={{ display: "flex", gap: 10, alignItems: "center", color: "#047857" }}>
            <CheckCircle2 size={26} />
            <h3 style={{ margin: 0 }}>Pago recibido</h3>
          </div>
        ) : (
          <h3 style={{ margin: 0 }}>Link de pago · {providerLabel}</h3>
        )}
        <p style={{ fontSize: 14, margin: "8px 0 14px" }}>
          Venta {formatPosFolio(sale.folio)} · <strong>{formatMoney(sale.total)}</strong>
          {paid
            ? " · Completada"
            : cancelled
              ? " · Cancelada"
              : expired
                ? " · Link vencido"
                : " · Pendiente de pago"}
        </p>

        {paid ? (
          <p style={{ fontSize: 14, color: "#047857", margin: "0 0 4px" }}>
            {providerLabel} confirmó el pago y la venta quedó completada.
          </p>
        ) : cancelled ? (
          <p style={{ fontSize: 14, margin: 0 }}>Esta venta fue cancelada.</p>
        ) : expired ? (
          <>
            <div
              role="alert"
              style={{
                borderRadius: 12,
                border: "1px solid #fecaca",
                background: "#fef2f2",
                color: "#991b1b",
                padding: "12px 14px",
                fontSize: 14,
                lineHeight: 1.5,
              }}
            >
              <strong>El link de pago venció.</strong> Los links duran 15 minutos y el cliente
              ya no puede pagar con este. La venta sigue pendiente con el inventario apartado:
              genera un link nuevo o cancela la venta desde el historial.
            </div>
            <div className={styles.drawerActions} style={{ marginTop: 12 }}>
              <button
                type="button"
                className={styles.chargeBtn}
                style={{ marginTop: 0 }}
                disabled={busy}
                onClick={() => onRegenerate(sale.idPosSale)}
              >
                {busy ? (<><Loader2 size={15} className={styles.btnSpin} /> Generando…</>) : "Generar nuevo link"}
              </button>
            </div>
          </>
        ) : link ? (
          <>
            <input
              readOnly
              value={link}
              onFocus={(e) => e.currentTarget.select()}
              aria-label="Link de pago"
              style={{
                width: "100%",
                boxSizing: "border-box",
                padding: "10px 12px",
                borderRadius: 10,
                border: "1px solid #d6d3d1",
                fontSize: 13,
                background: "#fff",
              }}
            />
            {sale.paymentLinkCode ? (
              <div
                style={{
                  marginTop: 12,
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 12,
                  padding: "10px 14px",
                  borderRadius: 12,
                  border: "1px solid #c7d2fe",
                  background: "#eef2ff",
                }}
              >
                <span style={{ fontSize: 12.5, color: "#3730a3", lineHeight: 1.4 }}>
                  <strong>Código de verificación</strong>
                  <br />
                  Dáselo al cliente aparte del link; lo pide al abrirlo.
                </span>
                <strong
                  style={{ fontSize: 26, letterSpacing: "0.18em", color: "#1e1b4b", fontVariantNumeric: "tabular-nums" }}
                  aria-label={`Código ${sale.paymentLinkCode.split("").join(" ")}`}
                >
                  {sale.paymentLinkCode}
                </strong>
              </div>
            ) : null}
            <div className={styles.drawerActions} style={{ marginTop: 12 }}>
              <button type="button" className={styles.chargeBtn} style={{ marginTop: 0 }} onClick={() => void copy()}>
                <Copy size={14} /> {copied ? "Copiado" : "Copiar link"}
              </button>
              <a className={styles.secondaryBtn} href={link} target="_blank" rel="noopener noreferrer">
                <ExternalLink size={14} /> Abrir
              </a>
              {wa ? (
                <a className={styles.secondaryBtn} href={wa} target="_blank" rel="noopener noreferrer">
                  <MessageCircle size={14} /> WhatsApp
                </a>
              ) : null}
              {mail ? (
                <a className={styles.secondaryBtn} href={mail}>
                  Correo
                </a>
              ) : null}
            </div>
            {msLeft != null ? (
              <p
                style={{
                  margin: "12px 0 0",
                  fontSize: 13,
                  fontWeight: 700,
                  color: msLeft < 60000 ? "#b91c1c" : "#92400e",
                }}
              >
                Vence en{" "}
                {String(Math.floor(msLeft / 60000)).padStart(2, "0")}:
                {String(Math.floor((msLeft % 60000) / 1000)).padStart(2, "0")}
              </p>
            ) : null}
            <p style={{ fontSize: 12, color: "#6b7280", margin: "12px 0 0" }}>
              Esperando el pago… el inventario está apartado y la venta se completará sola
              al confirmarse. Puedes cerrar esta ventana; la venta sigue en el historial como
              «Pendiente de pago».
            </p>
          </>
        ) : (
          <>
            <p style={{ fontSize: 14, color: "#b91c1c", margin: "0 0 10px" }}>
              {error || "No se pudo generar el link de pago."} La venta quedó pendiente; reintenta
              o cancélala desde el historial.
            </p>
            <div className={styles.drawerActions}>
              <button
                type="button"
                className={styles.chargeBtn}
                style={{ marginTop: 0 }}
                disabled={busy}
                onClick={() => onRetry(sale.idPosSale)}
              >
                {busy ? (<><Loader2 size={15} className={styles.btnSpin} /> Generando…</>) : `Reintentar con ${providerLabel}`}
              </button>
              <button
                type="button"
                className={styles.secondaryBtn}
                disabled={busy}
                onClick={() => onRetry(sale.idPosSale, isOpenPay ? "mercadopago" : "openpay")}
              >
                Probar con {isOpenPay ? "Mercado Pago" : "OpenPay"}
              </button>
            </div>
          </>
        )}

        {paid ? (
          <div className={styles.drawerActions}>
            <button type="button" className={styles.secondaryBtn} onClick={() => onPrintTicket(sale)}>
              <Printer size={14} /> Imprimir ticket
            </button>
          </div>
        ) : null}
      </div>
    </div>,
    document.body,
  );
}
