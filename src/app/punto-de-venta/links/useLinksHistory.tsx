"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import UtilsService from "../../services/utils";
import { useTheContext } from "../../hooks/global.hook";
import { useQueryParams } from "../../hooks/useQueryParams";
import useLinkRegeneration from "./useLinkRegeneration";
import type {
  PosPaymentLinkRow,
  PosPaymentLinkSummary,
} from "../../interfaces/pos/pos.interface";

export const LINKS_PAGE_SIZE = 20;
const POLL_MS = 10000;

const EMPTY_SUMMARY: PosPaymentLinkSummary = {
  pending: 0,
  paid: 0,
  expired: 0,
  cancelled: 0,
  no_link: 0,
  paidAmount: 0,
  unrefunded: 0,
};

/** Historial de links de pago del POS: filtros en la URL y paginado en servidor. */
export default function useLinksHistory(enabled: boolean) {
  const { requestGet, requestPost } = UtilsService();
  const { setDataModal } = useTheContext();
  const { searchParams, setQueryParams } = useQueryParams();

  const page = Math.max(1, parseInt(searchParams.get("page") || "1", 10) || 1);
  const q = searchParams.get("q") || "";
  const provider = searchParams.get("provider") || "";
  const status = searchParams.get("status") || "";
  const from = searchParams.get("from") || "";
  const to = searchParams.get("to") || "";
  const limit = Math.min(
    100,
    Math.max(1, parseInt(searchParams.get("limit") || "", 10) || LINKS_PAGE_SIZE),
  );

  const [rows, setRows] = useState<PosPaymentLinkRow[]>([]);
  const [summary, setSummary] = useState<PosPaymentLinkSummary>(EMPTY_SUMMARY);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(0);
  const [loading, setLoading] = useState(true);
  /** Recarga con datos ya en pantalla: se atenúa la tabla en vez de vaciarla. */
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Falló una actualización pero hay datos previos en pantalla (pueden estar desactualizados). */
  const [staleError, setStaleError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const seqRef = useRef(0);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [lastSyncAt, setLastSyncAt] = useState<Date | null>(null);
  const syncingRef = useRef(false);
  const rowsRef = useRef<PosPaymentLinkRow[]>([]);

  const requestGetRef = useRef(requestGet);
  requestGetRef.current = requestGet;
  const requestPostRef = useRef(requestPost);
  requestPostRef.current = requestPost;

  const load = useCallback(
    async (opts: { silent?: boolean } = {}) => {
      // Solo la respuesta más reciente puede pintar (evita que una lenta pise a una nueva).
      const seq = ++seqRef.current;
      const hasData = rowsRef.current.length > 0;
      if (!opts.silent) {
        if (hasData) setRefreshing(true);
        else setLoading(true);
      }
      try {
        const params = new URLSearchParams({
          page: String(page),
          limit: String(limit),
        });
        if (q) params.set("q", q);
        if (provider) params.set("provider", provider);
        if (status) params.set("status", status);
        if (from) params.set("from", from);
        if (to) params.set("to", to);
        const res = await requestGetRef.current(
          `/pos/payment-links?${params.toString()}`,
          { silent: true },
        );
        if (seq !== seqRef.current) return;
        const payload = res?.data;
        if (!payload?.ok) {
          throw new Error(payload?.message || "No se pudo cargar");
        }
        const pages = payload.pagination?.totalPages || 0;
        // Página fuera de rango (p. ej. se encogió el resultado): vuelve a la última.
        if (pages > 0 && page > pages) {
          setQueryParams({ page: pages <= 1 ? null : pages });
          return;
        }
        setRows(payload.data || []);
        setSummary({ ...EMPTY_SUMMARY, ...(payload.summary || {}) });
        setTotal(payload.pagination?.total || 0);
        setTotalPages(pages);
        setError(null);
        setStaleError(null);
        setLastSyncAt(new Date());
      } catch (e: unknown) {
        if (seq !== seqRef.current) return;
        const message =
          e instanceof Error ? e.message : "No se pudo cargar el historial";
        if (rowsRef.current.length === 0) {
          setRows([]);
          setTotal(0);
          setTotalPages(0);
          setError(message);
        } else {
          setStaleError(message);
        }
      } finally {
        if (seq === seqRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [page, limit, q, provider, status, from, to, setQueryParams],
  );

  useEffect(() => {
    if (enabled) void load();
  }, [enabled, load]);

  rowsRef.current = rows;

  /**
   * Pregunta a Mercado Pago / OpenPay por los links pendientes y recarga la lista.
   * Manual (botón): consulta todos los pendientes recientes y sin límite de frecuencia.
   * Automático: solo los pendientes visibles en esta página.
   */
  const syncNow = useCallback(
    async (manual = false) => {
      if (syncingRef.current) return;
      syncingRef.current = true;
      if (manual) setSyncing(true);
      try {
        const ids = manual
          ? []
          : rowsRef.current
              .filter((r) => r.linkStatus === "pending")
              .map((r) => r.idPosSale);
        let synced: number | null = null;
        if (manual || ids.length > 0) {
          try {
            const res = await requestPostRef.current(
              { ids, force: manual },
              "/pos/payment-links/sync",
              { silent: true },
            );
            synced = Number(res?.data?.synced ?? 0);
          } catch {
            if (manual) {
              setDataModal({
                isOpen: true,
                title: "No se pudo sincronizar",
                content:
                  "No pudimos consultar a Mercado Pago / OpenPay. Revisa tu conexión e inténtalo de nuevo; mientras tanto se muestran los últimos datos guardados.",
                type: "error",
                showActions: true,
                onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
                onConfirm: async () =>
                  setDataModal((p) => ({ ...p, isOpen: false })),
              });
            }
          }
        }
        await load({ silent: !manual });
        if (manual && synced !== null) {
          setNotice(
            synced === 0
              ? "No hay links pendientes por sincronizar."
              : `Se consultaron ${synced} link${synced === 1 ? "" : "s"} pendiente${synced === 1 ? "" : "s"} con el proveedor.`,
          );
          window.setTimeout(() => setNotice(null), 4500);
        }
      } finally {
        syncingRef.current = false;
        if (manual) setSyncing(false);
      }
    },
    [load, setDataModal],
  );

  // En vivo: mientras haya links pendientes y la pestaña esté visible, sincroniza cada 10 s.
  const hasPending = rows.some((r) => r.linkStatus === "pending");
  useEffect(() => {
    if (!enabled || !hasPending) return;
    const tick = () => {
      if (document.visibilityState === "visible") void syncNow(false);
    };
    const t = window.setInterval(tick, POLL_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      window.clearInterval(t);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [enabled, hasPending, syncNow]);

  /** Consulta al proveedor el estado real de un link y actualiza su fila. */
  const refreshRow = useCallback(
    async (idPosSale: number) => {
      setBusyId(idPosSale);
      const startedAt = Date.now();
      try {
        const res = await requestPostRef.current(
          {},
          `/pos/sales/${idPosSale}/payment-link/refresh`,
        );
        const fresh: PosPaymentLinkRow | undefined = res?.data?.data;
        if (fresh) {
          setRows((prev) =>
            prev.map((r) => (r.idPosSale === idPosSale ? fresh : r)),
          );
        }
        await load({ silent: true }); // contadores y filtros por estatus
        // La consulta suele ser tan rápida que el giro no se notaba: se mantiene un mínimo visible.
        const left = 900 - (Date.now() - startedAt);
        if (left > 0) await new Promise((r) => window.setTimeout(r, left));
        if (fresh) {
          const who = fresh.provider === "openpay" ? "OpenPay" : "Mercado Pago";
          const msg: Record<string, string> = {
            paid: `Venta ${fresh.folio}: pago confirmado por ${who}.`,
            pending: `Venta ${fresh.folio}: ${who} indica que sigue pendiente de pago.`,
            expired: `Venta ${fresh.folio}: el link venció sin recibir pago.`,
            cancelled: `Venta ${fresh.folio}: la venta está cancelada.`,
            no_link: `Venta ${fresh.folio}: aún no tiene link de pago.`,
          };
          setNotice(msg[fresh.linkStatus] || `Venta ${fresh.folio} actualizada.`);
          window.setTimeout(() => setNotice(null), 4500);
        }
      } catch {
        // error modal handled by UtilsService
      } finally {
        setBusyId(null);
      }
    },
    [load],
  );

  /** Revisa productos/existencias/precios y deja decidir al admin antes de generar el link nuevo. */
  const regen = useLinkRegeneration(async () => {
    await load({ silent: true });
  });
  const regenerateRow = useCallback(
    (row: PosPaymentLinkRow) =>
      regen.start({
        idPosSale: row.idPosSale,
        folio: row.folio,
        provider: row.provider,
        total: row.total,
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [regen.start],
  );

  const setFilters = useCallback(
    (next: Record<string, string | null>) =>
      setQueryParams({ ...next, page: null }),
    [setQueryParams],
  );

  return {
    rows,
    summary,
    total,
    totalPages,
    loading,
    refreshing,
    error,
    staleError,
    notice,
    busyId: regen.busy ? regen.target?.idPosSale ?? busyId : busyId,
    syncing,
    lastSyncAt,
    live: hasPending,
    syncNow,
    page,
    limit,
    filters: { q, provider, status, from, to },
    setFilters,
    goPage: (p: number) => setQueryParams({ page: p <= 1 ? null : p }),
    setLimit: (n: number) =>
      setQueryParams({ limit: n === LINKS_PAGE_SIZE ? null : n, page: null }),
    reload: () => load(),
    refreshRow,
    regenerateRow,
    regen,
  };
}
