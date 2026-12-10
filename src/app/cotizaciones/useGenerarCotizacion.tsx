"use client";

import { pdf } from "@react-pdf/renderer";
import { AxiosError } from "axios";
import { useCallback, useEffect, useRef, useState } from "react";
import { useQueryParams } from "../hooks/useQueryParams";
import { saveQuerySession } from "../utils/querySession";
import { parsePageParam, readWindowSearchParam } from "../utils/adminPagination";
import { useTheContext } from "../hooks/global.hook";
import UtilsService from "../services/utils";
import { normalizeCronStockPayload } from "../utils/cronStockLiveSync";
import { patchQuoteLiveLines } from "./quoteCronSync";
import CotizacionPdf, {
  QuoteDetailLevel,
  QuotePdfDelivery,
  QuotePdfLine,
} from "./pdf/CotizacionPdf";
import { MANUAL_PRODUCT_IMAGE } from "./pdf/manualProductImage";
import {
  normalizeQuoteService,
  quoteServicePdfDetail,
  type QuoteServiceDetail,
} from "./quoteService";
import {
  emptyPosDeliveryForm,
  MAX_POS_DELIVERIES,
  normalizePosDeliveryForm,
  parsePosShippingCost,
  quoteDeliveryHint,
  registeredPosDeliveries,
  toPosDeliveryAddress,
  validatePosDeliveryForm,
  type PosDeliveryErrors,
  type PosDeliveryForm,
} from "../punto-de-venta/posDelivery";
import QuoteStockWarning, {
  buildQuoteStockIncidents,
  QuoteAvailability,
} from "./QuoteStockWarning";

export type QuoteBranchStock = {
  branchId: number;
  label: string;
  stock: number;
};

export type QuoteCatalogProduct = {
  idProduct: number;
  name: string;
  description: string | null;
  caracteristicas: unknown;
  price: number;
  image_url: unknown;
  upc: string | null;
  sku: string | null;
  active?: boolean;
  stock?: number;
  stocksByBranch?: QuoteBranchStock[];
  kind?: string | null;
  manual?: boolean;
  warrantyMonths?: number | null;
  warrantyMode?: string | null;
  /** Servicio sin catálogo: trae equipo, falla y garantía en `service`. */
  manualKind?: "service";
  service?: QuoteServiceDetail | null;
};

export type QuoteDraftLine = QuoteCatalogProduct & { quantity: number | "" };

export const QUOTE_LADA_OPTIONS = [
  "+52",
  "+1",
  "+34",
  "+54",
  "+57",
  "+56",
  "+51",
  "+58",
] as const;

const DRAFT_KEY = "pcinbox-admin-quote-draft-v1";
const ADDED_ORDER_KEY = "pcinbox-admin-quote-added-order";

export type AdminQuoteDraft = {
  open: boolean;
  customerName: string;
  customerLada: string;
  customerPhone: string;
  includeAssembly: boolean;
  assemblyPrice: string;
  includeTransfer: boolean;
  showComments: boolean;
  comments: string;
  equipmentCount: number;
  homeDelivery: boolean;
  deliveryAddresses: PosDeliveryForm[];
  lines: QuoteDraftLine[];
  importedQuotes: LocalImportedQuote[];
};

type LocalImportedQuote = {
  quoteNumber: string;
  productIds: number[];
};

function normalizeAssemblyPrice(raw: unknown): string {
  const text = String(raw ?? "").replace(/,/g, "").trim();
  if (!text) return "";
  const amount = Number(text);
  if (!Number.isFinite(amount) || amount <= 0 || amount > 999999.99) return "";
  return String(Math.round((amount + Number.EPSILON) * 100) / 100);
}

function assemblyChargeOf(enabled: boolean, raw: string): number {
  if (!enabled) return 0;
  const amount = Number(normalizeAssemblyPrice(raw));
  return Number.isFinite(amount) ? amount : 0;
}

function quoteShippingLines(
  enabled: boolean,
  addresses: PosDeliveryForm[],
): QuotePdfDelivery[] {
  if (!enabled) return [];
  return addresses.map((form) => ({
    label: quoteDeliveryHint(form),
    shippingCost: parsePosShippingCost(form.shippingCost) ?? 0,
    postalCode: form.postalCode.trim(),
    cologne: form.cologne.trim(),
    city: form.city.trim(),
    state: form.state.trim(),
  }));
}

function normalizeEquipmentCount(value: unknown): number {
  const count = Math.round(Number(value));
  if (!Number.isInteger(count) || count < 1) return 1;
  return Math.min(999, count);
}

const emptyDraft = (): AdminQuoteDraft => ({
  open: false,
  customerName: "",
  customerLada: "+52",
  customerPhone: "",
  includeAssembly: false,
  assemblyPrice: "",
  includeTransfer: true,
  showComments: false,
  comments: "",
  equipmentCount: 1,
  homeDelivery: false,
  deliveryAddresses: [],
  lines: [],
  importedQuotes: [],
});

function draftHasContent(draft: AdminQuoteDraft): boolean {
  return (
    draft.open ||
    Boolean(draft.customerName.trim()) ||
    Boolean(draft.customerPhone.trim()) ||
    draft.showComments ||
    Boolean(draft.comments.trim()) ||
    draft.equipmentCount > 1 ||
    draft.includeAssembly ||
    Boolean(draft.assemblyPrice.trim()) ||
    draft.homeDelivery ||
    draft.deliveryAddresses.length > 0 ||
    draft.lines.length > 0
  );
}

function normalizeDraftLine(raw: unknown): QuoteDraftLine | null {
  if (!raw || typeof raw !== "object") return null;
  const line = raw as Record<string, unknown>;
  const idProduct = Number(line.idProduct);
  const name = String(line.name || "").trim();
  const quantity = normalizeQuantity(line.quantity);
  const price = Number(line.price);
  if (!Number.isSafeInteger(idProduct) || idProduct <= 0 || !name) return null;
  if (quantity === null) return null;
  if (!Number.isFinite(price) || price < 0) return null;
  const service =
    line.manualKind === "service" ? normalizeQuoteService(line.service) : null;
  if (line.manualKind === "service" && !service) return null;
  return {
    ...(service ? { manualKind: "service" as const, service } : {}),
    idProduct,
    name: name.slice(0, 180),
    description:
      typeof line.description === "string" ? line.description : null,
    caracteristicas: line.caracteristicas ?? null,
    price,
    image_url: line.image_url ?? null,
    upc: typeof line.upc === "string" ? line.upc : null,
    sku: typeof line.sku === "string" ? line.sku : null,
    active: line.active === true,
    stock: Number.isFinite(Number(line.stock)) ? Number(line.stock) : 0,
    stocksByBranch: Array.isArray(line.stocksByBranch)
      ? line.stocksByBranch
          .map((branch) => {
            if (!branch || typeof branch !== "object") return null;
            const item = branch as Record<string, unknown>;
            const branchId = Number(item.branchId);
            const label = String(item.label || "").trim();
            const stock = Number(item.stock);
            if (!Number.isSafeInteger(branchId) || branchId <= 0 || !label) {
              return null;
            }
            return {
              branchId,
              label: label.slice(0, 80),
              stock: Number.isFinite(stock) ? stock : 0,
            };
          })
          .filter((branch): branch is QuoteBranchStock => Boolean(branch))
      : [],
    quantity,
    manual: line.manual === true,
  };
}

function normalizeImportedQuotes(raw: unknown): LocalImportedQuote[] {
  if (!Array.isArray(raw)) return [];
  const next: LocalImportedQuote[] = [];
  const seen = new Set<string>();
  for (const item of raw) {
    if (!item || typeof item !== "object") continue;
    const record = item as Record<string, unknown>;
    const quoteNumber = String(record.quoteNumber || "")
      .trim()
      .replace(/^#/, "")
      .toUpperCase();
    if (!quoteNumber || seen.has(quoteNumber)) continue;
    const productIds = [
      ...new Set(
        (Array.isArray(record.productIds) ? record.productIds : [])
          .map((id) => Number(id))
          .filter((id) => Number.isSafeInteger(id) && id > 0),
      ),
    ];
    if (productIds.length === 0) continue;
    seen.add(quoteNumber);
    next.push({ quoteNumber, productIds });
  }
  return next.slice(0, 20);
}

export function readAdminQuoteDraft(): AdminQuoteDraft | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = sessionStorage.getItem(DRAFT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AdminQuoteDraft>;
    const lada = QUOTE_LADA_OPTIONS.includes(
      parsed.customerLada as (typeof QUOTE_LADA_OPTIONS)[number],
    )
      ? String(parsed.customerLada)
      : "+52";
    const lines = Array.isArray(parsed.lines)
      ? parsed.lines
          .map(normalizeDraftLine)
          .filter((line): line is QuoteDraftLine => Boolean(line))
          .slice(0, 100)
      : [];
    return {
      open: parsed.open === true,
      customerName: String(parsed.customerName || "").slice(0, 120),
      customerLada: lada,
      customerPhone: String(parsed.customerPhone || "").replace(/\D/g, "").slice(0, 10),
      includeAssembly: parsed.includeAssembly === true,
      assemblyPrice: normalizeAssemblyPrice(parsed.assemblyPrice),
      includeTransfer: parsed.includeTransfer !== false,
      comments: String(parsed.comments || "").slice(0, 500),
      equipmentCount: normalizeEquipmentCount(parsed.equipmentCount),
      homeDelivery: parsed.homeDelivery === true,
      deliveryAddresses: registeredPosDeliveries(parsed.deliveryAddresses),
      showComments:
        parsed.showComments === true ||
        Boolean(String(parsed.comments || "").trim()),
      lines,
      importedQuotes: normalizeImportedQuotes(parsed.importedQuotes),
    };
  } catch {
    return null;
  }
}

export function patchAdminQuoteDraft(partial: Partial<AdminQuoteDraft>) {
  if (typeof window === "undefined") return;
  const next = { ...(readAdminQuoteDraft() ?? emptyDraft()), ...partial };
  if (!draftHasContent(next)) {
    sessionStorage.removeItem(DRAFT_KEY);
    return;
  }
  sessionStorage.setItem(DRAFT_KEY, JSON.stringify(next));
}

export function clearAdminQuoteDraft() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(DRAFT_KEY);
}

function normalizeQuantity(value: unknown): number | "" | null {
  if (value === "" || value === null || value === undefined) return "";
  const quantity = Math.round(Number(value));
  if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) return null;
  return quantity;
}

function quantityOrOne(value: number | ""): number {
  const quantity = Math.round(Number(value));
  if (!Number.isInteger(quantity) || quantity < 1) return 1;
  return Math.min(999, quantity);
}

const CART_PAGE_SIZE = 4;

type CartPayload = {
  data: Array<QuoteDraftLine & { quantity: number | null }>;
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
  totalAmount: number;
  importedQuotes: string[];
};

function cartPageFromLocation(): number {
  return parsePageParam(readWindowSearchParam("cartPage"), 1);
}

function rememberCartPage(page: number) {
  if (typeof window === "undefined") return;
  const current = new URLSearchParams(window.location.search);
  if (page <= 1) current.delete("cartPage");
  else current.set("cartPage", String(page));
  const next = current.toString();
  saveQuerySession(window.location.pathname, next ? `?${next}` : "", {
    allowEmpty: true,
  });
}

function mapCartLine(
  line: QuoteDraftLine & { quantity?: number | null },
): QuoteDraftLine {
  const quantity =
    line.quantity == null || (line.quantity as unknown) === ""
      ? ""
      : Number(line.quantity);
  return {
    ...line,
    quantity:
      quantity === "" || !Number.isFinite(Number(quantity))
        ? ""
        : Number(quantity),
  };
}

function sliceLocalCart(lines: QuoteDraftLine[], page: number) {
  const total = lines.length;
  const totalPages = total === 0 ? 0 : Math.ceil(total / CART_PAGE_SIZE);
  const safePage =
    total === 0 ? 1 : Math.min(Math.max(1, page), totalPages);
  const start = (safePage - 1) * CART_PAGE_SIZE;
  const pageLines = lines.slice(start, start + CART_PAGE_SIZE);
  const totalAmount = lines.reduce(
    (sum, line) =>
      sum + Number(line.price || 0) * (line.quantity === "" ? 0 : line.quantity),
    0,
  );
  return {
    data: pageLines,
    pagination: {
      page: safePage,
      limit: CART_PAGE_SIZE,
      total,
      totalPages,
    },
    totalAmount: Math.round((totalAmount + Number.EPSILON) * 100) / 100,
  };
}

function readStoredAddedOrder(): number[] {
  if (typeof window === "undefined") return [];
  try {
    const parsed = JSON.parse(sessionStorage.getItem(ADDED_ORDER_KEY) || "[]");
    if (!Array.isArray(parsed)) return [];
    return parsed
      .map((id) => Number(id))
      .filter((id) => Number.isSafeInteger(id) && id > 0);
  } catch {
    return [];
  }
}

function persistAddedOrder(ids: number[]) {
  if (typeof window === "undefined") return;
  sessionStorage.setItem(ADDED_ORDER_KEY, JSON.stringify(ids));
}

function clearStoredAddedOrder() {
  if (typeof window === "undefined") return;
  sessionStorage.removeItem(ADDED_ORDER_KEY);
}

/** El primero que se agregó queda arriba; los siguientes, debajo. */
function sortByAddedOrder<T extends { idProduct: number }>(
  lines: T[],
  order: number[],
): T[] {
  if (order.length === 0) return lines;
  const rank = new Map(order.map((id, index) => [id, index]));
  return [...lines].sort((left, right) => {
    const leftRank = rank.get(left.idProduct);
    const rightRank = rank.get(right.idProduct);
    if (leftRank == null && rightRank == null) return 0;
    if (leftRank == null) return 1;
    if (rightRank == null) return -1;
    return leftRank - rightRank;
  });
}

function reconcileAddedOrder(
  order: number[],
  serverIds: number[],
  pinIds: number[] = [],
): number[] {
  const present = new Set(serverIds);
  const known = new Set(order);
  const newPins = pinIds.filter((id) => present.has(id) && !known.has(id));
  const newPinSet = new Set(newPins);
  const kept = order.filter((id) => present.has(id));
  const keptSet = new Set(kept);
  const missing = serverIds.filter((id) => !keptSet.has(id) && !newPinSet.has(id));
  return [...kept, ...missing, ...newPins];
}

function cartIsComplete(payload: CartPayload): boolean {
  const total = Number(payload.pagination?.total);
  // Si total falta/NaN, NO asumir carrito completo (evita que 1 línea borre el resto).
  if (!Number.isFinite(total) || total < 0) return false;
  if (total === 0) return payload.data.length === 0;
  return payload.data.length >= total;
}

function asCartPayload(raw: unknown): CartPayload | null {
  if (!raw || typeof raw !== "object") return null;
  const body = raw as Partial<CartPayload>;
  if (!Array.isArray(body.data) || !body.pagination) return null;
  return {
    data: body.data,
    pagination: body.pagination,
    totalAmount: Number(body.totalAmount) || 0,
    importedQuotes: Array.isArray(body.importedQuotes)
      ? body.importedQuotes
          .map((quote) => String(quote || "").trim())
          .filter(Boolean)
      : [],
  };
}

const money = (value: number) =>
  Math.round((value + Number.EPSILON) * 100) / 100;

function errorText(error: unknown, fallback: string): string {
  const axiosError = error as AxiosError<{ message?: string }>;
  return axiosError.response?.data?.message || fallback;
}

function resetLabel(resetAt?: string): string {
  const resetDate = resetAt ? new Date(resetAt) : null;
  if (resetDate && !Number.isNaN(resetDate.getTime())) {
    return resetDate.toLocaleString("es-MX", {
      dateStyle: "medium",
      timeStyle: "short",
    });
  }
  return "dentro de las próximas 24 horas";
}

function limitMessage(resetAt?: string): string {
  return `Ya generaste 3 cotizaciones para esta misma configuración. Podrás volver a generarla ${resetLabel(resetAt)}. También puedes modificar productos, cantidades o bodega.`;
}

export default function useGenerarCotizacion(onCreated: () => void) {
  const { requestGet, requestPost, requestDelete } = UtilsService();
  const { setQueryParams } = useQueryParams();
  const { setDataModal, socketCron, socketCronReady } = useTheContext();
  const [hydratedDraft, setHydratedDraft] = useState(false);
  const [cartReady, setCartReady] = useState(false);
  const skipPersist = useRef(false);
  const usesServerCart = useRef(true);
  const legacyLines = useRef<QuoteDraftLine[]>([]);
  const allLines = useRef<QuoteDraftLine[]>([]);
  const localImports = useRef<LocalImportedQuote[]>([]);
  const cartPageRef = useRef(cartPageFromLocation());
  const loadSequence = useRef(0);
  const qtyTimers = useRef(new Map<number, number>());
  const qtyEpoch = useRef(new Map<number, number>());
  const pendingQty = useRef(new Map<number, number | "">());
  const linesRef = useRef<QuoteDraftLine[]>([]);
  const cartCountRef = useRef(0);
  const addedOrder = useRef<number[]>([]);
  const orderedLines = useRef<QuoteDraftLine[]>([]);
  const pendingPins = useRef<number[]>([]);
  const [customerName, setCustomerName] = useState("");
  const [customerLada, setCustomerLada] = useState("+52");
  const [customerPhone, setCustomerPhone] = useState("");
  const [phoneError, setPhoneError] = useState("");
  const [includeAssembly, setIncludeAssembly] = useState(false);
  const [assemblyPrice, setAssemblyPrice] = useState("");
  const [includeTransfer, setIncludeTransfer] = useState(true);
  const [showComments, setShowComments] = useState(false);
  const [comments, setComments] = useState("");
  const [equipmentCount, setEquipmentCount] = useState(1);
  const [homeDelivery, setHomeDeliveryState] = useState(false);
  const [deliveryAddresses, setDeliveryAddresses] = useState<PosDeliveryForm[]>([]);
  const [deliveryEditor, setDeliveryEditor] = useState<{
    id: string | null;
    form: PosDeliveryForm;
  } | null>(null);
  const [deliveryErrors, setDeliveryErrors] = useState<PosDeliveryErrors>({});
  const [query, setQuery] = useState("");
  const [results, setResults] = useState<QuoteCatalogProduct[]>([]);
  const [searching, setSearching] = useState(false);
  const [lines, setLines] = useState<QuoteDraftLine[]>([]);
  const [cartPage, setCartPage] = useState(cartPageFromLocation);
  const [cartTotalCount, setCartTotalCount] = useState(0);
  const [cartTotalPages, setCartTotalPages] = useState(0);
  const [cartAmount, setCartAmount] = useState(0);
  const [generating, setGenerating] = useState<QuoteDetailLevel | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [importedQuotes, setImportedQuotes] = useState<string[]>([]);
  const [importNumber, setImportNumber] = useState("");
  const [importing, setImporting] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const searchSequence = useRef(0);
  const runLock = useRef(false);
  linesRef.current = lines;
  cartCountRef.current = cartTotalCount;

  const overlayPending = useCallback((pageLines: QuoteDraftLine[]) => {
    if (pendingQty.current.size === 0) return pageLines;
    return pageLines.map((line) => {
      const pending = pendingQty.current.get(line.idProduct);
      return pending === undefined ? line : { ...line, quantity: pending };
    });
  }, []);

  const paintOrdered = useCallback(
    (
      lines: QuoteDraftLine[],
      page: number,
      meta: {
        totalAmount: number;
        importedQuotes: string[];
        total: number;
      },
    ) => {
      const ordered = sortByAddedOrder(lines, addedOrder.current);
      orderedLines.current = ordered;
      const local = sliceLocalCart(ordered, page);
      const visible = overlayPending(local.data);
      setLines(visible);
      cartPageRef.current = local.pagination.page;
      setCartPage(local.pagination.page);
      setCartTotalCount(meta.total);
      setCartTotalPages(local.pagination.totalPages);
      if (pendingQty.current.size === 0) setCartAmount(meta.totalAmount);
      setImportedQuotes(meta.importedQuotes);
      setQueryParams({
        cartPage: local.pagination.page <= 1 ? null : local.pagination.page,
      });
      rememberCartPage(local.pagination.page);
    },
    [overlayPending, setQueryParams],
  );

  /** Aplica un carrito completo del server. No usar páginas parciales para borrar/agregar. */
  const applyCart = useCallback(
    (payload: CartPayload) => {
      const incoming = payload.data.map((line) => mapCartLine(line));
      const serverIds = incoming.map((line) => line.idProduct);
      const serverIdSet = new Set(serverIds);

      if (!cartIsComplete(payload)) {
        // Página parcial: solo refresca datos de líneas conocidas / nuevas.
        // NUNCA elimina por “no vino en esta página” (el orden local ≠ server).
        const byId = new Map(incoming.map((line) => [line.idProduct, line]));
        let nextLines =
          orderedLines.current.length > 0
            ? orderedLines.current.map((line) => {
                const next = byId.get(line.idProduct);
                if (!next) return line;
                const pending = pendingQty.current.get(line.idProduct);
                return {
                  ...line,
                  ...next,
                  quantity: pending === undefined ? next.quantity : pending,
                };
              })
            : incoming.slice();
        for (const line of incoming) {
          if (nextLines.some((item) => item.idProduct === line.idProduct)) continue;
          const pending = pendingQty.current.get(line.idProduct);
          nextLines.push({
            ...line,
            quantity: pending === undefined ? line.quantity : pending,
          });
          if (!addedOrder.current.includes(line.idProduct)) {
            addedOrder.current.push(line.idProduct);
          }
        }
        persistAddedOrder(addedOrder.current);
        const total = Number(payload.pagination?.total);
        paintOrdered(nextLines, payload.pagination.page, {
          totalAmount: payload.totalAmount,
          importedQuotes: payload.importedQuotes,
          total:
            Number.isFinite(total) && total >= nextLines.length
              ? total
              : Math.max(nextLines.length, Number.isFinite(total) ? total : 0),
        });
        return;
      }

      // Completo: replace duro desde el server (única fuente de verdad estructural).
      const pins = pendingPins.current.filter((id) => serverIdSet.has(id));
      pendingPins.current = [];
      const nextOrder = reconcileAddedOrder(
        addedOrder.current,
        serverIds,
        pins,
      );
      addedOrder.current = nextOrder;
      persistAddedOrder(nextOrder);
      for (const id of [...pendingQty.current.keys()]) {
        if (!serverIdSet.has(id)) pendingQty.current.delete(id);
      }
      const lastPin = [...pins].reverse().find((id) => serverIdSet.has(id));
      const orderedPreview = sortByAddedOrder(incoming, nextOrder);
      const placed =
        lastPin == null
          ? -1
          : orderedPreview.findIndex((line) => line.idProduct === lastPin);
      const page =
        placed >= 0
          ? Math.floor(placed / CART_PAGE_SIZE) + 1
          : cartPageRef.current;
      paintOrdered(incoming, page, {
        totalAmount: payload.totalAmount,
        importedQuotes: payload.importedQuotes,
        total: payload.pagination.total,
      });
    },
    [paintOrdered],
  );

  const readCart = useCallback(
    async (page: number, viewAll = false) => {
      const params = new URLSearchParams({ page: String(page) });
      if (viewAll) params.set("view", "all");
      const response = await requestGet(
        `/cotizaciones/admin/cart?${params.toString()}`,
        { silent: true },
      );
      const payload = asCartPayload(response.data);
      if (!payload) throw new Error("cart");
      return payload;
    },
    [requestGet],
  );

  /** Siempre lee el carrito completo y lo aplica (evita enredos al borrar/agregar). */
  const syncFullCart = useCallback(async () => {
    const payload = await readCart(1, true);
    usesServerCart.current = true;
    orderedLines.current = [];
    // Tras mutar, el orden solo puede incluir IDs que existan en el server.
    addedOrder.current = reconcileAddedOrder(
      addedOrder.current,
      payload.data.map((line) => Number(line.idProduct)),
      pendingPins.current,
    );
    persistAddedOrder(addedOrder.current);
    applyCart(payload);
    return payload;
  }, [applyCart, readCart]);

  const loadPreviewLines = useCallback(async (): Promise<QuotePdfLine[]> => {
    const toPdf = (line: QuoteDraftLine): QuotePdfLine => {
      const pending = pendingQty.current.get(line.idProduct);
      const visible = linesRef.current.find(
        (item) => item.idProduct === line.idProduct,
      );
      const quantity =
        pending !== undefined
          ? pending
          : visible
            ? visible.quantity
            : line.quantity;
      const imageRaw = Array.isArray(line.image_url)
        ? line.image_url[0]
        : line.image_url;
      const imageUrl = typeof imageRaw === "string" ? imageRaw.trim() : "";
      const manual =
        line.manual === true || imageUrl.includes("producto-sin-foto");
      const missing =
        !imageUrl ||
        imageUrl.includes("producto-sin-foto") ||
        imageUrl.includes("imagen-no-encontrada");
      return {
        idProduct: line.idProduct,
        name: line.name,
        description: line.description,
        caracteristicas: line.caracteristicas,
        price: Number(line.price) || 0,
        quantity: quantityOrOne(quantity),
        imageUrl:
          manual && missing
            ? MANUAL_PRODUCT_IMAGE
            : imageUrl || line.image_url,
        upc: line.upc,
        manual,
      };
    };

    if (!usesServerCart.current) {
      return sortByAddedOrder(allLines.current, addedOrder.current).map(toPdf);
    }
    const payload = await readCart(1, true);
    const lines = payload.data.map((line) => mapCartLine(line));
    if (cartIsComplete(payload)) {
      const nextOrder = reconcileAddedOrder(
        addedOrder.current,
        lines.map((line) => line.idProduct),
      );
      addedOrder.current = nextOrder;
      persistAddedOrder(nextOrder);
    }
    return sortByAddedOrder(lines, addedOrder.current).map(toPdf);
  }, [readCart]);

  const showLocalCart = useCallback(
    (source: QuoteDraftLine[], page: number) => {
      usesServerCart.current = false;
      allLines.current = source;
      addedOrder.current = source.map((line) => line.idProduct);
      orderedLines.current = source;
      persistAddedOrder(addedOrder.current);
      const ids = new Set(source.map((line) => line.idProduct));
      localImports.current = localImports.current
        .map((quote) => ({
          ...quote,
          productIds: quote.productIds.filter((id) => ids.has(id)),
        }))
        .filter((quote) => quote.productIds.length > 0);
      setImportedQuotes(localImports.current.map((quote) => quote.quoteNumber));
      patchAdminQuoteDraft({
        lines: source,
        importedQuotes: localImports.current,
      });
      const local = sliceLocalCart(source, page);
      setLines(local.data);
      cartPageRef.current = local.pagination.page;
      setCartPage(local.pagination.page);
      setCartTotalCount(local.pagination.total);
      setCartTotalPages(local.pagination.totalPages);
      setCartAmount(local.totalAmount);
      setQueryParams({
        cartPage: local.pagination.page <= 1 ? null : local.pagination.page,
      });
      rememberCartPage(local.pagination.page);
    },
    [setQueryParams],
  );

  useEffect(() => {
    const cronSocket = socketCron?.current;
    if (!cronSocket || !socketCronReady) return;

    const onCronUpdate = (payload: unknown) => {
      const updates = normalizeCronStockPayload(payload);
      if (updates.length === 0) return;

      setResults((current) => patchQuoteLiveLines(current, updates) ?? current);

      if (!usesServerCart.current) {
        const next = patchQuoteLiveLines(allLines.current, updates);
        if (next) showLocalCart(next, cartPageRef.current);
        return;
      }
      if (cartCountRef.current === 0) return;

      const visible = patchQuoteLiveLines(linesRef.current, updates);
      if (visible) setLines(visible);

      void requestPost(
        { updates, page: cartPageRef.current },
        "/cotizaciones/admin/cart/live",
        { silent: true },
      )
        .then(async (response) => {
          const body = response.data as { changed?: boolean };
          if (body?.changed === false) return;
          await syncFullCart();
        })
        .catch(() => undefined);
    };

    cronSocket.on("updatedStockCron", onCronUpdate);
    return () => {
      cronSocket.off("updatedStockCron", onCronUpdate);
    };
  }, [requestPost, showLocalCart, socketCron, socketCronReady, syncFullCart]);

  useEffect(() => {
    addedOrder.current = readStoredAddedOrder();
    const draft = readAdminQuoteDraft();
    // El carrito vive en el server: no restaurar lines del draft (causaba fantasmas al recargar).
    legacyLines.current = [];
    localImports.current = [];
    if (draft) {
      setCustomerName(draft.customerName);
      setCustomerLada(draft.customerLada);
      setCustomerPhone(draft.customerPhone);
      setIncludeAssembly(draft.includeAssembly);
      setAssemblyPrice(normalizeAssemblyPrice(draft.assemblyPrice));
      setIncludeTransfer(draft.includeTransfer);
      setShowComments(draft.showComments === true);
      setComments(draft.comments);
      setEquipmentCount(normalizeEquipmentCount(draft.equipmentCount));
      setHomeDeliveryState(draft.homeDelivery === true);
      setDeliveryAddresses(draft.deliveryAddresses);
      // Limpiar lines/imports viejos del draft para que no vuelvan.
      if (
        (Array.isArray(draft.lines) && draft.lines.length > 0) ||
        (Array.isArray(draft.importedQuotes) && draft.importedQuotes.length > 0)
      ) {
        patchAdminQuoteDraft({ lines: [], importedQuotes: [] });
      }
    }
    setHydratedDraft(true);
  }, []);

  useEffect(() => {
    if (!hydratedDraft || skipPersist.current) return;
    patchAdminQuoteDraft({
      customerName,
      customerLada,
      customerPhone,
      includeAssembly,
      assemblyPrice,
      includeTransfer,
      showComments,
      comments,
      equipmentCount,
      homeDelivery,
      deliveryAddresses,
      ...(usesServerCart.current ? {} : { lines: allLines.current }),
    });
  }, [
    customerLada,
    customerName,
    customerPhone,
    hydratedDraft,
    includeAssembly,
    assemblyPrice,
    includeTransfer,
    showComments,
    comments,
    equipmentCount,
    homeDelivery,
    deliveryAddresses,
    cartReady,
  ]);

  useEffect(() => {
    if (!hydratedDraft) return;
    let cancelled = false;
    const sequence = ++loadSequence.current;

    const load = async () => {
      try {
        const payload = await readCart(1, true);
        if (cancelled || sequence !== loadSequence.current) return;
        usesServerCart.current = true;
        legacyLines.current = [];
        localImports.current = [];
        // Orden local solo con lo que diga el server (nada de sessionStorage viejo).
        addedOrder.current = reconcileAddedOrder(
          [],
          payload.data.map((line) => Number(line.idProduct)),
          [],
        );
        persistAddedOrder(addedOrder.current);
        orderedLines.current = [];
        patchAdminQuoteDraft({ lines: [], importedQuotes: [] });
        applyCart(payload);
      } catch {
        if (cancelled || sequence !== loadSequence.current) return;
        // No caer a carrito local/draft: deja vacío y avisa (evita enredos al recargar).
        usesServerCart.current = true;
        legacyLines.current = [];
        localImports.current = [];
        addedOrder.current = [];
        orderedLines.current = [];
        clearStoredAddedOrder();
        setLines([]);
        setImportedQuotes([]);
        setCartTotalCount(0);
        setCartTotalPages(0);
        setCartAmount(0);
        setError(
          "No se pudo cargar el carrito del servidor. Revisa la conexión e intenta de nuevo.",
        );
      } finally {
        if (!cancelled && sequence === loadSequence.current) setCartReady(true);
      }
    };

    void load();
    return () => {
      cancelled = true;
    };
  }, [applyCart, hydratedDraft, readCart]);

  useEffect(() => {
    const term = query.trim();
    if (term.length < 2) {
      setResults([]);
      setSearching(false);
      return;
    }

    setSearching(true);
    const sequence = ++searchSequence.current;
    const timer = window.setTimeout(async () => {
      try {
        const response = await requestGet(
          `/cotizaciones/admin/products/search?q=${encodeURIComponent(term)}`,
          { silent: true },
        );
        if (sequence !== searchSequence.current) return;
        const payload = response.data as { data?: QuoteCatalogProduct[] };
        setResults(Array.isArray(payload.data) ? payload.data : []);
      } catch (requestError) {
        if (sequence !== searchSequence.current) return;
        setResults([]);
        setError(
          errorText(requestError, "No se pudieron buscar productos."),
        );
      } finally {
        if (sequence === searchSequence.current) setSearching(false);
      }
    }, 350);

    return () => window.clearTimeout(timer);
  }, [query, requestGet]);

  const addProduct = useCallback(
    async (product: QuoteCatalogProduct) => {
      setError("");
      setQuery("");
      setResults([]);
      if (!usesServerCart.current) {
        const current = allLines.current;
        const existing = current.find((line) => line.idProduct === product.idProduct);
        const next = existing
          ? current.map((line) =>
              line.idProduct === product.idProduct
                ? {
                    ...line,
                    quantity:
                      line.quantity === ""
                        ? 1
                        : Math.min(999, line.quantity + 1),
                  }
                : line,
            )
          : current.length >= 100
            ? current
            : [...current, { ...product, quantity: 1 }];
        const placed = next.findIndex((line) => line.idProduct === product.idProduct);
        const page = Math.floor(Math.max(placed, 0) / CART_PAGE_SIZE) + 1;
        showLocalCart(next, page);
        return;
      }
      try {
        const alreadyThere =
          addedOrder.current.includes(product.idProduct) ||
          orderedLines.current.some((line) => line.idProduct === product.idProduct);
        if (!alreadyThere && !pendingPins.current.includes(product.idProduct)) {
          pendingPins.current = [...pendingPins.current, product.idProduct];
        }
        const response = await requestPost(
          product,
          "/cotizaciones/admin/cart/lines",
          { silent: true },
        );
        if (!asCartPayload(response.data)) throw new Error("cart");
        await syncFullCart();
      } catch (requestError) {
        pendingPins.current = pendingPins.current.filter(
          (id) => id !== product.idProduct,
        );
        setError(errorText(requestError, "No se pudo agregar el producto."));
      }
    },
    [requestPost, showLocalCart, syncFullCart],
  );

  const addManualProduct = useCallback(
    async (input: {
      name: string;
      price: number;
      quantity: number;
      upc?: string;
      notes?: string;
      image?: string | null;
    }) => {
      const name = input.name.trim().slice(0, 180);
      const price = Math.round((Number(input.price) + Number.EPSILON) * 100) / 100;
      const quantity = Math.round(Number(input.quantity));
      const upc = String(input.upc || "")
        .trim()
        .replace(/\s+/g, "")
        .slice(0, 32);
      const notes = String(input.notes || "").trim().slice(0, 500);
      const image = String(input.image || "").trim();
      if (name.length < 2) {
        setError("Escribe el nombre del producto (mínimo 2 caracteres).");
        return false;
      }
      if (!Number.isFinite(price) || price < 0 || price > 999999.99) {
        setError("El precio debe estar entre 0 y 999,999.99.");
        return false;
      }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
        setError("La cantidad debe estar entre 1 y 999.");
        return false;
      }
      if (
        image &&
        (!image.startsWith("data:image/jpeg;base64,") || image.length > 700_000)
      ) {
        setError("La imagen no es válida o pesa demasiado.");
        return false;
      }

      const used = new Set<number>([
        ...allLines.current.map((line) => line.idProduct),
        ...orderedLines.current.map((line) => line.idProduct),
      ]);
      let idProduct = Date.now();
      while (used.has(idProduct)) idProduct += 1;
      const product: QuoteCatalogProduct = {
        idProduct,
        name,
        description: null,
        caracteristicas: notes
          ? [{ prop: "Características", value: notes }]
          : null,
        price,
        image_url: image || "/producto-sin-foto.jpg",
        upc: upc || null,
        sku: null,
        active: true,
        stock: 0,
        stocksByBranch: [],
        manual: true,
      };

      setError("");
      if (!usesServerCart.current) {
        const current = allLines.current;
        if (current.length >= 100) {
          setError("El carrito admite como máximo 100 productos.");
          return false;
        }
        const next = [...current, { ...product, quantity }];
        showLocalCart(next, Math.floor((next.length - 1) / CART_PAGE_SIZE) + 1);
        return true;
      }

      try {
        if (!pendingPins.current.includes(idProduct)) {
          pendingPins.current = [...pendingPins.current, idProduct];
        }
        const response = await requestPost(
          { ...product, quantity },
          "/cotizaciones/admin/cart/lines",
          { silent: true },
        );
        if (!asCartPayload(response.data)) throw new Error("cart");
        await syncFullCart();
        return true;
      } catch (requestError) {
        pendingPins.current = pendingPins.current.filter((id) => id !== idProduct);
        setError(errorText(requestError, "No se pudo agregar el producto."));
        return false;
      }
    },
    [requestPost, showLocalCart, syncFullCart],
  );

  const lastManualId = useRef<number | null>(null);

  const addManualService = useCallback(
    async (input: {
      name: string;
      price: number;
      quantity: number;
      service: QuoteServiceDetail;
      image?: string | null;
    }) => {
      const image = String(input.image || "").trim();
      if (
        image &&
        (!image.startsWith("data:image/jpeg;base64,") || image.length > 700_000)
      ) {
        setError("La imagen no es válida o pesa demasiado.");
        return false;
      }
      const name = input.name.trim().slice(0, 180);
      const price = Math.round((Number(input.price) + Number.EPSILON) * 100) / 100;
      const quantity = Math.round(Number(input.quantity));
      const service = normalizeQuoteService(input.service);
      if (name.length < 2) {
        setError("Escribe el nombre del servicio (mínimo 2 caracteres).");
        return false;
      }
      if (!Number.isFinite(price) || price <= 0 || price > 999999.99) {
        // El POS no cobra líneas en $0: se evita llegar a un import que falle.
        setError("El precio del servicio debe ser mayor a 0 y máximo 999,999.99.");
        return false;
      }
      if (!Number.isInteger(quantity) || quantity < 1 || quantity > 999) {
        setError("La cantidad debe estar entre 1 y 999.");
        return false;
      }
      if (!service) {
        setError(
          "Completa el equipo (descripción y estado físico), la falla o servicio solicitado y la garantía.",
        );
        return false;
      }

      const used = new Set<number>([
        ...allLines.current.map((line) => line.idProduct),
        ...orderedLines.current.map((line) => line.idProduct),
      ]);
      let idProduct = Date.now();
      while (used.has(idProduct)) idProduct += 1;
      lastManualId.current = idProduct;
      const detail = quoteServicePdfDetail(service);
      const product: QuoteCatalogProduct = {
        idProduct,
        name,
        description: detail.description,
        caracteristicas: detail.caracteristicas,
        price,
        image_url: image || "/producto-sin-foto.jpg",
        upc: null,
        sku: null,
        active: true,
        stock: 0,
        stocksByBranch: [],
        manual: true,
        manualKind: "service",
        service,
      };

      setError("");
      if (!usesServerCart.current) {
        const current = allLines.current;
        if (current.length >= 100) {
          setError("El carrito admite como máximo 100 productos.");
          return false;
        }
        const next = [...current, { ...product, quantity }];
        showLocalCart(next, Math.floor((next.length - 1) / CART_PAGE_SIZE) + 1);
        return true;
      }

      try {
        if (!pendingPins.current.includes(idProduct)) {
          pendingPins.current = [...pendingPins.current, idProduct];
        }
        const response = await requestPost(
          { ...product, quantity },
          "/cotizaciones/admin/cart/lines",
          { silent: true },
        );
        if (!asCartPayload(response.data)) throw new Error("cart");
        await syncFullCart();
        return true;
      } catch (requestError) {
        pendingPins.current = pendingPins.current.filter((id) => id !== idProduct);
        setError(errorText(requestError, "No se pudo agregar el servicio."));
        return false;
      }
    },
    [requestPost, showLocalCart, syncFullCart],
  );

  const setQuantity = useCallback(
    (idProduct: number, quantity: number | "") => {
      const next = quantity === "" ? "" : normalizeQuantity(quantity);
      if (next === null) return;
      const previous = linesRef.current.find((line) => line.idProduct === idProduct);
      if (previous && usesServerCart.current) {
        const oldQty = previous.quantity === "" ? 0 : previous.quantity;
        const newQty = next === "" ? 0 : next;
        setCartAmount((amount) =>
          money(amount + Number(previous.price || 0) * (newQty - oldQty)),
        );
      }
      setLines((current) =>
        current.map((line) =>
          line.idProduct === idProduct ? { ...line, quantity: next } : line,
        ),
      );
      orderedLines.current = orderedLines.current.map((line) =>
        line.idProduct === idProduct ? { ...line, quantity: next } : line,
      );
      if (!usesServerCart.current) {
        const nextLines = allLines.current.map((line) =>
          line.idProduct === idProduct ? { ...line, quantity: next } : line,
        );
        showLocalCart(nextLines, cartPageRef.current);
        return;
      }
      pendingQty.current.set(idProduct, next);
      const existing = qtyTimers.current.get(idProduct);
      if (existing) window.clearTimeout(existing);
      const timer = window.setTimeout(() => {
        qtyTimers.current.delete(idProduct);
        const value = pendingQty.current.get(idProduct);
        const ticket = (qtyEpoch.current.get(idProduct) ?? 0) + 1;
        qtyEpoch.current.set(idProduct, ticket);
        void requestPost(
          {
            idProduct,
            quantity: value === "" ? null : value,
            page: cartPageRef.current,
          },
          "/cotizaciones/admin/cart/lines/quantity",
          { silent: true },
        )
          .then(async (response) => {
            if (qtyEpoch.current.get(idProduct) !== ticket) return;
            if (pendingQty.current.get(idProduct) === value) {
              pendingQty.current.delete(idProduct);
            }
            if (!asCartPayload(response.data)) return;
            await syncFullCart();
          })
          .catch((requestError) => {
            if (qtyEpoch.current.get(idProduct) !== ticket) return;
            setError(errorText(requestError, "No se pudo actualizar la cantidad."));
          });
      }, 400);
      qtyTimers.current.set(idProduct, timer);
    },
    [requestPost, showLocalCart, syncFullCart],
  );

  const lineOrderSource = useCallback(() => {
    if (!usesServerCart.current) return allLines.current;
    if (orderedLines.current.length > 0) return orderedLines.current;
    return linesRef.current;
  }, []);

  const commitLineOrder = useCallback(
    (next: number[], page: number) => {
      addedOrder.current = next;
      persistAddedOrder(next);
      const sorted = sortByAddedOrder(lineOrderSource(), next);
      if (!usesServerCart.current) {
        showLocalCart(sorted, page);
        return;
      }
      if (
        orderedLines.current.length > 0 &&
        orderedLines.current.length === cartCountRef.current
      ) {
        orderedLines.current = sorted;
        const local = sliceLocalCart(sorted, page);
        setLines(overlayPending(local.data));
        cartPageRef.current = local.pagination.page;
        setCartPage(local.pagination.page);
        setCartTotalPages(local.pagination.totalPages);
        setQueryParams({
          cartPage: local.pagination.page <= 1 ? null : local.pagination.page,
        });
        rememberCartPage(local.pagination.page);
        return;
      }
      setLines(overlayPending(sorted));
    },
    [lineOrderSource, overlayPending, setQueryParams, showLocalCart],
  );

  const orderWithLines = useCallback(
    (fromId: number) => {
      const next = addedOrder.current.slice();
      for (const line of lineOrderSource()) {
        if (!next.includes(line.idProduct)) next.push(line.idProduct);
      }
      if (!next.includes(fromId)) return null;
      return next;
    },
    [lineOrderSource],
  );

  const reorderLine = useCallback(
    (fromId: number, toId: number) => {
      if (fromId === toId) return;
      const next = orderWithLines(fromId);
      if (!next) return;
      const from = next.indexOf(fromId);
      const to = next.indexOf(toId);
      if (from < 0 || to < 0) return;
      const [moved] = next.splice(from, 1);
      if (moved == null) return;
      next.splice(to, 0, moved);
      const page = Math.floor(to / CART_PAGE_SIZE) + 1;
      commitLineOrder(next, page);
    },
    [commitLineOrder, orderWithLines],
  );

  const moveLineToNeighborPage = useCallback(
    (fromId: number, direction: "previous" | "next") => {
      const next = orderWithLines(fromId);
      if (!next) return;
      const pageCount = Math.max(1, Math.ceil(next.length / CART_PAGE_SIZE));
      const page = cartPageRef.current;
      if (direction === "previous" && page <= 1) return;
      if (direction === "next" && page >= pageCount) return;
      const from = next.indexOf(fromId);
      if (from < 0) return;
      const pageStart = (page - 1) * CART_PAGE_SIZE;
      const indexAfterRemoval =
        direction === "previous" ? pageStart - 1 : pageStart + CART_PAGE_SIZE;
      const [moved] = next.splice(from, 1);
      if (moved == null) return;
      const index = Math.max(0, Math.min(indexAfterRemoval, next.length));
      next.splice(index, 0, moved);
      commitLineOrder(next, direction === "previous" ? page - 1 : page + 1);
    },
    [commitLineOrder, orderWithLines],
  );

  const removeLine = useCallback(
    (idProduct: number) => {
      if (!usesServerCart.current) {
        showLocalCart(
          allLines.current.filter((line) => line.idProduct !== idProduct),
          cartPageRef.current,
        );
        return;
      }
      // UI optimista solo de esa línea; el sync completo confirma el resto.
      const prevOrder = addedOrder.current.slice();
      const prevLines = orderedLines.current.slice();
      const prevPins = pendingPins.current.slice();
      addedOrder.current = addedOrder.current.filter((id) => id !== idProduct);
      orderedLines.current = orderedLines.current.filter(
        (line) => line.idProduct !== idProduct,
      );
      pendingPins.current = pendingPins.current.filter((id) => id !== idProduct);
      pendingQty.current.delete(idProduct);
      persistAddedOrder(addedOrder.current);
      paintOrdered(orderedLines.current, cartPageRef.current, {
        totalAmount: orderedLines.current.reduce(
          (sum, line) =>
            sum +
            Number(line.price || 0) *
              (line.quantity === "" ? 0 : Number(line.quantity) || 0),
          0,
        ),
        importedQuotes: importedQuotes.slice(),
        total: orderedLines.current.length,
      });
      void requestDelete(
        `/cotizaciones/admin/cart/lines/${idProduct}`,
        { silent: true },
      )
        .then(async () => {
          await syncFullCart();
        })
        .catch((requestError) => {
          addedOrder.current = prevOrder;
          orderedLines.current = prevLines;
          pendingPins.current = prevPins;
          persistAddedOrder(prevOrder);
          setError(errorText(requestError, "No se pudo quitar el producto."));
          void syncFullCart().catch(() => undefined);
        });
    },
    [
      importedQuotes,
      paintOrdered,
      requestDelete,
      showLocalCart,
      syncFullCart,
    ],
  );

  /**
   * Edita un servicio sin catálogo ya en el carrito: agrega la versión nueva,
   * le da el lugar de la anterior y quita la anterior.
   */
  const updateManualService = useCallback(
    async (
      oldId: number,
      input: Parameters<typeof addManualService>[0],
    ): Promise<boolean> => {
      const source = lineOrderSource();
      const base = addedOrder.current.slice();
      for (const line of source) {
        if (!base.includes(line.idProduct)) base.push(line.idProduct);
      }
      const oldIndex = base.indexOf(oldId);
      lastManualId.current = null;
      const ok = await addManualService(input);
      if (!ok) return false;
      const newId = lastManualId.current;
      if (newId != null && oldIndex >= 0) {
        const next = base.filter((id) => id !== newId);
        next[oldIndex] = newId;
        commitLineOrder(
          next.filter((id, i) => next.indexOf(id) === i),
          Math.floor(oldIndex / CART_PAGE_SIZE) + 1,
        );
      }
      removeLine(oldId);
      return true;
    },
    [addManualService, commitLineOrder, lineOrderSource, removeLine],
  );

  const goToCartPage = useCallback(
    (page: number) => {
      const safePage = Math.max(1, Math.trunc(page) || 1);
      cartPageRef.current = safePage;
      setCartPage(safePage);
      setQueryParams({ cartPage: safePage <= 1 ? null : safePage });
      rememberCartPage(safePage);
      if (!usesServerCart.current) {
        showLocalCart(allLines.current, safePage);
        return;
      }
      if (
        orderedLines.current.length > 0 &&
        orderedLines.current.length === cartCountRef.current
      ) {
        const local = sliceLocalCart(orderedLines.current, safePage);
        setLines(overlayPending(local.data));
        cartPageRef.current = local.pagination.page;
        setCartPage(local.pagination.page);
        setCartTotalPages(local.pagination.totalPages);
        if (local.pagination.page !== safePage) {
          setQueryParams({
            cartPage: local.pagination.page <= 1 ? null : local.pagination.page,
          });
          rememberCartPage(local.pagination.page);
        }
        return;
      }
      const sequence = ++loadSequence.current;
      void readCart(safePage)
        .then((payload) => {
          if (sequence !== loadSequence.current) return;
          applyCart(payload);
        })
        .catch((requestError) => {
          if (sequence !== loadSequence.current) return;
          setError(errorText(requestError, "No se pudo cambiar de página."));
        });
    },
    [applyCart, overlayPending, readCart, setQueryParams, showLocalCart],
  );

  const importQuote = useCallback(async () => {
    const quoteNumber = importNumber.trim().replace(/^#/, "");
    if (!quoteNumber) {
      setNotice("");
      setError("Escribe el número de cotización.");
      return;
    }
    setImporting(true);
    setError("");
    setNotice("");
    try {
      const response = await requestGet(
        `/cotizaciones/admin/import/${encodeURIComponent(quoteNumber)}`,
        { silent: true },
      );
      const imported = (
        response.data as {
          data?: {
            quoteNumber?: string;
            customerName?: string;
            customerPhone?: string;
            includeAssembly?: boolean;
            assemblyPrice?: number | null;
            equipmentCount?: number;
            deliveries?: Array<{
              street?: string;
              noExt?: string;
              noInt?: string | null;
              postalCode?: string;
              cologne?: string;
              city?: string;
              state?: string;
              country?: string;
              shippingCost?: number;
            }>;
            comments?: string;
            missing?: number;
            lines?: QuoteDraftLine[];
          };
        }
      ).data;
      const source = Array.isArray(imported?.lines) ? imported.lines : [];
      if (!imported || source.length === 0) {
        throw new Error("empty");
      }
      const ready = source.map((line) => {
        const imageRaw = Array.isArray(line.image_url)
          ? line.image_url[0]
          : line.image_url;
        const imageUrl = typeof imageRaw === "string" ? imageRaw.trim() : "";
        const manual =
          line.manual === true ||
          imageUrl.includes("producto-sin-foto") ||
          imageUrl.startsWith("data:image/");
        const placeholder =
          !imageUrl ||
          imageUrl.includes("imagen-no-encontrada") ||
          imageUrl.includes("producto-sin-foto");
        const service =
          line.manualKind === "service"
            ? normalizeQuoteService(line.service)
            : null;
        const serviceDetail = service ? quoteServicePdfDetail(service) : null;
        return {
          ...line,
          ...(service
            ? {
                manualKind: "service" as const,
                service,
                description: serviceDetail?.description ?? null,
                caracteristicas: serviceDetail?.caracteristicas ?? null,
              }
            : {}),
          quantity: quantityOrOne(line.quantity),
          manual,
          // Marcador liviano; el UI/PDF resuelven la foto de PC embebida.
          image_url: manual
            ? placeholder || imageUrl.startsWith("data:image/")
              ? "/producto-sin-foto.jpg"
              : imageUrl
            : imageUrl || line.image_url || null,
        };
      });
      const folio = String(imported.quoteNumber || quoteNumber)
        .trim()
        .replace(/^#/, "")
        .toUpperCase();
      if (!usesServerCart.current) {
        const merged = [...allLines.current];
        let page = cartPageRef.current;
        for (const line of ready) {
          const index = merged.findIndex((item) => item.idProduct === line.idProduct);
          const add = quantityOrOne(line.quantity);
          if (index >= 0) {
            const existing = merged[index];
            if (!existing) continue;
            const base = existing.quantity === "" ? 0 : existing.quantity;
            merged[index] = {
              ...existing,
              quantity: Math.min(999, base + add),
            };
            continue;
          }
          if (merged.length >= 100) {
            throw new Error("full");
          }
          merged.push(line);
          page = Math.floor((merged.length - 1) / CART_PAGE_SIZE) + 1;
        }
        localImports.current = [
          ...localImports.current.filter((quote) => quote.quoteNumber !== folio),
          { quoteNumber: folio, productIds: ready.map((line) => line.idProduct) },
        ];
        showLocalCart(merged, page);
      } else {
        const merged = await requestPost(
          { lines: ready, quoteNumber: folio },
          "/cotizaciones/admin/cart/merge",
          { silent: true },
        );
        const cartWasEmpty = cartCountRef.current === 0;
        const base =
          addedOrder.current.length > 0
            ? addedOrder.current.slice()
            : orderedLines.current.length > 0 &&
                orderedLines.current.length === cartCountRef.current
              ? orderedLines.current.map((line) => line.idProduct)
              : [];
        if (base.length > 0 || cartWasEmpty) {
          const seen = new Set(base);
          const nextOrder = [...base];
          for (const line of ready) {
            if (seen.has(line.idProduct)) continue;
            seen.add(line.idProduct);
            nextOrder.push(line.idProduct);
          }
          addedOrder.current = nextOrder;
          persistAddedOrder(nextOrder);
          pendingPins.current = [];
        } else {
          const known = new Set([
            ...addedOrder.current,
            ...orderedLines.current.map((line) => line.idProduct),
          ]);
          pendingPins.current = ready
            .map((line) => line.idProduct)
            .filter((id) => !known.has(id));
        }
        if (!asCartPayload(merged.data)) throw new Error("cart");
        await syncFullCart();
      }
      const phone = String(imported.customerPhone || "").trim();
      const match = phone.match(/^(\+\d{1,3})\s+(\d+)$/);
      const ladaCandidate = match?.[1] || "+52";
      const lada = QUOTE_LADA_OPTIONS.includes(
        ladaCandidate as (typeof QUOTE_LADA_OPTIONS)[number],
      )
        ? ladaCandidate
        : "+52";
      const digits = (match?.[2] || phone.replace(/\D/g, "")).slice(0, 10);
      setCustomerName(String(imported.customerName || "").slice(0, 120));
      setCustomerLada(lada);
      setCustomerPhone(digits);
      setPhoneError("");
      setIncludeAssembly(imported.includeAssembly === true);
      const importedAssembly = Number(imported.assemblyPrice);
      if (Number.isFinite(importedAssembly) && importedAssembly > 0) {
        setIncludeAssembly(true);
        setAssemblyPrice(
          String(Math.round((importedAssembly + Number.EPSILON) * 100) / 100),
        );
      }
      setEquipmentCount(normalizeEquipmentCount(imported.equipmentCount));
      const importedComments = String(imported.comments || "")
        .trim()
        .slice(0, 500);
      if (importedComments) {
        setShowComments(true);
        setComments(importedComments);
      }
      const importedDeliveries = Array.isArray(imported.deliveries)
        ? imported.deliveries
        : [];
      let deliveryCount = 0;
      if (importedDeliveries.length > 0) {
        const forms = importedDeliveries
          .slice(0, MAX_POS_DELIVERIES)
          .map((row) => {
            const form = normalizePosDeliveryForm({
              ...row,
              noInt: row.noInt || "",
              shippingCost:
                row.shippingCost === undefined || row.shippingCost === null
                  ? "0"
                  : String(row.shippingCost),
            });
            if (parsePosShippingCost(form.shippingCost) == null) {
              form.shippingCost = "0";
            }
            return form;
          })
          .filter((form) => Object.keys(validatePosDeliveryForm(form)).length === 0);
        deliveryCount = forms.length;
        if (forms.length > 0) {
          setHomeDeliveryState(true);
          setDeliveryAddresses(forms);
          setDeliveryEditor(null);
          setDeliveryErrors({});
        }
      }
      try {
        await requestPost(
          {},
          `/cotizaciones/admin/import/${encodeURIComponent(folio)}`,
          { silent: true },
        );
      } catch (markError) {
        setError(
          errorText(
            markError,
            "Los productos se cargaron, pero no se pudo marcar la cotización como importada.",
          ),
        );
        return;
      }
      const missing = Number(imported.missing) || 0;
      const extras = [
        missing > 0 ? `${missing} de catálogo ya no están` : "",
        deliveryCount > 0
          ? `${deliveryCount} domicilio(s) con costo de envío`
          : "",
        Number(imported.equipmentCount) > 1
          ? `${normalizeEquipmentCount(imported.equipmentCount)} equipos`
          : "",
        Number.isFinite(importedAssembly) && importedAssembly > 0
          ? "ensamble con precio"
          : "",
        importedComments ? "comentarios adicionales" : "",
        ready.some((line) => line.manual === true)
          ? "productos sin catálogo"
          : "",
      ].filter(Boolean);
      setNotice(
        extras.length > 0
          ? `Cotización ${folio} importada. ${extras.join(". ")}.`
          : `Cotización ${folio} importada. Sus productos se sumaron a los que ya tenías.`,
      );
    } catch (requestError) {
        pendingPins.current = [];
        setError(
          errorText(
            requestError,
            requestError instanceof Error && requestError.message === "full"
              ? "El carrito admite como máximo 100 productos."
              : "No se pudo importar la cotización.",
          ),
        );
    } finally {
      setImporting(false);
    }
  }, [importNumber, requestGet, requestPost, showLocalCart, syncFullCart]);

  const clearImportedQuoteFormExtras = useCallback(() => {
    setCustomerName("");
    setCustomerLada("+52");
    setCustomerPhone("");
    setPhoneError("");
    setIncludeAssembly(false);
    setAssemblyPrice("");
    setShowComments(false);
    setComments("");
    setEquipmentCount(1);
    setHomeDeliveryState(false);
    setDeliveryAddresses([]);
    setDeliveryEditor(null);
    setDeliveryErrors({});
  }, []);

  const performUnlink = useCallback(
    async (quoteNumber: string) => {
      const folioKey = String(quoteNumber || "")
        .trim()
        .replace(/^#/, "")
        .toUpperCase();
      const localStaged = localImports.current.find(
        (quote) => quote.quoteNumber === folioKey,
      );
      const response = await requestPost(
        { page: cartPageRef.current },
        `/cotizaciones/admin/import/${encodeURIComponent(quoteNumber)}/unlink`,
        { silent: true },
      );
      const body = response.data as {
        removed?: number;
        productIds?: number[];
        quoteNumber?: string;
        importedQuotes?: string[];
      };
      const responseFolio = String(body.quoteNumber || quoteNumber)
        .trim()
        .replace(/^#/, "")
        .toUpperCase();
      // Preferir IDs staged en cliente (manuales) + los del server.
      const productIds = new Set<number>([
        ...(localStaged?.productIds ?? []),
        ...((Array.isArray(body.productIds) ? body.productIds : [])
          .map((id) => Number(id))
          .filter((id) => Number.isSafeInteger(id) && id > 0)),
      ]);
      let removed = Number(body.removed) || 0;
      if (!usesServerCart.current) {
        const before = allLines.current.length;
        const next = allLines.current.filter(
          (line) => !productIds.has(line.idProduct),
        );
        removed = Math.max(removed, before - next.length);
        localImports.current = localImports.current.filter(
          (quote) => quote.quoteNumber !== responseFolio,
        );
        showLocalCart(next, cartPageRef.current);
      } else {
        if (productIds.size > 0) {
          addedOrder.current = addedOrder.current.filter(
            (id) => !productIds.has(id),
          );
          pendingPins.current = pendingPins.current.filter(
            (id) => !productIds.has(id),
          );
          for (const id of productIds) pendingQty.current.delete(id);
          persistAddedOrder(addedOrder.current);
        }
        await syncFullCart();
        if (Array.isArray(body.importedQuotes)) {
          setImportedQuotes(
            body.importedQuotes
              .map((quote) => String(quote || "").trim())
              .filter(Boolean),
          );
        }
      }
      const remainingImports = usesServerCart.current
        ? Array.isArray(body.importedQuotes)
          ? body.importedQuotes.filter(Boolean).length
          : null
        : localImports.current.length;
      // Solo limpia cliente/envíos/ensamble si ya no queda ninguna importada.
      if (remainingImports === 0) {
        clearImportedQuoteFormExtras();
      }
      return {
        removed,
        folio: body.quoteNumber || quoteNumber,
      };
    },
    [
      clearImportedQuoteFormExtras,
      requestPost,
      showLocalCart,
      syncFullCart,
    ],
  );

  const startUnlink = useCallback(() => {
    setUnlinking(true);
    setError("");
    setNotice("");
    for (const [idProduct, timer] of qtyTimers.current) {
      window.clearTimeout(timer);
      qtyTimers.current.delete(idProduct);
      qtyEpoch.current.set(idProduct, (qtyEpoch.current.get(idProduct) ?? 0) + 1);
    }
    pendingQty.current.clear();
  }, []);

  const confirmUnlinkQuote = useCallback(
    (rawNumber: string) => {
      const quoteNumber = String(rawNumber || "")
        .trim()
        .replace(/^#/, "");
      if (!quoteNumber || importing || unlinking) return;
      const closeModal = () =>
        setDataModal((previous) => ({ ...previous, isOpen: false }));
      setDataModal({
        isOpen: true,
        type: "warning",
        title: "Desvincular cotización",
        content: `Se quitarán del carrito los productos de la cotización ${quoteNumber}. Los que agregaste aparte se quedan.`,
        showActions: true,
        confirmLabel: "Sí, desvincular",
        cancelLabel: "Cancelar",
        onClose: closeModal,
        onConfirm: () => {
          closeModal();
          startUnlink();
          void performUnlink(quoteNumber)
            .then(({ removed, folio }) => {
              setNotice(
                removed > 0
                  ? removed === 1
                    ? `Se quitó 1 producto de la cotización ${folio}.`
                    : `Se quitaron ${removed} productos de la cotización ${folio}.`
                  : `La cotización ${folio} quedó desvinculada. No había productos suyos en el carrito.`,
              );
            })
            .catch((requestError) => {
              setError(
                errorText(requestError, "No se pudo desvincular la cotización."),
              );
            })
            .finally(() => setUnlinking(false));
        },
      });
    },
    [importing, performUnlink, setDataModal, startUnlink, unlinking],
  );

  const confirmUnlinkAll = useCallback(() => {
    const numbers = importedQuotes
      .map((quote) => quote.trim().replace(/^#/, ""))
      .filter(Boolean);
    if (numbers.length === 0 || importing || unlinking) return;
    const closeModal = () =>
      setDataModal((previous) => ({ ...previous, isOpen: false }));
    setDataModal({
      isOpen: true,
      type: "warning",
      title: "Desvincular todas",
      content:
        "Se quitarán del carrito los productos de todas las cotizaciones importadas. Los que agregaste aparte se quedan.",
      showActions: true,
      confirmLabel: "Sí, desvincular todas",
      cancelLabel: "Cancelar",
      onClose: closeModal,
      onConfirm: () => {
        closeModal();
        startUnlink();
        void (async () => {
          let removed = 0;
          for (const quoteNumber of numbers) {
            const result = await performUnlink(quoteNumber);
            removed += result.removed;
          }
          setNotice(
            removed === 0
              ? `Se desvincularon ${numbers.length} cotizaciones. No había productos suyos en el carrito.`
              : removed === 1
                ? `Se desvincularon ${numbers.length} cotizaciones y se quitó 1 producto del carrito.`
                : `Se desvincularon ${numbers.length} cotizaciones y se quitaron ${removed} productos del carrito.`,
          );
        })()
          .catch((requestError) => {
            setError(
              errorText(
                requestError,
                "No se pudieron desvincular todas las cotizaciones.",
              ),
            );
          })
          .finally(() => setUnlinking(false));
      },
    });
  }, [
    importedQuotes,
    importing,
    performUnlink,
    setDataModal,
    startUnlink,
    unlinking,
  ]);

  const confirmClearCart = useCallback(() => {
    if (cartTotalCount === 0) return;
    const closeModal = () =>
      setDataModal((previous) => ({ ...previous, isOpen: false }));
    setDataModal({
      isOpen: true,
      type: "warning",
      title: "Advertencia: vaciar carrito",
      content:
        "¿Seguro que quieres quitar todos los productos de esta cotización? El nombre y el teléfono se conservan. Esta acción no se puede deshacer.",
      showActions: true,
      confirmLabel: "Sí, vaciar carrito",
      cancelLabel: "Cancelar",
      onClose: closeModal,
      onConfirm: () => {
        closeModal();
        addedOrder.current = [];
        orderedLines.current = [];
        pendingPins.current = [];
        clearStoredAddedOrder();
        if (!usesServerCart.current) {
          showLocalCart([], 1);
          return;
        }
        void requestDelete("/cotizaciones/admin/cart", { silent: true })
          .then(async () => {
            await syncFullCart();
          })
          .catch((requestError) => {
            setError(errorText(requestError, "No se pudo vaciar el carrito."));
          });
      },
    });
  }, [cartTotalCount, requestDelete, setDataModal, showLocalCart, syncFullCart]);

  const submitQuote = useCallback(
    async (
      detailLevel: QuoteDetailLevel,
      readyLines: Array<QuoteDraftLine & { quantity: number }>,
      name: string,
      phone: string,
    ) => {
      if (runLock.current) return;
      runLock.current = true;
      setGenerating(detailLevel);
      setError("");

      try {
        const quoteNumber = String(Date.now());
        const pdfLines: QuotePdfLine[] = readyLines.map((line) => {
          const imageRaw = Array.isArray(line.image_url)
            ? line.image_url[0]
            : line.image_url;
          const imageUrl = typeof imageRaw === "string" ? imageRaw.trim() : "";
          const manual =
            line.manual === true || imageUrl.includes("producto-sin-foto");
          const missing =
            !imageUrl ||
            imageUrl.includes("producto-sin-foto") ||
            imageUrl.includes("imagen-no-encontrada");
          return {
            idProduct: line.idProduct,
            name: line.name,
            description: line.description,
            caracteristicas: line.caracteristicas,
            price: money(Number(line.price) || 0),
            quantity: line.quantity,
            imageUrl:
              manual && missing ? MANUAL_PRODUCT_IMAGE : imageUrl || line.image_url,
            upc: line.upc,
            manual,
          };
        });
        // Datos del servicio sin catálogo: van al servidor, no al PDF del cliente.
        const serviceById = new Map(
          readyLines
            .filter((line) => line.manualKind === "service" && line.service)
            .map((line) => [String(line.idProduct), line.service] as const),
        );
        const itemCount = pdfLines.reduce(
          (sum, line) => sum + line.quantity,
          0,
        );
        const unitTotal = money(
          pdfLines.reduce(
            (sum, line) => sum + line.price * line.quantity,
            0,
          ) + assemblyChargeOf(includeAssembly, assemblyPrice),
        );
        const shippingLines = quoteShippingLines(homeDelivery, deliveryAddresses);
        const shippingTotal = money(
          shippingLines.reduce((sum, row) => sum + row.shippingCost, 0),
        );
        const totalAmount = money(
          unitTotal * normalizeEquipmentCount(equipmentCount) + shippingTotal,
        );

        const blob = await pdf(
          <CotizacionPdf
            noCotizacion={`#${quoteNumber}`}
            products={pdfLines}
            userName={name}
            userPhone={phone}
            includeAssemblyService={includeAssembly}
            assemblyPrice={assemblyChargeOf(includeAssembly, assemblyPrice)}
            includeTransferInfo={includeTransfer}
            comments={showComments ? comments : ""}
            equipmentCount={normalizeEquipmentCount(equipmentCount)}
            deliveries={shippingLines}
            detailLevel={detailLevel}
          />,
        ).toBlob();

        const formData = new FormData();
        formData.append(
          "file",
          blob,
          `cotización-${quoteNumber}.pdf`,
        );
        formData.append("quoteNumber", quoteNumber);
        formData.append("totalAmount", String(totalAmount));
        formData.append("itemCount", String(itemCount));
        formData.append("includeAssemblyService", String(includeAssembly));
        formData.append(
          "checkoutContext",
          JSON.stringify({
            mode: "cart",
            equipmentCount: normalizeEquipmentCount(equipmentCount),
            lines: pdfLines.map((line) => ({
              productId: String(line.idProduct),
              quantity: line.quantity,
              storeId: null,
              unitPrice: money(line.price),
              ...(line.manual
                ? {
                    manual: true,
                    name: String(line.name || "").trim().slice(0, 180),
                    upc: String(line.upc || "").trim().slice(0, 32) || null,
                    ...(serviceById.has(String(line.idProduct))
                      ? {
                          manualKind: "service",
                          service: serviceById.get(String(line.idProduct)),
                        }
                      : {}),
                  }
                : {}),
            })),
            assemblyPrice: assemblyChargeOf(includeAssembly, assemblyPrice) || null,
            ...(homeDelivery
              ? { deliveries: deliveryAddresses.map(toPosDeliveryAddress) }
              : {}),
            ...(showComments && comments.trim()
              ? { comments: comments.trim().slice(0, 500) }
              : {}),
          }),
        );
        if (name) formData.append("capturedName", name);
        if (phone) formData.append("capturedPhone", phone);

        const response = await requestPost(formData, "/cotizaciones/admin", {
          silent: true,
        });
        const remaining = (
          response.data as { quota?: { remaining?: number } }
        )?.quota?.remaining;

        const url = URL.createObjectURL(blob);
        const anchor = document.createElement("a");
        anchor.href = url;
        anchor.download = `cotización-${quoteNumber}.pdf`;
        document.body.appendChild(anchor);
        anchor.click();
        anchor.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 1000);

        const quotaMessage =
          typeof remaining === "number"
            ? `Descarga completada. Puedes generar ${remaining} cotización${
                remaining === 1 ? "" : "es"
              } más con esta misma configuración durante las próximas 24 horas.`
            : "Descarga completada";
        const closeModal = () =>
          setDataModal((previous) => ({ ...previous, isOpen: false }));
        setDataModal({
          isOpen: true,
          type: "success",
          title: "Cotización",
          content: quotaMessage,
          showActions: true,
          confirmLabel: "Aceptar",
          cancelLabel: "",
          onClose: closeModal,
          onConfirm: closeModal,
        });
        skipPersist.current = true;
        if (usesServerCart.current) {
          try {
            await requestDelete("/cotizaciones/admin/cart", { silent: true });
          } catch {
            // La cotización ya quedó guardada.
          }
        } else {
          allLines.current = [];
          localImports.current = [];
        }
        addedOrder.current = [];
        orderedLines.current = [];
        pendingPins.current = [];
        clearStoredAddedOrder();
        setLines([]);
        setImportedQuotes([]);
        setCartTotalCount(0);
        setCartTotalPages(0);
        setCartAmount(0);
        setQueryParams({ cartPage: null });
        rememberCartPage(1);
        clearAdminQuoteDraft();
        setHomeDeliveryState(false);
        setDeliveryAddresses([]);
        setDeliveryEditor(null);
        setDeliveryErrors({});
        onCreated();
      } catch (requestError) {
        const axiosError = requestError as AxiosError<{
          quota?: { resetAt?: string };
        }>;
        if (axiosError.response?.status === 429) {
          setError(limitMessage(axiosError.response.data?.quota?.resetAt));
          return;
        }
        setError(
          errorText(
            requestError,
            "No se pudo generar la cotización. Intenta de nuevo.",
          ),
        );
      } finally {
        runLock.current = false;
        setGenerating(null);
      }
    },
    [includeAssembly, assemblyPrice, includeTransfer, showComments, comments, equipmentCount, homeDelivery, deliveryAddresses, onCreated, requestDelete, requestPost, setDataModal, setQueryParams],
  );

  const generate = useCallback(
    async (detailLevel: QuoteDetailLevel) => {
      if (runLock.current || generating || cartTotalCount === 0) return;

      const phoneDigits = customerPhone.replace(/\D/g, "");
      const lada = QUOTE_LADA_OPTIONS.includes(
        customerLada as (typeof QUOTE_LADA_OPTIONS)[number],
      )
        ? customerLada
        : "+52";
      if (phoneDigits && phoneDigits.length !== 10) {
        const message =
          "El teléfono debe tener exactamente 10 dígitos. Corrige el número o déjalo vacío.";
        const closeModal = () =>
          setDataModal((previous) => ({ ...previous, isOpen: false }));
        setPhoneError(message);
        setError("");
        setDataModal({
          isOpen: true,
          type: "warning",
          title: "Teléfono incompleto",
          content: message,
          showActions: true,
          confirmLabel: "Entendido",
          cancelLabel: "Cerrar",
          onClose: closeModal,
          onConfirm: closeModal,
        });
        return;
      }
      setPhoneError("");

      if (homeDelivery) {
        const closeModal = () =>
          setDataModal((previous) => ({ ...previous, isOpen: false }));
        if (deliveryEditor) {
          setDataModal({
            isOpen: true,
            type: "warning",
            title: "Domicilio sin guardar",
            content: "Guarda o cancela el domicilio antes de generar la cotización.",
            showActions: true,
            confirmLabel: "Entendido",
            cancelLabel: "Cerrar",
            onClose: closeModal,
            onConfirm: closeModal,
          });
          return;
        }
        if (
          deliveryAddresses.length === 0 ||
          deliveryAddresses.some(
            (form) => Object.keys(validatePosDeliveryForm(form)).length > 0,
          )
        ) {
          setDataModal({
            isOpen: true,
            type: "warning",
            title: "Falta el domicilio",
            content:
              "Agrega al menos un domicilio completo o apaga el envío a domicilio.",
            showActions: true,
            confirmLabel: "Entendido",
            cancelLabel: "Cerrar",
            onClose: closeModal,
            onConfirm: closeModal,
          });
          return;
        }
      }

      const name = customerName.trim().slice(0, 120);
      const phone = phoneDigits ? `${lada} ${phoneDigits}` : "";
      qtyTimers.current.forEach((timer) => window.clearTimeout(timer));
      qtyTimers.current.clear();
      const pending = [...pendingQty.current.entries()];
      pendingQty.current.clear();
      runLock.current = true;
      setGenerating(detailLevel);
      setError("");

      let readyLines: Array<QuoteDraftLine & { quantity: number }> = [];
      let proceed = false;
      try {
        if (usesServerCart.current) {
          for (const [idProduct, quantity] of pending) {
            await requestPost(
              {
                idProduct,
                quantity: quantity === "" ? null : quantity,
                page: cartPageRef.current,
              },
              "/cotizaciones/admin/cart/lines/quantity",
              { silent: true },
            );
          }
          const payload = await readCart(1, true);
          const source = payload.data.map((line) => mapCartLine(line));
          if (cartIsComplete(payload)) {
            const nextOrder = reconcileAddedOrder(
              addedOrder.current,
              source.map((line) => line.idProduct),
            );
            addedOrder.current = nextOrder;
            persistAddedOrder(nextOrder);
          }
          const orderedSource = sortByAddedOrder(source, addedOrder.current);
          readyLines = orderedSource.map((line) => ({
            ...line,
            quantity: quantityOrOne(line.quantity),
          }));
          if (source.some((line) => line.quantity === "")) {
            const replaced = asCartPayload(
              (
                await requestPost(
                  { lines: readyLines, page: cartPageRef.current },
                  "/cotizaciones/admin/cart/replace",
                  { silent: true },
                )
              ).data,
            );
            if (replaced) {
              const full = cartIsComplete(replaced)
                ? replaced
                : await readCart(1, true);
              applyCart(full);
            }
          }
        } else {
          readyLines = allLines.current.map((line) => ({
            ...line,
            quantity: quantityOrOne(line.quantity),
          }));
          showLocalCart(readyLines, cartPageRef.current);
        }
        if (readyLines.length === 0) {
          setGenerating(null);
          return;
        }
        const catalogLines = readyLines.filter((line) => {
          if (line.manual === true) return false;
          const raw = Array.isArray(line.image_url)
            ? line.image_url[0]
            : line.image_url;
          const url = typeof raw === "string" ? raw : "";
          return !url.includes("producto-sin-foto");
        });
        const incidents =
          catalogLines.length === 0
            ? []
            : await (async () => {
                const response = await requestGet(
                  `/cotizaciones/admin/products/availability?ids=${catalogLines
                    .map((line) => line.idProduct)
                    .join(",")}`,
                  { silent: true },
                );
                const payload = response.data as { data?: QuoteAvailability[] };
                if (!Array.isArray(payload.data)) {
                  throw new Error("availability");
                }
                return buildQuoteStockIncidents(catalogLines, payload.data);
              })();
        if (incidents.length > 0) {
          const closeModal = () =>
            setDataModal((previous) => ({ ...previous, isOpen: false }));
          setGenerating(null);
          setDataModal({
            isOpen: true,
            type: "warning",
            title: "Advertencia: incidencias en el carrito",
            content: <QuoteStockWarning incidents={incidents} />,
            showActions: true,
            confirmLabel: "Generar de todos modos",
            cancelLabel: "Volver",
            maxWidth: "min(92vw, 560px)",
            onClose: closeModal,
            onConfirm: () => {
              closeModal();
              void submitQuote(detailLevel, readyLines, name, phone);
            },
          });
          return;
        }
        proceed = true;
      } catch (requestError) {
        setGenerating(null);
        setError(
          errorText(
            requestError,
            "No se pudo verificar el stock de los productos. Intenta de nuevo.",
          ),
        );
      } finally {
        runLock.current = false;
      }

      if (proceed) {
        await submitQuote(detailLevel, readyLines, name, phone);
      }
    },
    [
      cartTotalCount,
      customerLada,
      customerName,
      customerPhone,
      generating,
      readCart,
      requestGet,
      requestPost,
      setDataModal,
      showLocalCart,
      submitQuote,
      applyCart,
      homeDelivery,
      deliveryAddresses,
      deliveryEditor,
    ],
  );

  return {
    customerName,
    setCustomerName,
    customerLada,
    setCustomerLada,
    customerPhone,
    setCustomerPhone: (value: string) => {
      setCustomerPhone(value);
      const digits = value.replace(/\D/g, "");
      if (!digits || digits.length === 10) setPhoneError("");
    },
    phoneError,
    includeAssembly,
    setIncludeAssembly,
    assemblyPrice,
    assemblyAmount: assemblyChargeOf(includeAssembly, assemblyPrice),
    setAssemblyPrice: (value: string) => {
      let raw = String(value || "").replace(/,/g, "").replace(/[^\d.]/g, "");
      const firstDot = raw.indexOf(".");
      if (firstDot !== -1) {
        raw =
          raw.slice(0, firstDot + 1) +
          raw.slice(firstDot + 1).replace(/\./g, "");
      }
      const amount = Number(raw);
      if (raw !== "" && raw !== "." && (!Number.isFinite(amount) || amount > 999999.99)) {
        return;
      }
      setAssemblyPrice(raw === "." ? "" : raw);
    },
    includeTransfer,
    setIncludeTransfer,
    showComments: showComments === true,
    setShowComments,
    comments,
    setComments: (value: string) => setComments(value.slice(0, 500)),
    equipmentCount,
    setEquipmentCount: (value: number) =>
      setEquipmentCount(normalizeEquipmentCount(value)),
    homeDelivery,
    setHomeDelivery: (enabled: boolean) => {
      setHomeDeliveryState(enabled);
      setDeliveryErrors({});
      if (!enabled) {
        setDeliveryEditor(null);
        return;
      }
      if (deliveryAddresses.length === 0) {
        setDeliveryEditor((current) => current ?? { id: null, form: emptyPosDeliveryForm() });
      }
    },
    deliveryAddresses,
    deliveryEditor,
    deliveryErrors,
    startAddDelivery: () => {
      if (deliveryAddresses.length >= MAX_POS_DELIVERIES || deliveryEditor) return;
      setDeliveryEditor({ id: null, form: emptyPosDeliveryForm() });
      setDeliveryErrors({});
    },
    startEditDelivery: (id: string) => {
      const current = deliveryAddresses.find((item) => item.id === id);
      if (!current) return;
      setDeliveryEditor({ id, form: { ...current } });
      setDeliveryErrors({});
    },
    changeDeliveryEditor: (next: PosDeliveryForm) => {
      setDeliveryEditor((current) => (current ? { ...current, form: next } : current));
    },
    cancelDeliveryEditor: () => {
      setDeliveryEditor(null);
      setDeliveryErrors({});
    },
    registerDelivery: () => {
      if (!deliveryEditor) return;
      const errors = validatePosDeliveryForm(deliveryEditor.form);
      if (Object.keys(errors).length > 0) {
        setDeliveryErrors(errors);
        document
          .getElementById("pos-delivery-form")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        return;
      }
      const saved = normalizePosDeliveryForm(deliveryEditor.form);
      setDeliveryAddresses((prev) => {
        if (deliveryEditor.id) {
          return prev.map((item) =>
            item.id === deliveryEditor.id ? { ...saved, id: item.id } : item,
          );
        }
        if (prev.length >= MAX_POS_DELIVERIES) return prev;
        return [...prev, saved];
      });
      setDeliveryEditor(null);
      setDeliveryErrors({});
    },
    removeDeliveryAddress: (id: string) => {
      setDeliveryAddresses((prev) => prev.filter((item) => item.id !== id));
      setDeliveryEditor((current) => (current?.id === id ? null : current));
      setDeliveryErrors({});
    },
    shippingAmount: quoteShippingLines(homeDelivery, deliveryAddresses).reduce(
      (sum, row) => sum + row.shippingCost,
      0,
    ),
    shippingLines: quoteShippingLines(homeDelivery, deliveryAddresses),
    query,
    setQuery,
    results,
    searching,
    lines,
    cartPage,
    cartTotalCount,
    cartTotalPages,
    cartReady,
    goToCartPage,
    generating,
    error,
    notice,
    importedQuotes,
    dismissError: () => setError(""),
    dismissNotice: () => setNotice(""),
    importNumber,
    setImportNumber,
    importing,
    importQuote,
    unlinking,
    confirmUnlinkQuote,
    confirmUnlinkAll,
    total: money(cartAmount),
    addProduct,
    addManualProduct,
    addManualService,
    updateManualService,
    loadPreviewLines,
    setQuantity,
    reorderLine,
    moveLineToNeighborPage,
    removeLine,
    confirmClearCart,
    generate,
  };
}
