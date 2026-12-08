"use client";

import { useCallback, useRef, useState } from "react";
import UtilsService from "../../services/utils";
import type {
  PosLinkLineAction,
  PosLinkRevalReport,
  PosPaymentLinkProvider,
  PosSale,
} from "../../interfaces/pos/pos.interface";

export type RegenTarget = {
  idPosSale: number;
  folio: string;
  provider: PosPaymentLinkProvider;
  total: number;
};

export type PriceMode = "keep" | "current";

/**
 * Flujo para generar un link nuevo de una venta con link vencido:
 * 1) revisa en el servidor si productos, existencias y precios siguen vigentes,
 * 2) deja decidir al admin cuando hay cambios de precio (o explica por qué no se puede),
 * 3) genera el link con la decisión tomada.
 */
export default function useLinkRegeneration(
  onDone: (freshSale: PosSale | undefined) => void | Promise<void>,
) {
  const { requestGet, requestPost } = UtilsService();
  const getRef = useRef(requestGet);
  getRef.current = requestGet;
  const postRef = useRef(requestPost);
  postRef.current = requestPost;
  const doneRef = useRef(onDone);
  doneRef.current = onDone;

  const [target, setTarget] = useState<RegenTarget | null>(null);
  const [report, setReport] = useState<PosLinkRevalReport | null>(null);
  const [checking, setChecking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [mode, setMode] = useState<PriceMode>("keep");
  /** Decisión por línea con problema (sin existencia suficiente / inactiva). */
  const [choices, setChoices] = useState<Record<number, PosLinkLineAction>>({});
  const [provider, setProvider] = useState<PosPaymentLinkProvider>("mercadopago");

  const check = useCallback(async (t: RegenTarget) => {
    setChecking(true);
    setReport(null);
    try {
      const res = await getRef.current(
        `/pos/sales/${t.idPosSale}/payment-link/check`,
      );
      const data = res?.data?.data as PosLinkRevalReport | undefined;
      if (!data) throw new Error("sin respuesta");
      // Por omisión: dejar lo disponible si se puede; si no, quitar la línea.
      const initial: Record<number, PosLinkLineAction> = {};
      for (const l of data.lines) {
        if (l.issue === "no_stock" || l.issue === "unavailable") {
          initial[l.idPosSaleItem] = l.canAdjust ? "adjust" : "remove";
        }
      }
      setChoices(initial);
      setReport(data);
    } catch {
      // El error ya se muestra con el modal global; se cierra este diálogo.
      setTarget(null);
    } finally {
      setChecking(false);
    }
  }, []);

  const start = useCallback(
    (t: RegenTarget) => {
      setTarget(t);
      setMode("keep");
      setProvider(t.provider);
      void check(t);
    },
    [check],
  );

  const recheck = useCallback(() => {
    if (target) void check(target);
  }, [target, check]);

  const close = useCallback(() => {
    if (busy) return;
    setTarget(null);
    setReport(null);
  }, [busy]);

  const setChoice = useCallback((id: number, action: PosLinkLineAction) => {
    setChoices((prev) => ({ ...prev, [id]: action }));
  }, []);

  /** Cuántas líneas quedarían en la venta con las decisiones actuales. */
  const keptLines = report
    ? report.lines.filter(
        (l) =>
          !(l.issue === "no_stock" || l.issue === "unavailable") ||
          choices[l.idPosSaleItem] === "adjust",
      ).length
    : 0;

  const confirm = useCallback(async () => {
    if (!target || !report || !report.viable || keptLines === 0) return;
    setBusy(true);
    try {
      const res = await postRef.current(
        {
          force: true,
          provider,
          ...(report.priceChanged ? { priceMode: mode } : {}),
          ...(report.blocked
            ? {
                adjustments: report.lines
                  .filter((l) => l.issue === "no_stock" || l.issue === "unavailable")
                  .map((l) => ({
                    idPosSaleItem: l.idPosSaleItem,
                    action: choices[l.idPosSaleItem] ?? "remove",
                  })),
              }
            : {}),
        },
        `/pos/sales/${target.idPosSale}/payment-link`,
      );
      setTarget(null);
      setReport(null);
      await doneRef.current(res?.data?.data);
    } catch {
      // Error ya notificado; si cambió algo en el servidor se vuelve a revisar.
      void check(target);
    } finally {
      setBusy(false);
    }
  }, [target, report, mode, provider, choices, keptLines, check]);

  return {
    open: target !== null,
    target,
    report,
    checking,
    busy,
    mode,
    setMode,
    choices,
    setChoice,
    keptLines,
    provider,
    setProvider,
    start,
    recheck,
    close,
    confirm,
  };
}

export type LinkRegeneration = ReturnType<typeof useLinkRegeneration>;
