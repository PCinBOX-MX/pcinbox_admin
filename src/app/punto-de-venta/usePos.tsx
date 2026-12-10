"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, TextField } from "@mui/material";
import UtilsService from "../services/utils";
import { useTheContext } from "../hooks/global.hook";
import usePermissions from "../hooks/usePermissions";
import {
  PosBranch,
  PosCartLine,
  PosCashPaymentSummary,
  PosCashSession,
  PosCostSummary,
  PosUnitCost,
  PosPaymentLine,
  PosPaymentMethod,
  PosProductHit,
  PosProductSerial,
  PosPaymentLinkProvider,
  PosSale,
  PosServiceIntake,
  POS_PHONE_LADAS,
  POS_PHYSICAL_CONDITION_PRESETS,
  SELLER_MAX_DISCOUNT_PCT,
  canCancelPosSale,
  isPosProductOutOfStock,
  settlePosPayments,
} from "../interfaces/pos/pos.interface";
import { formatMoney, formatPosFolio, replaceTicketHtmlDate } from "./posFormat";
import {
  emptyPosDeliveryForm,
  MAX_POS_DELIVERIES,
  normalizePosDeliveryForm,
  registeredPosDeliveries,
  parsePosShippingCost,
  readPosDeliveryAddresses,
  toPosDeliveryAddress,
  validatePosDeliveryForm,
  type PosDeliveryErrors,
  type PosDeliveryForm,
} from "./posDelivery";
import {
  QuoteImportPriceBody,
  defaultQuotePriceChoices,
  type QuoteImportPriceState,
  type QuotePriceChoice,
} from "./QuoteImportPriceBody";
import {
  defaultUnavailableState,
  resolveQuoteUnavailable,
  type QuoteUnavailableItem,
  type QuoteUnavailableResolved,
} from "./quoteUnavailable";
import { CartRevalidationBody } from "./CartRevalidationBody";
import {
  applyCartChanges,
  cartRevalidationIds,
  defaultUnavailableActions,
  findCartChanges,
  hasCartChanges,
  type CartChanges,
  type CartUnavailableActions,
  type PosProductState,
} from "./cartRevalidation";
import {
  loadQzSettings,
  saveQzSettings,
  DEFAULT_QZ_SETTINGS,
  type QzPosSettings,
} from "./qz/qzSettings";
import {
  listQzPrinters,
  openCashDrawerQz,
  printPosTicketQz,
  qzErrorMessage,
  QzPdfPrinterError,
  isQzPdfOrVirtualPrinter,
} from "./qz/qzPos";
import { formatPosBranchUiLabel } from "../interfaces/pos/posBranchDisplay";
import { getAdminMemoryToken } from "../utils/authMemory";
import { useQueryParams } from "../hooks/useQueryParams";
import WarrantySheetPdf, {
  buildWarrantyPdfRows,
} from "./warranty/WarrantySheetPdf";
import { ticketHtmlToPdfBlob } from "./ticketHtmlToPdf";
import { cartWarrantyToPayload, posWarrantySelectable } from "./posWarranty";

const BRANCH_STORAGE_KEY = "pcinbox-pos-branchId";
const CASH_HINT_KEY = "pcinbox-pos-cash-hint";
const DRAFT_KEY_V1 = "pcinbox-pos-draft-v1";
const DRAFT_KEY = "pcinbox-pos-draft-v2";
/** Persist filters to URL/session quickly (reload / menú). */
const FILTER_URL_DEBOUNCE_MS = 150;
/** Debounce API fetch for text filters. */
const FILTER_FETCH_DEBOUNCE_MS = 400;
/** Búsqueda en carrito (cliente): debounce para no filtrar en cada tecla. */
const CART_SEARCH_DEBOUNCE_MS = 350;
/** Líneas visibles por página en el carrito. */
const CART_PAGE_SIZE = 3;

export type PosLinkProvider = "mercadopago" | "openpay";

type PosTab = "cobrar" | "historial" | "caja" | "garantias";

/** TechSmart (2) y DicoTech (3): tienen costo de proveedor + margen. */
const POS_COST_PROVIDER_IDS = new Set([2, 3]);
/** Comisión de pagos en línea sobre lo cobrado de esos proveedores. */
const POS_ONLINE_PAYMENT_FEE_RATE = 0.03;

function marginAfterOnlineFee(charged: number, investment: number): number {
  const commission = roundMoney(charged * POS_ONLINE_PAYMENT_FEE_RATE);
  return roundMoney(charged - commission - investment);
}

type QuoteCustomer = {
  name?: string | null;
  email?: string | null;
  phone?: string | null;
};

type QuoteInactiveProduct = {
  idProduct: number;
  name: string;
  sku?: string | null;
  upc?: string | null;
  price?: number | null;
  quantity?: number | null;
  quoteUnitPrice?: number | null;
  providerId?: number | null;
  isPC?: boolean | null;
  warrantyMonths?: number | null;
  warrantyMode?: string | null;
  image_url?: unknown;
};

function quoteNumberOrNull(raw: unknown): number | null {
  if (raw == null || raw === "") return null;
  const n = Number(raw);
  return Number.isFinite(n) ? n : null;
}

/** Misma garantía que una línea de catálogo: 12 meses fijos en proveedor 2 y PCs PCinBOX. */
function quoteForceWarranty(product: {
  providerId?: number | null;
  isPC?: boolean | null;
  warrantyMonths?: number | null;
  warrantyMode?: string | null;
}): { warrantyMonths: number | null; warrantyMode: string | null } {
  const fixed12 =
    Number(product.providerId) === 2 ||
    (Number(product.providerId) === 1 && Boolean(product.isPC));
  if (fixed12) return { warrantyMonths: 12, warrantyMode: "months" };
  return {
    warrantyMonths: product.warrantyMonths ?? null,
    warrantyMode: product.warrantyMode ?? null,
  };
}

const POS_TABS = new Set<PosTab>(["cobrar", "historial", "caja", "garantias"]);

function parsePosTab(raw: string | null | undefined): PosTab {
  const v = String(raw || "").trim().toLowerCase();
  if (POS_TABS.has(v as PosTab)) return v as PosTab;
  return "cobrar";
}

type CashHint = {
  branchId: number;
  open: boolean;
  idCashSession?: number | null;
  at?: number;
};

/** Captura «Agregar sin catálogo» (sobrevive F5 / navegación). */
export type PosManualEquipRow = {
  key: string;
  quantity: string;
  description: string;
  serialNumber: string;
  conditionPreset: string;
  conditionOther: string;
};

export type PosManualCapture = {
  open: boolean;
  kind: "product" | "service";
  serviceType: string;
  name: string;
  price: string;
  qty: string;
  upc: string;
  equipRows: PosManualEquipRow[];
  failure: string;
  techObs: string;
  /** UI garantía: months | years | none | service_center | "" */
  warrantyChoice?: "" | "months" | "years" | "none" | "service_center";
  warrantyAmount?: number | "";
};

type PosCashFormsDraft = {
  openingFloat: string;
  closingCounted: string;
  differenceReason: string;
  cashMoveAmount: string;
  cashMoveReason: string;
  cashNotes: string;
};

type PosSerialFormsDraft = {
  serialQuery: string;
  rmaNotes: string;
  newSerialProductId: string;
  newSerialNumber: string;
};

type PosDraftV2 = {
  v: 2;
  /** Pestaña activa del módulo POS. */
  tab: PosTab;
  /** Búsqueda de catálogo en Cobrar. */
  search: string;
  cartSearch: string;
  cartPage: number;
  cart: PosCartLine[];
  customerName: string;
  guestEmail: string;
  phoneLada: string;
  guestPhone: string;
  payments: PosPaymentLine[];
  notes: string;
  requiredFactura: boolean;
  homeDelivery: boolean;
  deliveryAddresses: PosDeliveryForm[];
  deliveryEditor: { id: string | null; form: PosDeliveryForm } | null;
  quoteInput: string;
  linkedQuoteNumber: string | null;
  saleInput: string;
  linkedPosFolio: string | null;
  reservationInput: string;
  linkedReservationRef: string | null;
  customerUserId: number | null;
  manualCapture: PosManualCapture | null;
  cashForms: PosCashFormsDraft;
  serialForms: PosSerialFormsDraft;
  /** Última venta cobrada (reimprimir / resumen). */
  lastSale: PosSale | null;
  ticketOpen: boolean;
  /** Paneles abiertos (se rehidratan con fetch). */
  detailSaleId: number | null;
  warrantyDetailId: number | null;
  cancelReason: string;
  inventoryReason: string;
};

const EMPTY_CASH_FORMS: PosCashFormsDraft = {
  openingFloat: "0",
  closingCounted: "",
  differenceReason: "",
  cashMoveAmount: "",
  cashMoveReason: "",
  cashNotes: "",
};

const EMPTY_SERIAL_FORMS: PosSerialFormsDraft = {
  serialQuery: "",
  rmaNotes: "",
  newSerialProductId: "",
  newSerialNumber: "",
};

function newPosIdempotencyKey() {
  const rand =
    typeof crypto !== "undefined" && "randomUUID" in crypto
      ? crypto.randomUUID().replace(/-/g, "")
      : `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 12)}`;
  return `pos_${rand}`.slice(0, 64);
}

function normalizeManualCapture(raw: unknown): PosManualCapture | null {
  if (!raw || typeof raw !== "object") return null;
  const m = raw as Record<string, unknown>;
  const equipRows = Array.isArray(m.equipRows)
    ? m.equipRows
        .filter((row) => row && typeof row === "object")
        .slice(0, 40)
        .map((row, idx) => {
          const r = row as Record<string, unknown>;
          return {
            key: String(r.key || `eq-restored-${idx}`),
            quantity: String(r.quantity ?? "1"),
            description: String(r.description ?? ""),
            serialNumber: String(r.serialNumber ?? ""),
            conditionPreset: String(r.conditionPreset || "Buen estado"),
            conditionOther: String(r.conditionOther ?? ""),
          };
        })
    : [];
  return {
    open: Boolean(m.open),
    kind: m.kind === "service" ? "service" : "product",
    serviceType: String(m.serviceType || "Mantenimiento"),
    name: String(m.name || ""),
    price: String(m.price || ""),
    qty: String(m.qty || "1"),
    upc: String(m.upc || ""),
    equipRows:
      equipRows.length > 0
        ? equipRows
        : [
            {
              key: `eq-${Date.now()}`,
              quantity: "1",
              description: "",
              serialNumber: "",
              conditionPreset: "Buen estado",
              conditionOther: "",
            },
          ],
    failure: String(m.failure || ""),
    techObs: String(m.techObs || ""),
    warrantyChoice: ((): PosManualCapture["warrantyChoice"] => {
      const c = String(m.warrantyChoice || "").trim();
      if (
        c === "months" ||
        c === "years" ||
        c === "none" ||
        c === "service_center"
      ) {
        return c;
      }
      return "";
    })(),
    warrantyAmount: (() => {
      if (m.warrantyAmount === "" || m.warrantyAmount == null) return "";
      const n = Number(m.warrantyAmount);
      return Number.isFinite(n) && n > 0 ? Math.round(n) : "";
    })(),
  };
}

function draftHasContent(draft: PosDraftV2): boolean {
  const m = draft.manualCapture;
  const hasManual =
    Boolean(m?.open) ||
    Boolean(m?.name?.trim()) ||
    Boolean(m?.price?.trim()) ||
    Boolean(m?.failure?.trim()) ||
    Boolean(m?.techObs?.trim()) ||
    Boolean(m?.upc?.trim()) ||
    Boolean(m?.warrantyChoice) ||
    m?.kind === "service" ||
    (m?.serviceType != null && m.serviceType !== "Mantenimiento") ||
    Boolean(
      m?.equipRows?.some(
        (r) =>
          Boolean(r.description?.trim()) ||
          Boolean(r.serialNumber?.trim()) ||
          Boolean(r.conditionOther?.trim()) ||
          (r.conditionPreset && r.conditionPreset !== "Buen estado"),
      ),
    );
  const cash = draft.cashForms || EMPTY_CASH_FORMS;
  const hasCashForms =
    (cash.openingFloat.trim() !== "" && cash.openingFloat.trim() !== "0") ||
    Boolean(cash.closingCounted.trim()) ||
    Boolean(cash.differenceReason.trim()) ||
    Boolean(cash.cashMoveAmount.trim()) ||
    Boolean(cash.cashMoveReason.trim()) ||
    Boolean(cash.cashNotes.trim());
  const serial = draft.serialForms || EMPTY_SERIAL_FORMS;
  const hasSerialForms =
    Boolean(serial.serialQuery.trim()) ||
    Boolean(serial.rmaNotes.trim()) ||
    Boolean(serial.newSerialProductId.trim()) ||
    Boolean(serial.newSerialNumber.trim());
  return (
    draft.tab !== "cobrar" ||
    Boolean(draft.search.trim()) ||
    Boolean(draft.cartSearch.trim()) ||
    draft.cartPage > 1 ||
    draft.cart.length > 0 ||
    Boolean(draft.customerName.trim()) ||
    Boolean(draft.guestEmail.trim()) ||
    Boolean(draft.guestPhone.trim()) ||
    draft.phoneLada !== "+52" ||
    draft.payments.length > 0 ||
    Boolean(draft.notes.trim()) ||
    draft.requiredFactura ||
    draft.homeDelivery ||
    Boolean(draft.linkedQuoteNumber) ||
    Boolean(draft.quoteInput.trim()) ||
    Boolean(draft.linkedPosFolio) ||
    Boolean(draft.saleInput?.trim()) ||
    Boolean(draft.linkedReservationRef) ||
    Boolean(draft.reservationInput?.trim()) ||
    Boolean(draft.customerUserId) ||
    hasManual ||
    hasCashForms ||
    hasSerialForms ||
    Boolean(draft.lastSale) ||
    Boolean(draft.ticketOpen) ||
    draft.detailSaleId != null ||
    draft.warrantyDetailId != null ||
    Boolean(draft.cancelReason?.trim()) ||
    Boolean(draft.inventoryReason?.trim())
  );
}

function normalizeCashForms(raw: unknown): PosCashFormsDraft {
  if (!raw || typeof raw !== "object") return { ...EMPTY_CASH_FORMS };
  const c = raw as Record<string, unknown>;
  return {
    openingFloat: String(c.openingFloat ?? "0"),
    closingCounted: String(c.closingCounted ?? ""),
    differenceReason: String(c.differenceReason ?? ""),
    cashMoveAmount: String(c.cashMoveAmount ?? ""),
    cashMoveReason: String(c.cashMoveReason ?? ""),
    cashNotes: String(c.cashNotes ?? ""),
  };
}

function normalizeSerialForms(raw: unknown): PosSerialFormsDraft {
  if (!raw || typeof raw !== "object") return { ...EMPTY_SERIAL_FORMS };
  const s = raw as Record<string, unknown>;
  return {
    serialQuery: String(s.serialQuery ?? ""),
    rmaNotes: String(s.rmaNotes ?? ""),
    newSerialProductId: String(s.newSerialProductId ?? ""),
    newSerialNumber: String(s.newSerialNumber ?? ""),
  };
}

function readDeliveryEditor(
  raw: unknown,
): { id: string | null; form: PosDeliveryForm } | null {
  if (!raw || typeof raw !== "object") return null;
  const row = raw as { id?: unknown; form?: unknown };
  if (!row.form || typeof row.form !== "object") return null;
  const id = String(row.id ?? "").trim();
  return {
    id: id || null,
    form: normalizePosDeliveryForm(row.form),
  };
}

function readPosDraft(): PosDraftV2 | null {
  if (typeof window === "undefined") return null;
  try {
    const rawV2 = localStorage.getItem(DRAFT_KEY);
    if (rawV2) {
      const parsed = JSON.parse(rawV2) as Partial<PosDraftV2> & { v?: number };
      if (parsed && parsed.v === 2 && Array.isArray(parsed.cart)) {
        return {
          v: 2,
          tab: parsePosTab(parsed.tab),
          search: String(parsed.search || ""),
          cartSearch: String(parsed.cartSearch || ""),
          cartPage: Math.max(1, Number(parsed.cartPage) || 1),
          cart: parsed.cart,
          customerName: String(parsed.customerName || ""),
          guestEmail: String(parsed.guestEmail || ""),
          phoneLada: String(parsed.phoneLada || "+52"),
          guestPhone: String(parsed.guestPhone || ""),
          payments: Array.isArray(parsed.payments) ? parsed.payments : [],
          notes: String(parsed.notes || ""),
          requiredFactura: Boolean(parsed.requiredFactura),
          homeDelivery: Boolean(parsed.homeDelivery),
          deliveryAddresses: registeredPosDeliveries(
            (parsed as { deliveryAddresses?: unknown }).deliveryAddresses ??
              (parsed as { deliveryAddress?: unknown }).deliveryAddress,
          ),
          deliveryEditor: readDeliveryEditor(
            (parsed as { deliveryEditor?: unknown }).deliveryEditor,
          ),
          quoteInput: String(parsed.quoteInput || ""),
          linkedQuoteNumber: parsed.linkedQuoteNumber || null,
          saleInput: String(parsed.saleInput || ""),
          linkedPosFolio: parsed.linkedPosFolio
            ? String(parsed.linkedPosFolio)
            : null,
          reservationInput: String(parsed.reservationInput || ""),
          linkedReservationRef: parsed.linkedReservationRef
            ? String(parsed.linkedReservationRef)
            : null,
          customerUserId:
            parsed.customerUserId != null &&
            Number.isSafeInteger(Number(parsed.customerUserId)) &&
            Number(parsed.customerUserId) > 0
              ? Number(parsed.customerUserId)
              : null,
          manualCapture: normalizeManualCapture(parsed.manualCapture),
          cashForms: normalizeCashForms(parsed.cashForms),
          serialForms: normalizeSerialForms(parsed.serialForms),
          lastSale:
            parsed.lastSale && typeof parsed.lastSale === "object"
              ? (parsed.lastSale as PosSale)
              : null,
          ticketOpen: Boolean(parsed.ticketOpen),
          detailSaleId:
            parsed.detailSaleId != null &&
            Number.isSafeInteger(Number(parsed.detailSaleId))
              ? Number(parsed.detailSaleId)
              : null,
          warrantyDetailId:
            parsed.warrantyDetailId != null &&
            Number.isSafeInteger(Number(parsed.warrantyDetailId))
              ? Number(parsed.warrantyDetailId)
              : null,
          cancelReason: String(parsed.cancelReason || ""),
          inventoryReason: String(parsed.inventoryReason || ""),
        };
      }
    }
    // Migrar v1 (sessionStorage legacy).
    const rawV1 =
      sessionStorage.getItem(DRAFT_KEY_V1) || localStorage.getItem(DRAFT_KEY_V1);
    if (!rawV1) return null;
    const legacy = JSON.parse(rawV1) as {
      v?: number;
      cart?: PosCartLine[];
      customerName?: string;
      guestEmail?: string;
      phoneLada?: string;
      guestPhone?: string;
      payments?: PosPaymentLine[];
      notes?: string;
      requiredFactura?: boolean;
      homeDelivery?: boolean;
      deliveryAddress?: PosDeliveryForm;
      deliveryAddresses?: PosDeliveryForm[];
      quoteInput?: string;
      linkedQuoteNumber?: string | null;
    };
    if (!legacy || !Array.isArray(legacy.cart)) return null;
    return {
      v: 2,
      tab: "cobrar",
      search: "",
      cartSearch: "",
      cartPage: 1,
      cart: legacy.cart,
      customerName: String(legacy.customerName || ""),
      guestEmail: String(legacy.guestEmail || ""),
      phoneLada: String(legacy.phoneLada || "+52"),
      guestPhone: String(legacy.guestPhone || ""),
      payments: Array.isArray(legacy.payments) ? legacy.payments : [],
      notes: String(legacy.notes || ""),
      requiredFactura: Boolean(legacy.requiredFactura),
      homeDelivery: Boolean(legacy.homeDelivery),
      deliveryAddresses: registeredPosDeliveries(
        legacy.deliveryAddresses ?? legacy.deliveryAddress,
      ),
      deliveryEditor: null,
      quoteInput: String(legacy.quoteInput || ""),
      linkedQuoteNumber: legacy.linkedQuoteNumber || null,
      saleInput: "",
      linkedPosFolio: null,
      reservationInput: "",
      linkedReservationRef: null,
      customerUserId: null,
      manualCapture: null,
      cashForms: { ...EMPTY_CASH_FORMS },
      serialForms: { ...EMPTY_SERIAL_FORMS },
      lastSale: null,
      ticketOpen: false,
      detailSaleId: null,
      warrantyDetailId: null,
      cancelReason: "",
      inventoryReason: "",
    };
  } catch {
    return null;
  }
}

function writePosDraft(draft: PosDraftV2 | null) {
  if (typeof window === "undefined") return;
  try {
    if (!draft) {
      localStorage.removeItem(DRAFT_KEY);
      localStorage.removeItem(DRAFT_KEY_V1);
      sessionStorage.removeItem(DRAFT_KEY_V1);
      return;
    }
    localStorage.setItem(DRAFT_KEY, JSON.stringify(draft));
    // Limpia legacy para no rehidratar datos viejos.
    sessionStorage.removeItem(DRAFT_KEY_V1);
    localStorage.removeItem(DRAFT_KEY_V1);
  } catch {
    // ignore quota / private mode
  }
}

function clearPosDraft() {
  writePosDraft(null);
}

function readCashHint(): CashHint | null {
  if (typeof window === "undefined") return null;
  try {
    const raw =
      localStorage.getItem(CASH_HINT_KEY) ||
      sessionStorage.getItem(CASH_HINT_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as CashHint;
    if (!parsed || !Number.isSafeInteger(Number(parsed.branchId))) return null;
    return {
      branchId: Number(parsed.branchId),
      open: Boolean(parsed.open),
      idCashSession:
        parsed.idCashSession != null ? Number(parsed.idCashSession) : null,
      at: parsed.at,
    };
  } catch {
    return null;
  }
}

function writeCashHint(hint: CashHint | null) {
  if (typeof window === "undefined") return;
  try {
    if (!hint) {
      localStorage.removeItem(CASH_HINT_KEY);
      sessionStorage.removeItem(CASH_HINT_KEY);
      return;
    }
    const payload = JSON.stringify({ ...hint, at: Date.now() });
    localStorage.setItem(CASH_HINT_KEY, payload);
    sessionStorage.removeItem(CASH_HINT_KEY);
  } catch {
    // ignore quota / private mode
  }
}

function readStoredBranchId(): number | null {
  if (typeof window === "undefined") return null;
  const n = Number(localStorage.getItem(BRANCH_STORAGE_KEY));
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

function parseListPage(raw: string | null | undefined, fallback = 1): number {
  const n = Number(raw);
  if (!Number.isSafeInteger(n) || n < 1) return fallback;
  return Math.min(n, 9_999);
}

function shouldSearchProducts(q: string): boolean {
  const term = q.trim();
  if (!term) return false;
  if (term.length >= 2) return true;
  return /^\d{8,}$/.test(term);
}

function isValidEmailFormat(email: string): boolean {
  const v = email.trim();
  if (!v) return true;
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v);
}

function isValidPhoneDigits(phone: string): boolean {
  const v = phone.trim();
  if (!v) return true;
  return /^\d{10}$/.test(v);
}

function roundMoney(n: number) {
  return Math.round((n + Number.EPSILON) * 100) / 100;
}

function splitImportedPhone(rawPhone: string): { lada: string; digits: string } | null {
  const raw = String(rawPhone || "").trim();
  if (!raw) return null;
  const plusMatch = raw.match(/^(\+\d{1,3})\s*(\d{7,15})$/);
  if (
    plusMatch &&
    (POS_PHONE_LADAS as readonly string[]).includes(plusMatch[1])
  ) {
    return { lada: plusMatch[1], digits: plusMatch[2].slice(-10) };
  }
  const digits = raw.replace(/\D/g, "");
  if (digits.length >= 10) {
    return { lada: "+52", digits: digits.slice(-10) };
  }
  return null;
}

const RESERVATION_FOLIO_PATTERN = /^PCX-\d{3,6}-(PC|LP)$/i;
const QUOTE_IMPORT_PATTERN = /^(?:\d{13}|COT-[A-Z0-9-]{8,55})$/i;
const POS_SALE_FOLIO_PATTERN = /^(?:PV-)?\d{1,12}$/i;

type PosImportKind = "reservation" | "quote" | "sale";

function detectPosImportKind(raw: string): PosImportKind | null {
  const value = String(raw || "")
    .trim()
    .replace(/^#/, "");
  if (!value) return null;
  if (RESERVATION_FOLIO_PATTERN.test(value)) return "reservation";
  if (QUOTE_IMPORT_PATTERN.test(value)) return "quote";
  if (POS_SALE_FOLIO_PATTERN.test(value)) return "sale";
  return null;
}

function lineTotal(unitPrice: number, quantity: number, discountPct: number) {
  return roundMoney(unitPrice * quantity * (1 - discountPct / 100));
}

type PosBelowCostLine = {
  key: string;
  name: string;
  sku: string | null;
  imageUrl: string | null;
  isManual: boolean;
  discountPct: number;
  quantity: number;
  chargedUnit: number;
  costUnit: number;
  loss: number;
};

const POS_FALLBACK_IMG =
  "https://ik.imagekit.io/pcinboxkit/logos/logo.png?updatedAt=1759534318587";

function costWarningThumb(url: string | null | undefined, size: number) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={url || POS_FALLBACK_IMG}
      alt=""
      loading="lazy"
      onError={(e) => {
        if (e.currentTarget.src !== POS_FALLBACK_IMG) {
          e.currentTarget.src = POS_FALLBACK_IMG;
        }
      }}
      style={{
        width: size,
        height: size,
        flexShrink: 0,
        objectFit: "contain",
        borderRadius: 10,
        background: "#fff",
        border: "1px solid #e7e5e4",
        padding: 4,
        boxSizing: "border-box",
      }}
    />
  );
}

const COST_STAT_TONES = {
  neutral: { bg: "#f5f5f4", border: "#e7e5e4", label: "#78716c", value: "#1c1917" },
  cost: { bg: "#eff6ff", border: "#bfdbfe", label: "#1d4ed8", value: "#1e3a8a" },
  loss: { bg: "#fee2e2", border: "#fca5a5", label: "#b91c1c", value: "#991b1b" },
} as const;

function costWarningStat(
  label: string,
  value: string,
  tone: keyof typeof COST_STAT_TONES,
  hint?: string,
) {
  const t = COST_STAT_TONES[tone];
  const wide = tone === "loss";
  return (
    <div
      style={{
        borderRadius: 10,
        border: `1px solid ${t.border}`,
        background: t.bg,
        padding: "6px 10px",
        minWidth: 0,
        gridColumn: wide ? "1 / -1" : undefined,
        display: wide ? "flex" : "block",
        alignItems: "center",
        justifyContent: "space-between",
        gap: 8,
        flexWrap: "wrap",
      }}
    >
      <div>
        <div
          style={{
            fontSize: 10,
            fontWeight: 700,
            textTransform: "uppercase",
            letterSpacing: "0.04em",
            color: t.label,
          }}
        >
          {label}
        </div>
        {hint ? (
          <div style={{ fontSize: 11, fontWeight: 600, color: t.label }}>
            {hint}
          </div>
        ) : null}
      </div>
      <div
        style={{
          fontSize: wide ? 17 : 14,
          fontWeight: 800,
          color: t.value,
          fontVariantNumeric: "tabular-nums",
          whiteSpace: "nowrap",
        }}
      >
        {value}
      </div>
    </div>
  );
}

function costWarningTag(text: string, color: string, bg: string) {
  return (
    <span
      style={{
        fontSize: 10.5,
        fontWeight: 700,
        color,
        background: bg,
        borderRadius: 999,
        padding: "2px 8px",
        whiteSpace: "nowrap",
      }}
    >
      {text}
    </span>
  );
}

function visibleSku(value?: string | null): string | null {
  const v = String(value || "").trim();
  if (!v || v === "__POS_MANUAL__" || v === "__POS_SERVICE__") return null;
  if (/^manual$/i.test(v)) return null;
  return v;
}

/**
 * Revisa las líneas de prov. 2/3 contra su costo con IVA: `below` son las
 * cobradas por debajo del costo y `unverified` las que aún no tienen costo.
 */
function checkCartAgainstCost(
  cart: PosCartLine[],
  costs: Record<number, PosUnitCost>,
): { below: PosBelowCostLine[]; unverified: PosCartLine[] } {
  const below: PosBelowCostLine[] = [];
  const unverified: PosCartLine[] = [];
  for (const line of cart) {
    const sourceId = costSourceIdOf(line);
    if (sourceId == null) continue;
    const qty = Math.max(0, Number(line.quantity) || 0);
    if (qty <= 0) continue;
    const cost = costs[sourceId];
    if (!cost) {
      unverified.push(line);
      continue;
    }
    const charged = lineTotal(line.unitPrice, qty, line.discountPct || 0);
    const investment = roundMoney(cost.costUnit * qty);
    const net = marginAfterOnlineFee(charged, 0);
    if (net >= investment) continue;
    below.push({
      key: line.key,
      name: line.name,
      sku: visibleSku(line.sku),
      imageUrl: line.imageUrl ?? null,
      isManual: Boolean(line.isManual),
      discountPct: Number(line.discountPct) || 0,
      quantity: qty,
      chargedUnit: roundMoney(charged / qty),
      costUnit: cost.costUnit,
      loss: roundMoney(investment - net),
    });
  }
  return { below, unverified };
}

/** Producto (prov. 2/3) del que salen inversión y margen de la línea, o null. */
function costSourceIdOf(line: PosCartLine): number | null {
  if (line.isManual) {
    return line.manualKind !== "service" && line.costSourceProductId
      ? line.costSourceProductId
      : null;
  }
  return line.productId > 0 && POS_COST_PROVIDER_IDS.has(Number(line.providerId))
    ? line.productId
    : null;
}

function firstImage(imageUrl: unknown): string | null {
  if (!imageUrl) return null;
  if (typeof imageUrl === "string") {
    const t = imageUrl.trim();
    if (!t) return null;
    if (t.startsWith("[") || t.startsWith("{")) {
      try {
        return firstImage(JSON.parse(t));
      } catch {
        return t;
      }
    }
    return t;
  }
  if (Array.isArray(imageUrl) && imageUrl[0]) return String(imageUrl[0]);
  if (typeof imageUrl === "object" && imageUrl !== null) {
    const values = Object.values(imageUrl as Record<string, unknown>);
    if (values[0]) return String(values[0]);
  }
  return null;
}

type QuoteImportItem = PosProductHit & {
  quantity: number;
  quoteStoreId: number | null;
  quoteUnitPrice?: number | null;
};

type QuoteManualImport = {
  name: string;
  upc?: string | null;
  quantity: number;
  unitPrice: number;
  /** "service": servicio sin catálogo; trae `service` con equipo, falla y garantía. */
  manualKind?: "product" | "service";
  service?: {
    serviceType: string;
    equipment: PosServiceIntake["equipment"];
    failureOrRequestedService: string;
    technicalObservationsOnReceipt: string;
    warrantyMode: "months" | "none" | "service_center";
    warrantyMonths: number | null;
    warrantyUnit: "months" | "years" | null;
  } | null;
};

type QuoteAssemblyImport = {
  unitPrice: number;
  quantity: number;
};

type QuoteDeliveryImport = {
  street: string;
  noExt: string;
  noInt?: string | null;
  postalCode: string;
  cologne: string;
  city: string;
  state: string;
  country?: string;
  shippingCost: number;
};

type QuoteImportPayload = {
  quoteNumber: string;
  items: QuoteImportItem[];
  manualItems?: QuoteManualImport[];
  assembly?: QuoteAssemblyImport | null;
  deliveries?: QuoteDeliveryImport[];
  comments?: string;
  equipmentCount?: number;
  missingProductIds?: string[];
  inactiveProducts?: QuoteInactiveProduct[];
  expired?: boolean;
  customer?: QuoteCustomer;
};

/**
 * Fusiona la cotización con el carrito sin efectos: devuelve el carrito resultante
 * y los productos que no entran (inactivos / sin stock) para decidirlos en el modal.
 */
function planQuoteImport(
  payload: QuoteImportPayload,
  cart: PosCartLine[],
  priceChoices: Record<number, QuotePriceChoice>,
) {
  const nextCart: PosCartLine[] = cart.map((line) => ({
    ...line,
    serials: [...(line.serials || [])],
    stocksByBranch: line.stocksByBranch
      ? line.stocksByBranch.map((s) => ({ ...s }))
      : line.stocksByBranch,
  }));
  const adjustedStock: string[] = [];
  const otherWarnings: string[] = [];
  const unavailable: QuoteUnavailableItem[] = [];
  let importedUnits = 0;
  let touchedLines = 0;

  for (const inactive of payload.inactiveProducts || []) {
    unavailable.push({
      key: `inactive-${inactive.idProduct}`,
      idProduct: inactive.idProduct,
      name: inactive.name || `Producto #${inactive.idProduct}`,
      sku: inactive.sku ?? null,
      upc: inactive.upc ?? null,
      quantity: Math.max(1, Math.round(Number(inactive.quantity) || 1)),
      quoteUnitPrice: quoteNumberOrNull(inactive.quoteUnitPrice),
      catalogPrice: roundMoney(Number(inactive.price) || 0),
      reason: "inactive",
      reasonDetail: null,
      providerId: Number(inactive.providerId) || null,
      imageUrl: firstImage(inactive.image_url),
      ...quoteForceWarranty(inactive),
    });
  }

  const pushNoStock = (
    product: QuoteImportItem,
    quantity: number,
    reasonDetail: string,
  ) => {
    unavailable.push({
      key: `nostock-${product.idProduct}-${unavailable.length}`,
      idProduct: product.idProduct,
      name: product.name,
      sku: product.sku ?? null,
      upc: product.upc ?? null,
      quantity: Math.max(1, quantity),
      quoteUnitPrice: quoteNumberOrNull(product.quoteUnitPrice),
      catalogPrice: roundMoney(Number(product.price) || 0),
      reason: "noStock",
      reasonDetail,
      providerId: Number(product.providerId) || null,
      imageUrl: firstImage(product.image_url),
      ...quoteForceWarranty(product),
    });
  };

  if (payload.missingProductIds?.length) {
    otherWarnings.push(
      `${payload.missingProductIds.length} producto(s) ya no existen en catálogo`,
    );
  }

  for (const product of payload.items) {
    const stocks = product.stocksByBranch || [];
    const needsBranch = stocks.length > 0;
    const branchIdLine: number | null =
      product.suggestedBranchId ??
      stocks.find((st) => st.stock > 0)?.branchId ??
      stocks[0]?.branchId ??
      null;

    const qtyWanted = Math.max(1, Math.round(Number(product.quantity) || 1));
    let quantity = qtyWanted;

    if (needsBranch) {
      if (branchIdLine == null) {
        otherWarnings.push(
          `«${product.name}» requiere elegir bodega (sin sugerencia)`,
        );
        continue;
      }
      const stockRow = stocks.find((st) => st.branchId === branchIdLine);
      const stockCap = stockRow?.stock ?? 0;
      if (stockCap <= 0) {
        const branchName = stockRow
          ? formatPosBranchUiLabel({
              name: stockRow.name,
              label: stockRow.label,
              city: stockRow.city,
            })
          : null;
        pushNoStock(
          product,
          qtyWanted,
          stocks.every((st) => st.stock <= 0)
            ? "Sin stock en ninguna bodega"
            : branchName
              ? `Sin stock en ${branchName}`
              : "Sin stock en la bodega",
        );
        continue;
      }
      if (quantity > stockCap) {
        adjustedStock.push(
          `${product.name}: cotizado ${qtyWanted} → disponible ${stockCap}`,
        );
        quantity = stockCap;
      }
    } else if (product.stockGlobal <= 0) {
      pushNoStock(product, qtyWanted, "Sin existencia global");
      continue;
    } else if (quantity > product.stockGlobal) {
      adjustedStock.push(
        `${product.name}: cotizado ${qtyWanted} → disponible ${product.stockGlobal}`,
      );
      quantity = product.stockGlobal;
    }

    const branchMeta = stocks.find((st) => st.branchId === branchIdLine);
    const stockCap = needsBranch ? branchMeta?.stock ?? 0 : product.stockGlobal;
    const lineKey = `p-${product.idProduct}-b-${branchIdLine ?? "g"}`;

    const catalogPrice = roundMoney(Number(product.price) || 0);
    const quotePriceRaw = product.quoteUnitPrice;
    const quotePrice =
      quotePriceRaw != null && Number.isFinite(Number(quotePriceRaw))
        ? roundMoney(Number(quotePriceRaw))
        : null;
    const choice = priceChoices[product.idProduct] || "current";
    const useQuote = choice === "quote" && quotePrice != null;
    const unitPrice = useQuote ? quotePrice : catalogPrice;
    const quotePriceLocked =
      useQuote && Math.abs(unitPrice - catalogPrice) > 0.009;

    const existing = nextCart.find((l) => l.key === lineKey);
    if (existing) {
      // Línea ya en carrito: sumar cantidad y respetar precio/flags existentes.
      const before = existing.quantity;
      const desired = before + quantity;
      const merged = Math.min(stockCap, desired);
      if (merged < desired) {
        adjustedStock.push(
          `${product.name}: en carrito ${before} + cotizado ${quantity} → se limitó a stock ${stockCap}`,
        );
      }
      const added = merged - before;
      if (added > 0) {
        importedUnits += added;
        touchedLines += 1;
      } else if (quantity > 0 && added === 0) {
        pushNoStock(
          product,
          quantity,
          `Ya tienes ${before} en el carrito y no hay más stock`,
        );
      }
      existing.quantity = merged;
      existing.serials = Array(merged).fill("");
      existing.stockBranch = stockCap;
      existing.stocksByBranch = stocks;
      // No pisar unitPrice / quotePriceLocked / catalogUnitPrice.
      continue;
    }

    nextCart.push({
      key: lineKey,
      productId: product.idProduct,
      name: product.name,
      sku: product.sku,
      upc: product.upc,
      unitPrice,
      quantity,
      discountPct: 0,
      branchId: branchIdLine,
      branchLabel: branchMeta
        ? formatPosBranchUiLabel({
            name: branchMeta.name,
            label: branchMeta.label,
            city: branchMeta.city,
          })
        : Number(product.providerId) === 1
          ? "PCinBOX-León"
          : null,
      stockBranch: stockCap,
      stocksByBranch: stocks,
      imageUrl: firstImage(product.image_url),
      requiresSerial: Boolean(product.requiresSerial),
      warrantyMonths:
        Number(product.providerId) === 2 ||
        (Number(product.providerId) === 1 && Boolean(product.isPC))
          ? 12
          : product.warrantyMonths ?? null,
      warrantyMode:
        Number(product.providerId) === 2 ||
        (Number(product.providerId) === 1 && Boolean(product.isPC))
          ? "months"
          : product.warrantyMode ?? null,
      warrantyUnit: "months" as const,
      isPC: Boolean(product.isPC),
      serials: Array(quantity).fill(""),
      isManual: false,
      providerId: product.providerId ?? null,
      quotePriceLocked,
      catalogUnitPrice: catalogPrice,
    });
    importedUnits += quantity;
    touchedLines += 1;
  }

  return {
    nextCart,
    unavailable,
    adjustedStock,
    otherWarnings,
    importedUnits,
    touchedLines,
  };
}

/** Línea manual del carrito para un producto inactivo / sin stock que el admin activó. */
/** Cambia si cambia algo que el cajero ve en el modal de precios de la cotización. */
function quoteFreshnessKey(
  payload: QuoteImportPayload,
  cart: PosCartLine[],
): string {
  const plan = planQuoteImport(payload, cart, {});
  return JSON.stringify({
    items: (payload.items || []).map((it) => [
      it.idProduct,
      roundMoney(Number(it.price) || 0),
      it.quoteUnitPrice ?? null,
      it.quantity,
    ]),
    manual: (payload.manualItems || []).map((it) => [
      it.name,
      it.quantity,
      it.unitPrice,
      it.upc || null,
      it.manualKind || "product",
      it.service ? JSON.stringify(it.service) : null,
    ]),
    assembly: payload.assembly
      ? [payload.assembly.unitPrice, payload.assembly.quantity]
      : null,
    equipos: payload.equipmentCount || 1,
    deliveries: (payload.deliveries || []).map((row) => [
      row.postalCode,
      row.shippingCost,
      row.street,
    ]),
    comments: String(payload.comments || "").trim().slice(0, 500),
    unavailable: plan.unavailable.map((u) => [
      u.key,
      u.reason,
      u.reasonDetail,
      u.catalogPrice,
      u.quoteUnitPrice,
    ]),
    adjusted: plan.adjustedStock,
  });
}

function unavailableToCartLine(
  resolved: QuoteUnavailableResolved,
  key: string,
): PosCartLine {
  const { item, unitPrice, warrantyMode, warrantyMonths, warrantyUnit } = resolved;
  return {
    key,
    productId: 0,
    name: item.name,
    sku: item.sku,
    upc: item.upc,
    unitPrice: roundMoney(unitPrice),
    quantity: item.quantity,
    discountPct: 0,
    branchId: null,
    branchLabel:
      item.reason === "inactive"
        ? "Captura manual (inactivo)"
        : "Captura manual (sin stock)",
    stockBranch: 999999,
    stocksByBranch: [],
    imageUrl: item.imageUrl,
    requiresSerial: false,
    warrantyMode,
    warrantyMonths: warrantyMode === "months" ? warrantyMonths : null,
    warrantyUnit,
    serials: Array(item.quantity).fill(""),
    isManual: true,
    manualKind: "product",
    serviceIntake: null,
    costSourceProductId: POS_COST_PROVIDER_IDS.has(Number(item.providerId))
      ? item.idProduct
      : null,
  };
}

/** Servicio sin catálogo de la cotización, completo para poder cobrarlo en el POS. */
function quotedServiceLine(input: {
  key: string;
  name: string;
  quantity: number;
  unitPrice: number;
  service: NonNullable<QuoteManualImport["service"]>;
}): PosCartLine {
  const quantity = Math.max(1, Math.round(input.quantity));
  const { service } = input;
  return {
    key: input.key,
    productId: 0,
    name: input.name,
    sku: null,
    upc: null,
    unitPrice: roundMoney(input.unitPrice),
    quantity,
    discountPct: 0,
    branchId: null,
    branchLabel: "Servicio adicional",
    stockBranch: 999999,
    stocksByBranch: [],
    imageUrl: null,
    requiresSerial: false,
    warrantyMode: service.warrantyMode,
    warrantyMonths: service.warrantyMode === "months" ? service.warrantyMonths : null,
    warrantyUnit: service.warrantyMode === "months" ? service.warrantyUnit || "months" : null,
    serials: [],
    isManual: true,
    manualKind: "service",
    serviceIntake: {
      serviceType: service.serviceType || input.name,
      equipment: service.equipment.map((row) => ({ ...row })),
      failureOrRequestedService: service.failureOrRequestedService,
      technicalObservationsOnReceipt: service.technicalObservationsOnReceipt,
    },
    quotePriceLocked: true,
  };
}

/** Producto sin catálogo o ensamble, con el precio ya fijado por la cotización. */
function quotedCaptureLine(input: {
  key: string;
  name: string;
  upc: string | null;
  quantity: number;
  unitPrice: number;
  branchLabel: string;
}): PosCartLine {
  const quantity = Math.max(1, Math.round(input.quantity));
  return {
    key: input.key,
    productId: 0,
    name: input.name,
    sku: null,
    upc: input.upc,
    unitPrice: roundMoney(input.unitPrice),
    quantity,
    discountPct: 0,
    branchId: null,
    branchLabel: input.branchLabel,
    stockBranch: 999999,
    stocksByBranch: [],
    imageUrl: null,
    requiresSerial: false,
    warrantyMode: "none",
    warrantyMonths: null,
    warrantyUnit: null,
    serials: Array(quantity).fill(""),
    isManual: true,
    manualKind: "product",
    serviceIntake: null,
    quotePriceLocked: true,
  };
}

export default function usePos() {
  const { requestGet, requestPost } = UtilsService();
  const { setDataModal, socketCron, socketCronReady } = useTheContext();
  const { isAdmin, hydrated, can } = usePermissions();
  const { searchParams, setQueryParams } = useQueryParams();

  // El cajero no ve la pestaña Caja (corte/apertura/impresora): solo admin y support.
  const canCashTab = can("pos.cash");
  const tabFromUrl = parsePosTab(searchParams.get("tab"));
  const [tab, setTabState] = useState<PosTab>(tabFromUrl);
  const tabSyncLockRef = useRef(false);
  const draftHydratedRef = useRef(false);

  useEffect(() => {
    if (tabSyncLockRef.current) {
      tabSyncLockRef.current = false;
      return;
    }
    setTabState((prev) => (prev === tabFromUrl ? prev : tabFromUrl));
  }, [tabFromUrl]);

  const setTab = useCallback(
    (next: PosTab) => {
      if (next === "caja" && hydrated && !canCashTab) return;
      if (next === tab) {
        // Re-click: solo anclar al inicio del POS (sin pelear con la URL).
        if (typeof window !== "undefined") {
          const root = document.querySelector(".pos-page-root");
          if (root) {
            const y =
              root.getBoundingClientRect().top + window.scrollY - 12;
            window.scrollTo({ top: Math.max(0, y), behavior: "auto" });
          }
        }
        return;
      }
      tabSyncLockRef.current = true;
      setTabState(next);
      // Actualizar snapshot ya: el flush de cleanup no debe reescribir tab vieja.
      if (draftSnapshotRef.current) {
        draftSnapshotRef.current = { ...draftSnapshotRef.current, tab: next };
      }
      setQueryParams({ tab: next === "cobrar" ? null : next });
      if (typeof window !== "undefined") {
        window.requestAnimationFrame(() => {
          const root = document.querySelector(".pos-page-root");
          if (!root) return;
          const y = root.getBoundingClientRect().top + window.scrollY - 12;
          window.scrollTo({ top: Math.max(0, y), behavior: "auto" });
        });
      }
    },
    [setQueryParams, tab, hydrated, canCashTab],
  );

  // URL directa (?tab=caja) o sesión previa: regresa al cajero a Cobrar.
  useEffect(() => {
    if (hydrated && !canCashTab && tab === "caja") setTab("cobrar");
  }, [hydrated, canCashTab, tab, setTab]);

  const [branches, setBranches] = useState<PosBranch[]>([]);
  // null hasta hidratar localStorage (evita mismatch SSR).
  const [branchId, setBranchId] = useState<number | null>(null);
  const [cashOpen, setCashOpen] = useState(false);
  const [cashSession, setCashSession] = useState<PosCashSession | null>(null);
  const [cashExpected, setCashExpected] = useState<number | null>(null);
  const [cashPaymentSummary, setCashPaymentSummary] =
    useState<PosCashPaymentSummary | null>(null);
  /** loading | ready | error — evita mostrar “cerrada” sin verificar. */
  const [cashSync, setCashSync] = useState<"loading" | "ready" | "error">(
    "loading",
  );
  const [cashSyncMessage, setCashSyncMessage] = useState<string | null>(null);
  const [cashLoading, setCashLoading] = useState(true);
  const [cashSessions, setCashSessions] = useState<PosCashSession[]>([]);
  const [cashSessionsPage, setCashSessionsPage] = useState(() =>
    parseListPage(searchParams.get("cPage")),
  );
  const [cashSessionsTotalPages, setCashSessionsTotalPages] = useState(0);
  const [cashSessionsTotal, setCashSessionsTotal] = useState(0);
  const [cashSessionsLoading, setCashSessionsLoading] = useState(false);
  const [openingFloat, setOpeningFloat] = useState("0");
  const [closingCounted, setClosingCounted] = useState("");
  const [differenceReason, setDifferenceReason] = useState("");
  const [cashMoveAmount, setCashMoveAmount] = useState("");
  const [cashMoveReason, setCashMoveReason] = useState("");
  const [cashNotes, setCashNotes] = useState("");
  const [cashBusy, setCashBusy] = useState(false);
  const [cashSessionDetail, setCashSessionDetail] =
    useState<PosCashSession | null>(null);
  const [cashSessionDetailLoading, setCashSessionDetailLoading] =
    useState(false);
  const [qzSettings, setQzSettings] = useState<QzPosSettings>(() => ({
    ...DEFAULT_QZ_SETTINGS,
  }));
  const [qzPrinters, setQzPrinters] = useState<string[]>([]);
  const [qzBusy, setQzBusy] = useState(false);
  const [serialQuery, setSerialQuery] = useState("");
  const [serialHits, setSerialHits] = useState<PosProductSerial[]>([]);
  const [serialSearching, setSerialSearching] = useState(false);
  const [serialDetail, setSerialDetail] = useState<PosProductSerial | null>(
    null,
  );
  const [rmaNotes, setRmaNotes] = useState("");
  const [rmaBusy, setRmaBusy] = useState(false);
  const [newSerialProductId, setNewSerialProductId] = useState("");
  const [newSerialNumber, setNewSerialNumber] = useState("");
  const [newSerialBusy, setNewSerialBusy] = useState(false);
  const [search, setSearch] = useState("");
  const [hits, setHits] = useState<PosProductHit[]>([]);
  const [searching, setSearching] = useState(false);
  const [cart, setCart] = useState<PosCartLine[]>([]);
  const [cartSearch, setCartSearch] = useState("");
  const [cartSearchDebounced, setCartSearchDebounced] = useState("");
  const [cartPage, setCartPage] = useState(1);
  const [customerName, setCustomerName] = useState("");
  const [guestEmail, setGuestEmail] = useState("");
  const [phoneLada, setPhoneLada] = useState("+52");
  const [guestPhone, setGuestPhone] = useState("");
  const [payments, setPayments] = useState<PosPaymentLine[]>([]);
  const [notes, setNotes] = useState("");
  const [requiredFactura, setRequiredFactura] = useState(false);
  const [homeDelivery, setHomeDelivery] = useState(false);
  const [deliveryAddresses, setDeliveryAddresses] = useState<PosDeliveryForm[]>(
    [],
  );
  const [deliveryEditor, setDeliveryEditor] = useState<{
    id: string | null;
    form: PosDeliveryForm;
  } | null>(null);
  const [deliveryErrors, setDeliveryErrors] = useState<PosDeliveryErrors>({});
  const [quoteInput, setQuoteInput] = useState("");
  const [linkedQuoteNumber, setLinkedQuoteNumber] = useState<string | null>(
    null,
  );
  const [quoteLoading, setQuoteLoading] = useState(false);
  const [quotePageAlert, setQuotePageAlert] = useState<{
    type: "error" | "warning" | "success";
    title: string;
    message: string;
    sections?: Array<{ title: string; items: string[] }>;
  } | null>(null);
  const [saleInput, setSaleInput] = useState("");
  const [linkedPosFolio, setLinkedPosFolio] = useState<string | null>(null);
  const [reservationInput, setReservationInput] = useState("");
  const [linkedReservationRef, setLinkedReservationRef] = useState<string | null>(
    null,
  );
  const [reservationLoading, setReservationLoading] = useState(false);
  const [reservationPageAlert, setReservationPageAlert] = useState<{
    type: "error" | "warning" | "success";
    title: string;
    message: string;
  } | null>(null);
  const [importPageAlert, setImportPageAlert] = useState<{
    type: "error" | "warning" | "success";
    title: string;
    message: string;
  } | null>(null);
  const [customerUserId, setCustomerUserId] = useState<number | null>(null);
  const [saleLoading, setSaleLoading] = useState(false);
  const [salePageAlert, setSalePageAlert] = useState<{
    type: "error" | "warning" | "success";
    title: string;
    message: string;
    sections?: Array<{ title: string; items: string[] }>;
  } | null>(null);
  const [charging, setCharging] = useState(false);
  const [lastSale, setLastSale] = useState<PosSale | null>(null);
  /** Venta pendiente cuyo link de Mercado Pago se muestra en el modal. */
  const [paymentLinkSale, setPaymentLinkSale] = useState<PosSale | null>(null);
  const [paymentLinkError, setPaymentLinkError] = useState<string | null>(null);
  const [paymentLinkBusy, setPaymentLinkBusy] = useState(false);
  const [ticketOpen, setTicketOpen] = useState(false);

  const [history, setHistory] = useState<PosSale[]>([]);
  const [historyLoading, setHistoryLoading] = useState(false);
  const [historyPage, setHistoryPage] = useState(() =>
    parseListPage(searchParams.get("hPage")),
  );
  const [historyTotalPages, setHistoryTotalPages] = useState(0);
  const [historyTotal, setHistoryTotal] = useState(0);
  const [historyFolio, setHistoryFolio] = useState(
    () => searchParams.get("hFolio") || "",
  );
  const [historyCustomer, setHistoryCustomer] = useState(
    () => searchParams.get("hCustomer") || "",
  );
  const [historyFrom, setHistoryFrom] = useState(
    () => searchParams.get("hFrom") || "",
  );
  const [historyTo, setHistoryTo] = useState(
    () => searchParams.get("hTo") || "",
  );
  const [historyStatus, setHistoryStatus] = useState(
    () => searchParams.get("hStatus") || "",
  );
  const [historyCashier, setHistoryCashier] = useState(
    () => searchParams.get("hCashier") || "",
  );
  const [cashierOptions, setCashierOptions] = useState<
    { idUser: number; name: string; email?: string | null }[]
  >([]);
  const [detailSale, setDetailSale] = useState<PosSale | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  const cancelPasswordRef = useRef("");
  const [cancelling, setCancelling] = useState(false);
  const [inventoryReason, setInventoryReason] = useState("");

  const [warranties, setWarranties] = useState<PosSale[]>([]);
  const [warrantiesLoading, setWarrantiesLoading] = useState(false);
  const [warrantiesPage, setWarrantiesPage] = useState(() =>
    parseListPage(searchParams.get("wPage")),
  );
  const [warrantiesTotalPages, setWarrantiesTotalPages] = useState(0);
  const [warrantiesTotal, setWarrantiesTotal] = useState(0);
  const [warrantyFolio, setWarrantyFolio] = useState(
    () => searchParams.get("wFolio") || "",
  );
  const [warrantyCustomer, setWarrantyCustomer] = useState(
    () => searchParams.get("wCustomer") || "",
  );
  const [warrantySaleId, setWarrantySaleId] = useState(
    () => searchParams.get("wSaleId") || "",
  );
  const [warrantySerial, setWarrantySerial] = useState(
    () => searchParams.get("wSerial") || "",
  );
  const [warrantyFrom, setWarrantyFrom] = useState(
    () => searchParams.get("wFrom") || "",
  );
  const [warrantyTo, setWarrantyTo] = useState(
    () => searchParams.get("wTo") || "",
  );
  const [warrantyCashier, setWarrantyCashier] = useState(
    () => searchParams.get("wCashier") || "",
  );
  const [warrantyDetail, setWarrantyDetail] = useState<PosSale | null>(null);

  const searchRef = useRef<HTMLInputElement | null>(null);
  const searchTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const chargeLockRef = useRef(false);
  const testQzDrawerRef = useRef<() => Promise<void>>(async () => undefined);
  const chargeIdempotencyKeyRef = useRef<string | null>(null);
  const chargeConfirmOpenRef = useRef(false);
  const draftSnapshotRef = useRef<PosDraftV2 | null>(null);
  const [draftReady, setDraftReady] = useState(false);
  const [manualCapture, setManualCapture] = useState<PosManualCapture | null>(
    null,
  );
  const [pendingDetailSaleId, setPendingDetailSaleId] = useState<number | null>(
    null,
  );
  const [pendingWarrantyDetailId, setPendingWarrantyDetailId] = useState<
    number | null
  >(null);

  const maxDiscount = isAdmin ? 100 : SELLER_MAX_DISCOUNT_PCT;

  const cancelGate = useMemo(() => {
    if (!detailSale) {
      return { allowed: false, reason: null as string | null };
    }
    return canCancelPosSale({
      status: detailSale.status,
      createdAt: detailSale.createdAt,
      canCancel: can("pos.cancel"),
      canOverride: can("pos.cancel.override"),
    });
  }, [detailSale, can]);

  const totals = useMemo(() => {
    let subtotal = 0;
    let discountTotal = 0;
    let productsItems = 0;
    let servicesItems = 0;
    for (const line of cart) {
      const base = roundMoney(line.unitPrice * line.quantity);
      const total = lineTotal(line.unitPrice, line.quantity, line.discountPct);
      subtotal = roundMoney(subtotal + base);
      discountTotal = roundMoney(discountTotal + (base - total));
      const qty = Math.max(0, Math.round(Number(line.quantity) || 0));
      if (line.isManual && line.manualKind === "service") {
        servicesItems += qty;
      } else {
        productsItems += qty;
      }
    }
    if (homeDelivery) servicesItems += deliveryAddresses.length;
    const shippingCost = homeDelivery
      ? roundMoney(
          deliveryAddresses.reduce(
            (sum, form) => sum + (parsePosShippingCost(form.shippingCost) ?? 0),
            0,
          ),
        )
      : 0;
    return {
      subtotal,
      discountTotal,
      shippingCost,
      total: roundMoney(subtotal - discountTotal + shippingCost),
      productsItems,
      servicesItems,
    };
  }, [cart, homeDelivery, deliveryAddresses]);

  const [unitCosts, setUnitCosts] = useState<Record<number, PosUnitCost>>({});
  const [costRetryTick, setCostRetryTick] = useState(0);
  const requestedCostIdsRef = useRef<Set<number>>(new Set());
  const requestGetRef = useRef(requestGet);
  requestGetRef.current = requestGet;
  const requestPostRef = useRef(requestPost);
  requestPostRef.current = requestPost;

  /** Pide costos al servidor y los guarda; lanza si la petición falla. */
  const fetchUnitCosts = useCallback(async (ids: number[]) => {
    const res = await requestGetRef.current(
      `/pos/products/costs?ids=${ids.join(",")}`,
      { silent: true },
    );
    const rows: PosUnitCost[] = res?.data?.data || [];
    const fetched: Record<number, PosUnitCost> = {};
    for (const row of rows) fetched[Number(row.productId)] = row;
    setUnitCosts((prev) => ({ ...prev, ...fetched }));
    return fetched;
  }, []);

  const costProductIdsKey = useMemo(
    () =>
      [
        ...new Set(
          cart
            .map(costSourceIdOf)
            .filter((id): id is number => id != null),
        ),
      ]
        .sort((a, b) => a - b)
        .join(","),
    [cart],
  );

  useEffect(() => {
    if (!costProductIdsKey) return;
    const pending = costProductIdsKey
      .split(",")
      .map(Number)
      .filter((id) => !requestedCostIdsRef.current.has(id));
    if (pending.length === 0) return;
    pending.forEach((id) => requestedCostIdsRef.current.add(id));
    // Sin cancelar al limpiar: los IDs ya quedaron marcados como pedidos y
    // descartar la respuesta los dejaría sin costo para siempre.
    void (async () => {
      try {
        await fetchUnitCosts(pending);
      } catch {
        pending.forEach((id) => requestedCostIdsRef.current.delete(id));
        window.setTimeout(() => setCostRetryTick((n) => n + 1), 4000);
      }
    })();
  }, [costProductIdsKey, costRetryTick, fetchUnitCosts]);

  /** Resumen interno del carrito (proveedores 2/3). Nunca va al ticket. */
  const cartCostSummary = useMemo(() => {
    let lines = 0;
    let units = 0;
    let investment = 0;
    let totalCost = 0;
    let missing = 0;
    for (const line of cart) {
      const sourceId = costSourceIdOf(line);
      if (sourceId == null) continue;
      const cost = unitCosts[sourceId];
      if (!cost) {
        missing += 1;
        continue;
      }
      const qty = Math.max(0, Number(line.quantity) || 0);
      lines += 1;
      units += qty;
      investment += cost.costUnit * qty;
      totalCost += lineTotal(line.unitPrice, qty, line.discountPct || 0);
    }
    const roundedInvestment = roundMoney(investment);
    const roundedTotal = roundMoney(totalCost);
    const summary: PosCostSummary | null =
      lines > 0
        ? {
            lines,
            units,
            investment: roundedInvestment,
            profitMargin: marginAfterOnlineFee(roundedTotal, roundedInvestment),
            totalCost: roundedTotal,
          }
        : null;
    return { summary, missing };
  }, [cart, unitCosts]);

  const paidSum = useMemo(
    () => roundMoney(payments.reduce((s, p) => s + (Number(p.amount) || 0), 0)),
    [payments],
  );

  const settlement = useMemo(
    () => settlePosPayments(totals.total, payments),
    [totals.total, payments],
  );

  const remaining = settlement.remaining;
  const changeDue = settlement.changeDue;

  const loadBranches = useCallback(async () => {
    const res = await requestGet("/pos/branches", { silent: true });
    const list: PosBranch[] = res?.data?.data || [];
    setBranches(list);
    const cashId =
      Number(res?.data?.cashBranchId) ||
      Number(res?.data?.cashBranch?.idBranche) ||
      list.find((b) => (b as PosBranch & { isCashPoint?: boolean }).isCashPoint)
        ?.idBranche ||
      list.find((b) => Number(b.providerId) === 1)?.idBranche ||
      null;
    if (cashId) {
      setBranchId((prev) => prev ?? cashId);
      if (!readStoredBranchId()) {
        localStorage.setItem(BRANCH_STORAGE_KEY, String(cashId));
      }
    }
  }, [requestGet]);

  useEffect(() => {
    void loadBranches().catch(() => undefined);
  }, [loadBranches]);

  // Evita hydration mismatch: localStorage solo después del mount.
  // UNA sola vez: si depende de setQueryParams, cada cambio de URL re-hidrata,
  // fuerza tab=caja del draft y deja cashSync en "loading" sin re-fetch.
  useEffect(() => {
    if (draftHydratedRef.current) return;
    draftHydratedRef.current = true;

    setQzSettings(loadQzSettings());
    const storedBranch = readStoredBranchId();
    const hint = readCashHint();
    if (storedBranch) {
      setBranchId((prev) => prev ?? storedBranch);
      if (hint?.open && hint.branchId === storedBranch) {
        setCashOpen(true);
        setCashSync("loading");
        setCashSyncMessage("Verificando sesión de caja…");
      }
    }

    const draft = readPosDraft();
    // Aplicar siempre que exista borrador (cualquier checkbox/select/captura).
    if (draft) {
      setCart(Array.isArray(draft.cart) ? draft.cart : []);
      setCustomerName(draft.customerName || "");
      setGuestEmail(draft.guestEmail || "");
      setPhoneLada(draft.phoneLada || "+52");
      setGuestPhone(draft.guestPhone || "");
      setPayments(Array.isArray(draft.payments) ? draft.payments : []);
      setNotes(draft.notes || "");
      setRequiredFactura(Boolean(draft.requiredFactura));
      setHomeDelivery(Boolean(draft.homeDelivery));
      setDeliveryAddresses(draft.deliveryAddresses);
      setDeliveryEditor(draft.deliveryEditor);
      setDeliveryErrors({});
      setQuoteInput(draft.quoteInput || "");
      setLinkedQuoteNumber(draft.linkedQuoteNumber || null);
      setSaleInput(draft.saleInput || "");
      setLinkedPosFolio(draft.linkedPosFolio || null);
      setReservationInput(draft.reservationInput || "");
      setLinkedReservationRef(draft.linkedReservationRef || null);
      setCustomerUserId(draft.customerUserId || null);
      setManualCapture(draft.manualCapture);
      setSearch(draft.search || "");
      setCartSearch(draft.cartSearch || "");
      setCartPage(Math.max(1, Number(draft.cartPage) || 1));
      setOpeningFloat(draft.cashForms?.openingFloat || "0");
      setClosingCounted(draft.cashForms?.closingCounted || "");
      setDifferenceReason(draft.cashForms?.differenceReason || "");
      setCashMoveAmount(draft.cashForms?.cashMoveAmount || "");
      setCashMoveReason(draft.cashForms?.cashMoveReason || "");
      setCashNotes(draft.cashForms?.cashNotes || "");
      setSerialQuery(draft.serialForms?.serialQuery || "");
      setRmaNotes(draft.serialForms?.rmaNotes || "");
      setNewSerialProductId(draft.serialForms?.newSerialProductId || "");
      setNewSerialNumber(draft.serialForms?.newSerialNumber || "");
      setLastSale(draft.lastSale || null);
      setTicketOpen(Boolean(draft.ticketOpen) && Boolean(draft.lastSale));
      setCancelReason(draft.cancelReason || "");
      setInventoryReason(draft.inventoryReason || "");
      if (draft.detailSaleId != null) {
        setPendingDetailSaleId(draft.detailSaleId);
      }
      if (draft.warrantyDetailId != null) {
        setPendingWarrantyDetailId(draft.warrantyDetailId);
      }
      draftSnapshotRef.current = draft;
      // Restaurar pestaña si la URL no trae `tab` (vuelva al módulo / F5 sin query).
      const urlTab = new URLSearchParams(window.location.search).get("tab");
      if (!urlTab && draft.tab && draft.tab !== "cobrar") {
        tabSyncLockRef.current = true;
        setTabState(draft.tab);
        setQueryParams({ tab: draft.tab });
      }
    }
    setDraftReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- mount-only hydrate
  }, []);

  const buildLiveDraft = useCallback((): PosDraftV2 => {
    return {
      v: 2,
      tab,
      search,
      cartSearch,
      cartPage,
      cart,
      customerName,
      guestEmail,
      phoneLada,
      guestPhone,
      payments,
      notes,
      requiredFactura,
      homeDelivery,
      deliveryAddresses,
      deliveryEditor,
      quoteInput,
      linkedQuoteNumber,
      saleInput,
      linkedPosFolio,
      reservationInput,
      linkedReservationRef,
      customerUserId,
      manualCapture,
      cashForms: {
        openingFloat,
        closingCounted,
        differenceReason,
        cashMoveAmount,
        cashMoveReason,
        cashNotes,
      },
      serialForms: {
        serialQuery,
        rmaNotes,
        newSerialProductId,
        newSerialNumber,
      },
      lastSale,
      ticketOpen,
      detailSaleId: detailSale?.idPosSale ?? null,
      warrantyDetailId: warrantyDetail?.idPosSale ?? null,
      cancelReason,
      inventoryReason,
    };
  }, [
    tab,
    search,
    cartSearch,
    cartPage,
    cart,
    customerName,
    guestEmail,
    phoneLada,
    guestPhone,
    payments,
    notes,
    requiredFactura,
    homeDelivery,
    deliveryAddresses,
    deliveryEditor,
    quoteInput,
    linkedQuoteNumber,
    saleInput,
    linkedPosFolio,
    reservationInput,
    linkedReservationRef,
    customerUserId,
    manualCapture,
    openingFloat,
    closingCounted,
    differenceReason,
    cashMoveAmount,
    cashMoveReason,
    cashNotes,
    serialQuery,
    rmaNotes,
    newSerialProductId,
    newSerialNumber,
    lastSale,
    ticketOpen,
    detailSale,
    warrantyDetail,
    cancelReason,
    inventoryReason,
  ]);

  // Borrador del módulo POS: escribir en cada cambio (sin debounce que pierda datos).
  useEffect(() => {
    if (!draftReady) return;
    const snapshot = buildLiveDraft();
    draftSnapshotRef.current = snapshot;
    writePosDraft(snapshot);
  }, [draftReady, buildLiveDraft]);

  // Flush extra al ocultar/cerrar pestaña o salir del módulo.
  useEffect(() => {
    if (!draftReady) return;
    const flush = () => {
      const snap = buildLiveDraft();
      draftSnapshotRef.current = snap;
      writePosDraft(snap);
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    window.addEventListener("beforeunload", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      flush();
      window.removeEventListener("pagehide", flush);
      window.removeEventListener("beforeunload", flush);
      document.removeEventListener("visibilitychange", onHide);
    };
  }, [draftReady, buildLiveDraft]);

  // Reabrir detalle de venta / garantía tras F5.
  useEffect(() => {
    if (!draftReady || pendingDetailSaleId == null) return;
    const id = pendingDetailSaleId;
    setPendingDetailSaleId(null);
    void (async () => {
      try {
        const res = await requestGet(`/pos/sales/${id}`, { silent: true });
        const sale = (res?.data?.data || null) as PosSale | null;
        if (sale) setDetailSale(sale);
      } catch {
        // ignore
      }
    })();
  }, [draftReady, pendingDetailSaleId, requestGet]);

  useEffect(() => {
    if (!draftReady || pendingWarrantyDetailId == null) return;
    const id = pendingWarrantyDetailId;
    setPendingWarrantyDetailId(null);
    void (async () => {
      try {
        const res = await requestGet(`/pos/sales/${id}`, { silent: true });
        const sale = (res?.data?.data || null) as PosSale | null;
        if (sale) setWarrantyDetail(sale);
      } catch {
        // ignore
      }
    })();
  }, [draftReady, pendingWarrantyDetailId, requestGet]);

  const applyCashStatusPayload = useCallback(
    (branch: number, data: any) => {
      const isOpen = Boolean(data?.open);
      const session = data?.session || null;
      setCashOpen(isOpen);
      setCashSession(session);
      setCashExpected(
        data?.expectedCash != null ? Number(data.expectedCash) : null,
      );
      setCashPaymentSummary(
        data?.paymentSummary
          ? {
              salesCount: Number(data.paymentSummary.salesCount) || 0,
              salesTotal: Number(data.paymentSummary.salesTotal) || 0,
              byMethod: data.paymentSummary.byMethod || {},
            }
          : null,
      );
      writeCashHint({
        branchId: branch,
        open: isOpen,
        idCashSession: session?.idCashSession
          ? Number(session.idCashSession)
          : null,
      });
      setCashSync("ready");
      setCashSyncMessage(null);
      return isOpen;
    },
    [],
  );

  const loadCashStatus = useCallback(
    async (opts?: { retries?: number }) => {
      if (!branchId) {
        setCashOpen(false);
        setCashSession(null);
        setCashExpected(null);
        setCashPaymentSummary(null);
        setCashSync("ready");
        setCashSyncMessage(null);
        setCashLoading(false);
        return false;
      }
      const retries = Math.max(0, opts?.retries ?? 2);
      setCashLoading(true);
      setCashSync((prev) => (prev === "ready" ? prev : "loading"));
      let lastError: unknown = null;
      for (let attempt = 0; attempt <= retries; attempt++) {
        try {
          const res = await requestGet(
            `/pos/cash/status?branchId=${branchId}`,
            { silent: true },
          );
          // Acepta { data: { open } } o { open } según wrapper.
          const payload = res?.data?.data ?? res?.data;
          if (
            payload == null ||
            typeof payload !== "object" ||
            !("open" in payload)
          ) {
            throw new Error("Respuesta de caja incompleta");
          }
          const isOpen = applyCashStatusPayload(branchId, payload);
          setCashLoading(false);
          return isOpen;
        } catch (error) {
          lastError = error;
          if (attempt < retries) {
            await new Promise((r) => setTimeout(r, 350 * (attempt + 1)));
          }
        }
      }
      // Fallo: NO marcar cerrada. Conservar hint abierto si aplica.
      const hint = readCashHint();
      const keepOpen = Boolean(
        hint?.open && hint.branchId === branchId,
      );
      setCashOpen(keepOpen);
      setCashSync("error");
      setCashSyncMessage(
        keepOpen
          ? "No se pudo verificar la caja. La última sesión conocida sigue abierta; reintenta."
          : "No se pudo verificar si la caja está abierta. Reintenta antes de abrir otra.",
      );
      console.warn("[POS] loadCashStatus failed:", lastError);
      setCashLoading(false);
      return null;
    },
    [branchId, requestGet, applyCashStatusPayload],
  );

  const loadCashSessions = useCallback(
    async (page = 1) => {
      if (!branchId) {
        setCashSessions([]);
        setCashSessionsPage(1);
        setCashSessionsTotalPages(0);
        setCashSessionsTotal(0);
        return;
      }
      setCashSessionsLoading(true);
      try {
        const params = new URLSearchParams({
          branchId: String(branchId),
          page: String(page),
          limit: "10",
        });
        const res = await requestGet(`/pos/cash/sessions?${params}`, {
          silent: true,
        });
        setCashSessions(res?.data?.data || []);
        setCashSessionsPage(res?.data?.pagination?.page || page);
        setCashSessionsTotalPages(res?.data?.pagination?.totalPages || 0);
        setCashSessionsTotal(res?.data?.pagination?.total || 0);
      } catch {
        setCashSessions([]);
        setCashSessionsTotalPages(0);
        setCashSessionsTotal(0);
      } finally {
        setCashSessionsLoading(false);
      }
    },
    [branchId, requestGet],
  );

  // Siempre sincronizar caja cuando hay bodega (cualquier pestaña / al refrescar).
  useEffect(() => {
    if (!branchId) return;
    void loadCashStatus({ retries: 2 }).catch(() => undefined);
  }, [branchId, loadCashStatus]);

  const loadCashSessionsRef = useRef(loadCashSessions);
  loadCashSessionsRef.current = loadCashSessions;
  const cashSessionsPageParam = searchParams.get("cPage");

  useEffect(() => {
    if (tab !== "caja" || !branchId) return;
    void loadCashSessionsRef.current(parseListPage(cashSessionsPageParam));
  }, [tab, branchId, cashSessionsPageParam]);

  const goCashSessionsPage = useCallback(
    (page: number) => {
      setQueryParams({ cPage: page <= 1 ? null : page });
    },
    [setQueryParams],
  );

  const openCash = useCallback(async () => {
    if (!branchId) return;
    setCashBusy(true);
    try {
      const res = await requestPost(
        {
          branchId,
          openingFloat: Number(openingFloat) || 0,
          notes: cashNotes || null,
        },
        "/pos/cash/open",
      );
      setCashNotes("");
      const opened = res?.data?.data ?? res?.data;
      // openCashSession devuelve la sesión aplanada (+ alreadyOpen).
      if (opened?.idCashSession != null || opened?.alreadyOpen) {
        setCashOpen(true);
        if (opened?.idCashSession != null) {
          setCashSession(opened as PosCashSession);
          if (opened.expectedCash != null) {
            setCashExpected(Number(opened.expectedCash));
          }
        }
        writeCashHint({
          branchId,
          open: true,
          idCashSession:
            opened?.idCashSession != null
              ? Number(opened.idCashSession)
              : null,
        });
        setCashSync("ready");
        setCashSyncMessage(null);
      }
      await loadCashStatus({ retries: 2 });
      setQueryParams({ cPage: null });
      // El cajero no ve el historial de sesiones (pestaña Caja): solo admin/soporte.
      if (can("pos.cash")) await loadCashSessions(1);
      const alreadyOpen = Boolean(opened?.alreadyOpen);
      setDataModal({
        isOpen: true,
        title: alreadyOpen ? "Caja ya abierta" : "Caja abierta",
        content: alreadyOpen
          ? "Había una sesión abierta en esta bodega. Ya puedes cobrar en efectivo."
          : "Ya puedes cobrar en efectivo en esta bodega.",
        type: "success",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    } catch {
      // Si el backend viejo aún responde 400 “ya abierta”, resincronizar.
      await loadCashStatus({ retries: 2 });
    } finally {
      setCashBusy(false);
    }
  }, [
    can,
    branchId,
    openingFloat,
    cashNotes,
    requestPost,
    loadCashStatus,
    loadCashSessions,
    setQueryParams,
    setDataModal,
  ]);

  /** Cierre a ciegas del cajero: solo cuenta el efectivo, sin ver esperado ni diferencia. */
  const closeCashBlind = useCallback(
    async (countedRaw: string, reason: string): Promise<boolean> => {
      if (!branchId) return false;
      const counted = Number(countedRaw);
      if (countedRaw.trim() === "" || !Number.isFinite(counted) || counted < 0) {
        setDataModal({
          isOpen: true,
          title: "Conteo inválido",
          content: "Indica el efectivo contado al cierre.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }
      setCashBusy(true);
      try {
        await requestPost(
          {
            branchId,
            closingCounted: counted,
            notes: null,
            differenceReason: reason.trim() || null,
          },
          "/pos/cash/close",
        );
        setCashOpen(false);
        setCashSession(null);
        setCashExpected(null);
        setCashPaymentSummary(null);
        writeCashHint({ branchId, open: false, idCashSession: null });
        setCashSync("ready");
        setCashSyncMessage(null);
        await loadCashStatus({ retries: 2 });
        setDataModal({
          isOpen: true,
          title: "Caja cerrada",
          content: "La caja se cerró correctamente.",
          type: "success",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return true;
      } catch {
        return false;
      } finally {
        setCashBusy(false);
      }
    },
    [branchId, requestPost, loadCashStatus, setDataModal],
  );

  const addCashMovement = useCallback(
    async (type: "cash_in" | "cash_out") => {
      if (!branchId) return;
      const amount = Number(cashMoveAmount);
      if (!Number.isFinite(amount) || amount <= 0) {
        setDataModal({
          isOpen: true,
          title: "Monto inválido",
          content:
            "Indica cuánto efectivo vas a meter o sacar del cajón (mayor a cero).",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      if (cashMoveReason.trim().length < 5) {
        setDataModal({
          isOpen: true,
          title: "Motivo requerido",
          content:
            "Escribe por qué mueves el efectivo (ej. fondo extra, gasto, envío a oficina). Mínimo 5 caracteres.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      setCashBusy(true);
      try {
        await requestPost(
          {
            branchId,
            type,
            amount,
            reason: cashMoveReason.trim(),
          },
          "/pos/cash/movements",
        );
        setCashMoveAmount("");
        setCashMoveReason("");
        await loadCashStatus();
      } catch {
        // handled
      } finally {
        setCashBusy(false);
      }
    },
    [
      branchId,
      cashMoveAmount,
      cashMoveReason,
      requestPost,
      loadCashStatus,
      setDataModal,
    ],
  );

  const closeCash = useCallback(async () => {
    if (!branchId) return;
    const counted = Number(closingCounted);
    if (!Number.isFinite(counted) || counted < 0) {
      setDataModal({
        isOpen: true,
        title: "Conteo inválido",
        content: "Indica el efectivo contado al cierre.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }
    const expected = Number(cashExpected ?? 0);
    const previewDiff =
      Math.round((counted - expected + Number.EPSILON) * 100) / 100;
    const hasDiff = Math.abs(previewDiff) > 0.009;
    if (hasDiff && differenceReason.trim().length < 5) {
      setDataModal({
        isOpen: true,
        title: "Motivo de descuadre",
        content: `Hay diferencia de ${formatMoney(previewDiff)}. Debes explicar el descuadre (mín. 5 caracteres) antes de cerrar.`,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    const confirmClose = async () => {
      setCashBusy(true);
      try {
        const res = await requestPost(
          {
            branchId,
            closingCounted: counted,
            notes: cashNotes || null,
            differenceReason: hasDiff ? differenceReason.trim() : null,
          },
          "/pos/cash/close",
        );
        const diff = res?.data?.data?.difference;
        setClosingCounted("");
        setDifferenceReason("");
        setCashNotes("");
        setCashOpen(false);
        setCashSession(null);
        setCashExpected(null);
        setCashPaymentSummary(null);
        writeCashHint({ branchId, open: false, idCashSession: null });
        setCashSync("ready");
        setCashSyncMessage(null);
        await loadCashStatus({ retries: 2 });
        await loadCashSessions(1);
        setDataModal({
          isOpen: true,
          title: hasDiff ? "Corte con descuadre" : "Corte cerrado",
          content:
            diff != null
              ? `Diferencia: ${formatMoney(Number(diff))}${
                  hasDiff && differenceReason.trim()
                    ? ` · Motivo: ${differenceReason.trim()}`
                    : ""
                }`
              : "Sesión de caja cerrada.",
          type: hasDiff ? "warning" : "success",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
      } catch {
        // handled
      } finally {
        setCashBusy(false);
      }
    };

    if (hasDiff) {
      setDataModal({
        isOpen: true,
        title: "Confirmar descuadre",
        content: `Vas a cerrar con diferencia de ${formatMoney(previewDiff)}. Motivo: «${differenceReason.trim()}». ¿Continuar?`,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => {
          setDataModal((p) => ({ ...p, isOpen: false }));
          await confirmClose();
        },
      });
      return;
    }

    await confirmClose();
  }, [
    branchId,
    closingCounted,
    cashExpected,
    differenceReason,
    cashNotes,
    requestPost,
    loadCashStatus,
    loadCashSessions,
    setDataModal,
  ]);

  const openCashSessionDetail = useCallback(
    async (id: number) => {
      setCashSessionDetailLoading(true);
      try {
        const res = await requestGet(`/pos/cash/sessions/${id}`, {
          silent: true,
        });
        setCashSessionDetail(res?.data?.data || null);
      } catch {
        setCashSessionDetail(null);
        setDataModal({
          isOpen: true,
          title: "No se cargó la sesión",
          content: "No se pudo cargar el detalle de la sesión.",
          type: "error",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
      } finally {
        setCashSessionDetailLoading(false);
      }
    },
    [requestGet, setDataModal],
  );

  const hasCashPayment = useMemo(
    () => payments.some((p) => p.method === "efectivo_sucursal"),
    [payments],
  );
  const productSearchGen = useRef(0);

  const runProductSearch = useCallback(
    async (q: string) => {
      if (!shouldSearchProducts(q)) {
        productSearchGen.current += 1;
        setHits([]);
        setSearching(false);
        return;
      }
      const gen = ++productSearchGen.current;
      setSearching(true);
      try {
        const res = await Promise.race([
          requestGet(
            `/pos/products/search?q=${encodeURIComponent(q.trim())}`,
            { silent: true },
          ),
          new Promise<never>((_, reject) => {
            setTimeout(() => reject(new Error("search_timeout")), 15000);
          }),
        ]);
        if (gen !== productSearchGen.current) return;
        const body = res?.data;
        const list = Array.isArray(body?.data)
          ? body.data
          : Array.isArray(body)
            ? body
            : [];
        setHits(list);
      } catch {
        if (gen !== productSearchGen.current) return;
        setHits([]);
      } finally {
        if (gen === productSearchGen.current) setSearching(false);
      }
    },
    [requestGet],
  );

  useEffect(() => {
    if (searchTimer.current) clearTimeout(searchTimer.current);
    searchTimer.current = setTimeout(() => {
      void runProductSearch(search);
    }, 280);
    return () => {
      if (searchTimer.current) clearTimeout(searchTimer.current);
    };
  }, [search, runProductSearch]);

  // Precio / stock / active del cron → hits visibles + líneas del carrito POS.
  useEffect(() => {
    const cronSocket = socketCron?.current;
    if (!cronSocket || !socketCronReady) return;

    const onCronUpdate = (payload: unknown) => {
      const updates = Array.isArray(payload) ? payload : [payload];
      if (!updates.length) return;

      const matchUpdate = (idProduct: number) =>
        updates.find(
          (u: any) => Number(u?.idProduct) === Number(idProduct),
        ) as
          | {
              idProduct: number;
              price?: number;
              stock?: number;
              active?: number;
              branches?: Record<string, number>;
            }
          | undefined;

      const patchStocksByBranch = (
        stocksByBranch: PosCartLine["stocksByBranch"] | undefined,
        branchMap: Record<string, number>,
      ) => {
        if (!stocksByBranch?.length) return stocksByBranch;
        return stocksByBranch.map((st) => {
          const keys = [st.name, st.label, st.city, String(st.branchId)]
            .filter(Boolean)
            .map((k) => String(k).toLowerCase());
          const matchKey = Object.keys(branchMap).find((bk) =>
            keys.some(
              (k) =>
                k === bk.toLowerCase() ||
                k.includes(bk.toLowerCase()) ||
                bk.toLowerCase().includes(k),
            ),
          );
          if (!matchKey) return st;
          return {
            ...st,
            stock: Math.max(0, Number(branchMap[matchKey]) || 0),
          };
        });
      };

      setHits((prev) => {
        if (!prev.length) return prev;
        let changed = false;
        const next = prev.map((hit) => {
          const update = matchUpdate(hit.idProduct);
          if (!update) return hit;
          changed = true;

          let stockGlobal =
            update.stock != null
              ? Math.max(0, Number(update.stock) || 0)
              : hit.stockGlobal;
          let stocksByBranch = hit.stocksByBranch;

          if (update.branches && Object.keys(update.branches).length > 0) {
            const branchMap = update.branches;
            if (hit.stocksByBranch?.length) {
              stocksByBranch = patchStocksByBranch(
                hit.stocksByBranch,
                branchMap,
              );
              stockGlobal = (stocksByBranch ?? []).reduce(
                (sum, st) => sum + Math.max(0, Number(st.stock) || 0),
                0,
              );
            } else {
              stockGlobal = Object.values(branchMap).reduce(
                (sum, qty) => sum + Math.max(0, Number(qty) || 0),
                0,
              );
            }
          }

          const active =
            update.active != null ? Number(update.active) : undefined;
          const inStock =
            active != null
              ? active === 1 && stockGlobal > 0
              : stockGlobal > 0;

          const priceRaw =
            update.price != null ? Number(update.price) : undefined;

          return {
            ...hit,
            price:
              priceRaw != null && Number.isFinite(priceRaw)
                ? priceRaw
                : hit.price,
            stockGlobal,
            stocksByBranch,
            inStock,
          };
        });
        return changed ? next : prev;
      });

      setCart((prev) => {
        if (!prev.length) return prev;
        let changed = false;
        const next = prev.map((line) => {
          if (line.isManual) return line;
          const update = matchUpdate(line.productId);
          if (!update) return line;
          changed = true;

          let stocksByBranch = line.stocksByBranch;
          let stockBranch = line.stockBranch;

          if (update.branches && Object.keys(update.branches).length > 0) {
            stocksByBranch =
              patchStocksByBranch(line.stocksByBranch, update.branches) ??
              line.stocksByBranch;
            if (line.branchId != null && stocksByBranch?.length) {
              const st = stocksByBranch.find(
                (s) => Number(s.branchId) === Number(line.branchId),
              );
              if (st) stockBranch = Math.max(0, Number(st.stock) || 0);
            } else if (update.stock != null) {
              stockBranch = Math.max(0, Number(update.stock) || 0);
            }
          } else if (update.stock != null) {
            stockBranch = Math.max(0, Number(update.stock) || 0);
          }

          const priceRaw =
            update.price != null ? Number(update.price) : undefined;

          const quantity =
            !line.folioPriceLocked &&
            stockBranch > 0 &&
            line.quantity > stockBranch
              ? stockBranch
              : line.quantity;
          const nextPrice =
            priceRaw != null && Number.isFinite(priceRaw)
              ? roundMoney(priceRaw)
              : null;

          return {
            ...line,
            unitPrice:
              line.quotePriceLocked || line.folioPriceLocked || nextPrice == null
                ? line.unitPrice
                : nextPrice,
            catalogUnitPrice:
              line.quotePriceLocked && nextPrice != null
                ? nextPrice
                : line.catalogUnitPrice,
            catalogInactive:
              update.active == null
                ? line.catalogInactive
                : Number(update.active) !== 1,
            stocksByBranch,
            stockBranch,
            quantity,
            serials:
              quantity < line.serials.length
                ? line.serials.slice(0, quantity)
                : line.serials,
          };
        });
        return changed ? next : prev;
      });
    };

    cronSocket.on("updatedStockCron", onCronUpdate);
    return () => {
      cronSocket.off("updatedStockCron", onCronUpdate);
    };
  }, [socketCron, socketCronReady]);

  const addProduct = useCallback(
    (product: PosProductHit, chosenBranchId?: number | null) => {
      if (linkedPosFolio) {
        setDataModal({
          isOpen: true,
          title: "Folio vinculado",
          content: `Esta venta ya trae los productos del folio ${linkedPosFolio}. No se pueden agregar más desde el catálogo. Captura las series y cobra. Si necesitas armar otra venta, pulsa «Quitar folio»: se borra lo importado.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }

      const tracksStock = true;

      // Validación interna: no se puede forzar agregar sin stock (UI deshabilitada ≠ bypass).
      if (tracksStock && isPosProductOutOfStock(product)) {
        setDataModal({
          isOpen: true,
          title: "Sin stock",
          content: `«${product.name}» no tiene existencia disponible. No se puede agregar al carrito.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }

      const stocks = product.stocksByBranch || [];
      const needsBranch = stocks.length > 0;
      let branchIdLine: number | null =
        chosenBranchId ??
        product.suggestedBranchId ??
        stocks.find((st) => st.stock > 0)?.branchId ??
        stocks[0]?.branchId ??
        null;

      if (needsBranch) {
        if (branchIdLine == null) {
          setDataModal({
            isOpen: true,
            title: "Elige bodega",
            content: `«${product.name}» requiere elegir bodega (${product.providerName || "proveedor"}).`,
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return;
        }
        if (tracksStock) {
          const stockRow = stocks.find((st) => st.branchId === branchIdLine);
          const available = stockRow?.stock ?? 0;
          if (available <= 0) {
            setDataModal({
              isOpen: true,
              title: "Sin stock",
              content: `«${product.name}» no tiene existencia en ${stockRow?.label || "esa bodega"}.`,
              type: "warning",
              showActions: true,
              onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
              onConfirm: async () =>
                setDataModal((p) => ({ ...p, isOpen: false })),
            });
            return;
          }
        }
      } else if (tracksStock && product.stockGlobal <= 0) {
        setDataModal({
          isOpen: true,
          title: "Sin stock",
          content: `«${product.name}» no tiene existencia global.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }

      const branchMeta = stocks.find((st) => st.branchId === branchIdLine);
      const stockCap = tracksStock
        ? needsBranch
          ? branchMeta?.stock ?? 0
          : product.stockGlobal
        : 999999;
      const lineKey = `p-${product.idProduct}-b-${branchIdLine ?? "g"}`;

      setCart((prev) => {
        const existing = prev.find((l) => l.key === lineKey);
        if (existing) {
          const nextQty = existing.quantity + 1;
          if (tracksStock && nextQty > stockCap) {
            setDataModal({
              isOpen: true,
              title: "Stock insuficiente",
              content: `Solo hay ${stockCap} unidad(es) en ${branchMeta?.label || "inventario"}.`,
              type: "warning",
              showActions: true,
              onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
              onConfirm: async () =>
                setDataModal((p) => ({ ...p, isOpen: false })),
            });
            return prev;
          }
          return prev.map((l) =>
            l.key === lineKey
              ? {
                  ...l,
                  quantity: nextQty,
                  stockBranch: stockCap,
                  serials: [
                    ...l.serials,
                    ...Array(Math.max(0, nextQty - l.serials.length)).fill(""),
                  ].slice(0, nextQty),
                }
              : l,
          );
        }
        return [
          ...prev,
          {
            key: lineKey,
            productId: product.idProduct,
            name: product.name,
            sku: product.sku,
            upc: product.upc,
            unitPrice: product.price,
            quantity: 1,
            discountPct: 0,
            branchId: branchIdLine,
            branchLabel: branchMeta
              ? formatPosBranchUiLabel({
                  name: branchMeta.name,
                  label: branchMeta.label,
                  city: branchMeta.city,
                })
              : Number(product.providerId) === 1
                ? "PCinBOX-León"
                : null,
            stockBranch: stockCap,
            stocksByBranch: stocks,
            imageUrl: firstImage(product.image_url),
            requiresSerial: Boolean(product.requiresSerial),
            warrantyMonths:
              Number(product.providerId) === 2 ||
              (Number(product.providerId) === 1 && Boolean(product.isPC))
                ? 12
                : product.warrantyMonths ?? null,
            warrantyMode:
              Number(product.providerId) === 2 ||
              (Number(product.providerId) === 1 && Boolean(product.isPC))
                ? "months"
                : product.warrantyMode ?? null,
            warrantyUnit: "months" as const,
            isPC: Boolean(product.isPC),
            serials: [""],
            isManual: false,
            providerId: product.providerId ?? null,
          },
        ];
      });
      setSearch("");
      setHits([]);
      searchRef.current?.focus();
    },
    [linkedPosFolio, setDataModal],
  );

  const addManualLine = useCallback(
    (input: {
      name: string;
      unitPrice: number;
      quantity?: number;
      upc?: string;
      sku?: string;
      warrantyMode?: string | null;
      warrantyMonths?: number | null;
      warrantyUnit?: "months" | "years" | null;
      serials?: string[];
      manualKind?: "product" | "service";
      serviceIntake?: PosServiceIntake | null;
    }) => {
      if (linkedPosFolio) {
        setDataModal({
          isOpen: true,
          title: "Folio vinculado",
          content: `Esta venta ya trae los productos del folio ${linkedPosFolio}. No se puede agregar un producto o servicio sin catálogo. Captura las series y cobra. Si necesitas armar otra venta, pulsa «Quitar folio»: se borra lo importado.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }

      const manualKind =
        input.manualKind === "service" ? "service" : "product";
      const name = String(input.name || "").trim();
      const unitPrice = Number(input.unitPrice);
      const quantity = Math.max(1, Math.round(Number(input.quantity) || 1));
      if (name.length < 2) {
        setDataModal({
          isOpen: true,
          title: "Nombre requerido",
          content:
            manualKind === "service"
              ? "Escribe el nombre del servicio (mín. 2 caracteres)."
              : "Escribe el nombre del producto manual (mín. 2 caracteres).",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }
      if (!Number.isFinite(unitPrice) || unitPrice <= 0) {
        setDataModal({
          isOpen: true,
          title: "Precio requerido",
          content:
            manualKind === "service"
              ? "Captura el precio unitario del servicio (debe ser mayor a 0)."
              : "Captura el precio unitario del producto (debe ser mayor a 0).",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }
      if (!Number.isFinite(quantity) || quantity < 1) {
        setDataModal({
          isOpen: true,
          title: "Cantidad inválida",
          content: "La cantidad debe ser al menos 1.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }
      const warrantyMode = String(input.warrantyMode || "").trim();
      if (!warrantyMode) {
        setDataModal({
          isOpen: true,
          title: "Garantía requerida",
          content:
            "Elige la garantía (meses, años, no aplica o centro de servicio).",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }
      let warrantyMonths: number | null = null;
      let warrantyUnit: "months" | "years" | null = null;
      if (warrantyMode === "months") {
        const n = Number(input.warrantyMonths);
        if (!Number.isFinite(n) || n <= 0) {
          setDataModal({
            isOpen: true,
            title: "Garantía requerida",
            content: "Indica la duración de la garantía.",
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return false;
        }
        warrantyMonths = Math.round(n);
        warrantyUnit =
          input.warrantyUnit === "years" ? "years" : "months";
      } else if (
        warrantyMode !== "none" &&
        warrantyMode !== "service_center"
      ) {
        setDataModal({
          isOpen: true,
          title: "Garantía inválida",
          content: "Elige una opción de garantía válida.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return false;
      }
      let serviceIntake: PosServiceIntake | null = null;
      if (manualKind === "service") {
        const intake = input.serviceIntake;
        const equipment = Array.isArray(intake?.equipment)
          ? intake!.equipment
              .map((row) => ({
                quantity: Math.max(
                  1,
                  Math.round(Number(row.quantity) || 1),
                ),
                description: String(row.description || "").trim(),
                serialNumber: String(row.serialNumber || "").trim(),
                physicalCondition: String(row.physicalCondition || "").trim(),
              }))
              .filter((row) => row.description.length > 0)
          : [];
        const failure = String(
          intake?.failureOrRequestedService || "",
        ).trim();
        if (equipment.length < 1) {
          setDataModal({
            isOpen: true,
            title: "Datos del equipo",
            content:
              "Agrega al menos un equipo/componente con descripción en la tabla.",
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return false;
        }
        if (
          equipment.some((row) => row.physicalCondition.length < 1)
        ) {
          setDataModal({
            isOpen: true,
            title: "Estado físico",
            content:
              "Indica el estado físico de cada equipo (si eliges Otro, escribe el detalle).",
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return false;
        }
        if (failure.length < 2) {
          setDataModal({
            isOpen: true,
            title: "Falla o servicio",
            content: "Describe la falla o el servicio solicitado.",
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return false;
        }
        serviceIntake = {
          serviceType: String(intake?.serviceType || name).trim() || name,
          equipment,
          failureOrRequestedService: failure.slice(0, 4000),
          technicalObservationsOnReceipt: String(
            intake?.technicalObservationsOnReceipt || "",
          )
            .trim()
            .slice(0, 4000),
        };
      }
      const serialsRaw =
        manualKind === "service"
          ? []
          : Array.isArray(input.serials)
            ? input.serials
            : [];
      const serials = [
        ...serialsRaw.map((s) => String(s || "")),
        ...Array(Math.max(0, quantity - serialsRaw.length)).fill(""),
      ].slice(0, quantity);
      const lineKey = `manual-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      setCart((prev) => [
        ...prev,
        {
          key: lineKey,
          productId: 0,
          name,
          sku:
            manualKind === "service"
              ? null
              : String(input.sku || "").trim() || null,
          upc:
            manualKind === "service"
              ? null
              : String(input.upc || "").trim() || null,
          unitPrice: roundMoney(unitPrice),
          quantity,
          discountPct: 0,
          branchId: null,
          branchLabel:
            manualKind === "service" ? "Servicio adicional" : "Captura manual",
          stockBranch: 999999,
          stocksByBranch: [],
          imageUrl: null,
          requiresSerial: false,
          warrantyMode:
            warrantyMode === "none" || warrantyMode === "service_center"
              ? warrantyMode
              : "months",
          warrantyMonths,
          warrantyUnit,
          serials,
          isManual: true,
          manualKind,
          serviceIntake,
        },
      ]);
      return true;
    },
    [linkedPosFolio, setDataModal],
  );

  const updateLine = useCallback(
    (lineKey: string, patch: Partial<PosCartLine>) => {
      setCart((prev) =>
        prev.map((l) => {
          if (l.key !== lineKey) return l;
          const safePatch =
            l.isManual && !l.quotePriceLocked
              ? patch
              : (() => {
                  const { unitPrice: _ignoredPrice, ...rest } = patch;
                  return rest;
                })();
          const next = { ...l, ...safePatch };
          if (!Number.isFinite(next.quantity) || next.quantity < 1) {
            next.quantity = 1;
          }
          if (
            !next.isManual &&
            !next.folioPriceLocked &&
            next.stockBranch > 0 &&
            next.quantity > next.stockBranch
          ) {
            next.quantity = next.stockBranch;
          }
          if (next.isManual && "unitPrice" in safePatch) {
            const p = Number(next.unitPrice);
            if (!Number.isFinite(p) || p <= 0) {
              next.unitPrice = l.unitPrice; // no permitir 0 / vacío en captura manual
            } else {
              next.unitPrice = roundMoney(p);
            }
          } else if (next.isManual && Number.isFinite(Number(next.unitPrice))) {
            next.unitPrice = roundMoney(Math.max(0, Number(next.unitPrice)));
          }
          next.discountPct = 0;
          if (next.serials.length < next.quantity) {
            next.serials = [
              ...next.serials,
              ...Array(next.quantity - next.serials.length).fill(""),
            ];
          } else if (next.serials.length > next.quantity) {
            next.serials = next.serials.slice(0, next.quantity);
          }
          return next;
        }),
      );
    },
    [],
  );

  const setLineSerial = useCallback(
    (lineKey: string, index: number, value: string) => {
      setCart((prev) =>
        prev.map((l) => {
          if (l.key !== lineKey) return l;
          const serials = [...l.serials];
          serials[index] = value;
          return { ...l, serials };
        }),
      );
    },
    [],
  );

  const removeLine = useCallback((lineKey: string) => {
    setCart((prev) => prev.filter((l) => l.key !== lineKey));
  }, []);

  const clearCart = useCallback(() => {
    setCart([]);
    setCartSearch("");
    setCartSearchDebounced("");
    setCartPage(1);
    setPayments([]);
    setCustomerName("");
    setGuestEmail("");
    setPhoneLada("+52");
    setGuestPhone("");
    setNotes("");
    setRequiredFactura(false);
    setHomeDelivery(false);
    setDeliveryAddresses([]);
    setDeliveryEditor(null);
    setDeliveryErrors({});
    setQuoteInput("");
    setLinkedQuoteNumber(null);
    setQuotePageAlert(null);
    setSaleInput("");
    setLinkedPosFolio(null);
    setReservationInput("");
    setLinkedReservationRef(null);
    setReservationPageAlert(null);
    setCustomerUserId(null);
    setSalePageAlert(null);
    setManualCapture(null);
    chargeIdempotencyKeyRef.current = null;
    // Solo limpia la venta en curso; conserva pestaña, caja, series y última venta.
    const next: PosDraftV2 = {
      v: 2,
      tab,
      search,
      cartSearch: "",
      cartPage: 1,
      cart: [],
      customerName: "",
      guestEmail: "",
      phoneLada: "+52",
      guestPhone: "",
      payments: [],
      notes: "",
      requiredFactura: false,
      homeDelivery: false,
      deliveryAddresses: [],
      deliveryEditor: null,
      quoteInput: "",
      linkedQuoteNumber: null,
      saleInput: "",
      linkedPosFolio: null,
      reservationInput: "",
      linkedReservationRef: null,
      customerUserId: null,
      manualCapture: null,
      cashForms: {
        openingFloat,
        closingCounted,
        differenceReason,
        cashMoveAmount,
        cashMoveReason,
        cashNotes,
      },
      serialForms: {
        serialQuery,
        rmaNotes,
        newSerialProductId,
        newSerialNumber,
      },
      lastSale,
      ticketOpen: false,
      detailSaleId: detailSale?.idPosSale ?? null,
      warrantyDetailId: warrantyDetail?.idPosSale ?? null,
      cancelReason,
      inventoryReason,
    };
    draftSnapshotRef.current = next;
    writePosDraft(next);
  }, [
    tab,
    search,
    openingFloat,
    closingCounted,
    differenceReason,
    cashMoveAmount,
    cashMoveReason,
    cashNotes,
    serialQuery,
    rmaNotes,
    newSerialProductId,
    newSerialNumber,
    lastSale,
    detailSale,
    warrantyDetail,
    cancelReason,
    inventoryReason,
  ]);

  // Debounce búsqueda del carrito (no filtrar en cada tecla).
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setCartSearchDebounced(cartSearch.trim());
    }, CART_SEARCH_DEBOUNCE_MS);
    return () => window.clearTimeout(timer);
  }, [cartSearch]);

  useEffect(() => {
    setCartPage(1);
  }, [cartSearchDebounced]);

  const cartFiltered = useMemo(() => {
    const q = cartSearchDebounced.toLowerCase();
    if (!q) return cart;
    return cart.filter((line) => {
      const haystack = [
        line.name,
        line.sku,
        line.upc,
        line.branchLabel,
        ...(line.serials || []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [cart, cartSearchDebounced]);

  const cartFilteredTotal = cartFiltered.length;
  const cartTotalPages =
    cartFilteredTotal > 0
      ? Math.ceil(cartFilteredTotal / CART_PAGE_SIZE)
      : 0;

  useEffect(() => {
    if (cartTotalPages <= 0) {
      setCartPage(1);
      return;
    }
    setCartPage((p) => (p > cartTotalPages ? cartTotalPages : p < 1 ? 1 : p));
  }, [cartTotalPages]);

  const cartPageItems = useMemo(() => {
    if (cartFilteredTotal === 0) return [];
    const page = Math.min(Math.max(cartPage, 1), Math.max(cartTotalPages, 1));
    const start = (page - 1) * CART_PAGE_SIZE;
    return cartFiltered.slice(start, start + CART_PAGE_SIZE);
  }, [cartFiltered, cartFilteredTotal, cartPage, cartTotalPages]);

  const goCartPage = useCallback((page: number) => {
    setCartPage(Math.max(1, page));
  }, []);

  const requestClearCart = useCallback(() => {
    if (cart.length === 0) return;
    setDataModal({
      isOpen: true,
      title: "Advertencia: eliminar carrito",
      content:
        "¿Estás seguro de eliminar todo el carrito? Se quitarán productos, servicios, formas de pago y datos del cliente de esta venta. Esta acción no se puede deshacer.",
      type: "warning",
      showActions: true,
      confirmLabel: "Sí, vaciar carrito",
      cancelLabel: "Cancelar",
      onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
      onConfirm: async () => {
        setDataModal((p) => ({ ...p, isOpen: false }));
        clearCart();
      },
    });
  }, [cart.length, clearCart, setDataModal]);

  const showQuoteFeedback = useCallback(
    (opts: {
      type: "error" | "warning" | "success";
      title: string;
      message: string;
      sections?: Array<{ title: string; items: string[] }>;
    }) => {
      // Solo alert de página (sin modal) para errores/avisos de cotización.
      setQuotePageAlert({
        type: opts.type,
        title: opts.title,
        message: opts.message,
        sections: opts.sections?.filter((s) => s.items.length > 0),
      });
    },
    [],
  );

  const applyQuoteCustomer = useCallback(
    (customer?: QuoteCustomer) => {
      if (customer?.name && !customerName.trim()) {
        setCustomerName(customer.name);
      }
      if (customer?.email && !guestEmail.trim()) {
        setGuestEmail(customer.email);
      }
      if (customer?.phone && !guestPhone.trim()) {
        const rawPhone = String(customer.phone).trim();
        const plusMatch = rawPhone.match(/^(\+\d{1,3})\s*(\d{7,15})$/);
        if (plusMatch) {
          const lada = plusMatch[1];
          const digits = plusMatch[2];
          if ((POS_PHONE_LADAS as readonly string[]).includes(lada)) {
            setPhoneLada(lada);
          }
          setGuestPhone(digits.slice(-10));
        } else {
          const digits = rawPhone.replace(/\D/g, "");
          if (digits.length >= 10) {
            setGuestPhone(digits.slice(-10));
          }
        }
      }
    },
    [customerName, guestEmail, guestPhone],
  );

  const applyQuoteToCart = useCallback(
    (
      payload: QuoteImportPayload,
      priceChoices: Record<number, QuotePriceChoice> = {},
      extras: QuoteUnavailableResolved[] = [],
      unavailable: QuoteUnavailableItem[] = [],
    ) => {
      // Fusionar: conservar lo ya capturado; la cotización suma líneas/cantidades.
      const hadCart = cart.length > 0;
      const plan = planQuoteImport(payload, cart, priceChoices);
      const stamp = Date.now();
      const extraLines = extras.map((line, idx) =>
        unavailableToCartLine(
          line,
          `manual-quote-${line.item.idProduct}-${stamp}-${idx}`,
        ),
      );
      const addedKeys = new Set(extras.map((line) => line.item.key));
      const notAdded = unavailable.filter((it) => !addedKeys.has(it.key));
      const extraUnits = extras.reduce((sum, line) => sum + line.item.quantity, 0);
      const quotedLines = (payload.manualItems || []).map((item, index) =>
        item.manualKind === "service" && item.service
          ? quotedServiceLine({
              key: `quote-service-${stamp}-${index}`,
              name: item.name,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              service: item.service,
            })
          : quotedCaptureLine({
              key: `quote-manual-${stamp}-${index}`,
              name: item.name,
              upc: item.upc || null,
              quantity: item.quantity,
              unitPrice: item.unitPrice,
              branchLabel: "Captura manual",
            }),
      );
      const equipos = Math.min(
        999,
        Math.max(1, Math.round(Number(payload.equipmentCount) || 1)),
      );
      if (payload.assembly && payload.assembly.unitPrice > 0) {
        const assemblyQty = Math.max(
          equipos,
          Math.round(Number(payload.assembly.quantity) || 1),
        );
        quotedLines.push(
          quotedCaptureLine({
            key: `quote-assembly-${stamp}`,
            name: "Servicio de ensamble",
            upc: null,
            quantity: assemblyQty,
            unitPrice: payload.assembly.unitPrice,
            branchLabel: "Servicio de ensamble",
          }),
        );
      }
      const quotedUnits = quotedLines.reduce((sum, line) => sum + line.quantity, 0);

      const sections = [
        {
          title: "Agregados como captura manual (no descuentan inventario)",
          items: extras.map(
            ({ item }) =>
              `${item.name} × ${item.quantity} (${
                item.reason === "inactive" ? "inactivo" : "sin stock"
              })`,
          ),
        },
        {
          title: "No agregados (inactivos o sin stock)",
          items: notAdded.map(
            (it) =>
              `${it.name} — ${
                it.reason === "inactive" ? "Inactivo" : it.reasonDetail || "Sin stock"
              }`,
          ),
        },
        {
          title: "Cantidad ajustada por stock",
          items: plan.adjustedStock,
        },
        {
          title: "Otros avisos",
          items: plan.otherWarnings,
        },
      ].filter((s) => s.items.length > 0);

      const lines = plan.touchedLines + extraLines.length + quotedLines.length;
      const units = plan.importedUnits + extraUnits + quotedUnits;
      const skippedCount =
        notAdded.length + (payload.missingProductIds?.length || 0);

      const incomingDeliveries = payload.deliveries || [];
      if (
        incomingDeliveries.length > 0 &&
        deliveryAddresses.length + incomingDeliveries.length > MAX_POS_DELIVERIES
      ) {
        showQuoteFeedback({
          type: "warning",
          title: "No caben los envíos",
          message: `Esta cotización trae ${incomingDeliveries.length} domicilio(s) y el punto de venta ya tiene ${deliveryAddresses.length}. El máximo es ${MAX_POS_DELIVERIES}. Quita domicilios y vuelve a importar, para que el total coincida.`,
        });
        return;
      }

      if (lines === 0) {
        showQuoteFeedback({
          type: "warning",
          title: "Nada importado de la cotización",
          message: hadCart
            ? "No se agregó nada de la cotización al carrito (inactivos, sin stock o sin cupo extra). Se conservó lo que ya tenías."
            : "Ningún producto de la cotización pudo importarse (inactivos, sin stock o fuera de catálogo).",
          sections,
        });
        return;
      }

      setCart([...plan.nextCart, ...extraLines, ...quotedLines]);
      if (incomingDeliveries.length > 0) {
        const forms = incomingDeliveries.map((row) =>
          normalizePosDeliveryForm({
            ...row,
            noInt: row.noInt || "",
            shippingCost: String(row.shippingCost),
          }),
        );
        setHomeDelivery(true);
        setDeliveryAddresses((prev) =>
          prev.length + forms.length > MAX_POS_DELIVERIES ? prev : [...prev, ...forms],
        );
        setDeliveryEditor(null);
        setDeliveryErrors({});
      }
      const quoteComments = String(payload.comments || "").trim().slice(0, 500);
      let notesImported = false;
      if (quoteComments) {
        const current = String(notes || "").trim();
        if (!current) {
          setNotes(quoteComments.slice(0, 2000));
          notesImported = true;
        } else if (!current.includes(quoteComments)) {
          setNotes(`${current}\n\n${quoteComments}`.slice(0, 2000));
          notesImported = true;
        }
      }
      setLinkedQuoteNumber(payload.quoteNumber);
      setQuoteInput(payload.quoteNumber);
      applyQuoteCustomer(payload.customer);

      const hasSkips =
        skippedCount > 0 ||
        plan.adjustedStock.length > 0 ||
        plan.otherWarnings.length > 0;
      const verb = hadCart ? "Se fusionaron" : "Se importaron";
      const manualNote = [
        extraLines.length
          ? `${extraLines.length} entraron como captura manual`
          : "",
        quotedLines.length
          ? `${quotedLines.length} de la cotización (sin catálogo, servicios o ensamble)`
          : "",
        (payload.equipmentCount || 1) > 1
          ? `cantidades de ${payload.equipmentCount} equipos`
          : "",
        incomingDeliveries.length
          ? `${incomingDeliveries.length} envío(s) con su costo`
          : "",
        notesImported ? "comentarios en notas de venta" : "",
      ]
        .filter(Boolean)
        .join(". ");
      const manualSuffix = manualNote ? ` ${manualNote}.` : "";
      showQuoteFeedback({
        type: hasSkips ? "warning" : "success",
        title: hadCart
          ? "Cotización fusionada con el carrito"
          : "Cotización cargada",
        message: hasSkips
          ? `${verb} ${lines} línea(s) de ${payload.quoteNumber} (+${units} uds.).${manualSuffix} ${skippedCount > 0 ? `${skippedCount} no importado(s)` : "Hay avisos"}${plan.adjustedStock.length ? `; ${plan.adjustedStock.length} con cantidad ajustada` : ""}. Detalle abajo:`
          : `${verb} ${lines} línea(s) de la cotización ${payload.quoteNumber} (+${units} uds.).${manualSuffix}`,
        sections,
      });
    },
    [applyQuoteCustomer, cart, deliveryAddresses.length, notes, showQuoteFeedback],
  );

  const latestCartRef = useRef(cart);
  const applyQuoteToCartRef = useRef(applyQuoteToCart);
  useEffect(() => {
    latestCartRef.current = cart;
    applyQuoteToCartRef.current = applyQuoteToCart;
  }, [cart, applyQuoteToCart]);
  const openQuotePriceModalRef = useRef<
    (data: QuoteImportPayload, notice?: string) => void
  >(() => {});

  const fetchFreshQuote = useCallback(
    async (quoteNumber: string): Promise<QuoteImportPayload | null> => {
      try {
        const res = await requestGetRef.current(
          `/pos/quotes/${encodeURIComponent(quoteNumber)}`,
          { silent: true },
        );
        const fresh = res?.data?.data;
        return fresh?.quoteNumber && Array.isArray(fresh.items) ? fresh : null;
      } catch {
        return null;
      }
    },
    [],
  );

  const openQuotePriceModal = useCallback(
    (data: QuoteImportPayload, notice?: string) => {
      const cart = latestCartRef.current;
      const unavailable = planQuoteImport(data, cart, {}).unavailable;
      const noStockIds = new Set(
        unavailable
          .filter((it) => it.reason === "noStock")
          .map((it) => it.idProduct),
      );
      const priceItems = (data.items || [])
        .filter((it) => !noStockIds.has(it.idProduct))
        .map((it) => ({
          idProduct: it.idProduct,
          name: it.name,
          quantity: Math.max(1, Math.round(Number(it.quantity) || 1)),
          price: Number(it.price) || 0,
          quoteUnitPrice:
            it.quoteUnitPrice != null && Number.isFinite(Number(it.quoteUnitPrice))
              ? Number(it.quoteUnitPrice)
              : null,
        }));

      if (priceItems.length === 0 && unavailable.length === 0) {
        if (notice) setDataModal((p) => ({ ...p, isOpen: false, loading: false }));
        applyQuoteToCartRef.current(data, {});
        return;
      }

      const openedKey = quoteFreshnessKey(data, cart);
      const bodyKey = Date.now();
      const stateRef: { current: QuoteImportPriceState } = {
        current: {
          choices: defaultQuotePriceChoices(priceItems),
          unavailable: defaultUnavailableState(unavailable),
        },
      };
      const onStateChange = (next: QuoteImportPriceState) => {
        stateRef.current = next;
      };
      const renderBody = (errors: string[] = []) => (
        <QuoteImportPriceBody
          key={bodyKey}
          items={priceItems}
          unavailable={unavailable}
          errors={errors}
          notice={notice}
          onChange={onStateChange}
        />
      );

      setDataModal({
        isOpen: true,
        title: "Precios de la cotización",
        type: "info",
        showActions: true,
        confirmLabel: "Importar",
        cancelLabel: "Cancelar",
        maxWidth: "820px",
        content: renderBody(),
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => {
          const { lines, errors } = resolveQuoteUnavailable(
            unavailable,
            stateRef.current.unavailable,
          );
          if (errors.length) {
            setDataModal((p) => ({ ...p, content: renderBody(errors) }));
            return;
          }
          setDataModal((p) => ({ ...p, loading: true }));
          const fresh = await fetchFreshQuote(data.quoteNumber);
          if (
            fresh &&
            quoteFreshnessKey(fresh, latestCartRef.current) !== openedKey
          ) {
            openQuotePriceModalRef.current(
              fresh,
              "Mientras revisabas cambiaron precios, existencias o productos activos de esta cotización. Ya ves los datos actualizados: revisa tus elecciones y vuelve a pulsar «Importar».",
            );
            return;
          }
          setDataModal((p) => ({ ...p, isOpen: false, loading: false }));
          applyQuoteToCartRef.current(
            fresh ?? data,
            stateRef.current.choices,
            lines,
            unavailable,
          );
        },
      });
    },
    [fetchFreshQuote, setDataModal],
  );
  useEffect(() => {
    openQuotePriceModalRef.current = openQuotePriceModal;
  }, [openQuotePriceModal]);

  const loadQuote = useCallback(async (rawOverride?: string) => {
    const raw = String(rawOverride ?? quoteInput)
      .trim()
      .replace(/^#/, "")
      .toUpperCase();
    if (!raw) {
      showQuoteFeedback({
        type: "warning",
        title: "Cotización",
        message: "Ingresa el número de cotización.",
      });
      return;
    }

    if (linkedPosFolio || linkedReservationRef) {
      setDataModal({
        isOpen: true,
        title: linkedReservationRef
          ? "Hay una reserva vinculada"
          : "Hay un folio POS vinculado",
        content: linkedReservationRef
          ? `Esta venta ya tiene la reserva ${linkedReservationRef}. No se puede cargar una cotización encima. Pulsa «Quitar reserva» y luego importa la cotización.`
          : `Esta venta ya tiene cargado el folio ${linkedPosFolio}. No se puede agregar una cotización encima. Si quieres usar una cotización, pulsa «Quitar folio»: se borran los productos, el cliente y los pagos de esa importación. Luego carga la cotización.`,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (linkedQuoteNumber) {
      const sameQuote = linkedQuoteNumber === raw;
      showQuoteFeedback({
        type: "warning",
        title: sameQuote
          ? "Cotización ya importada"
          : "Ya hay una cotización vinculada",
        message: sameQuote
          ? `La cotización ${linkedQuoteNumber} ya está vinculada a esta venta. No se puede volver a importar ni fusionar. Desvinculala si quieres cargar otra (o la misma de nuevo). Sí puedes agregar más productos del catálogo o captura sin catálogo.`
          : `Solo se puede vincular una cotización por venta. Ahora está vinculada ${linkedQuoteNumber}. Desvinculala para cargar otra. Sí puedes agregar más productos del catálogo o captura sin catálogo.`,
      });
      return;
    }

    const runFetch = async () => {
      setQuoteLoading(true);
      setQuotePageAlert(null);
      try {
        const res = await requestGet(
          `/pos/quotes/${encodeURIComponent(raw)}`,
          { silent: true },
        );
        const data = res?.data?.data;
        const incoming = Array.isArray(data?.deliveries) ? data.deliveries.length : 0;
        if (
          incoming > 0 &&
          deliveryAddresses.length + incoming > MAX_POS_DELIVERIES
        ) {
          showQuoteFeedback({
            type: "warning",
            title: "No caben los envíos",
            message: `Esta cotización trae ${incoming} domicilio(s) y el punto de venta ya tiene ${deliveryAddresses.length}. El máximo es ${MAX_POS_DELIVERIES}. Quita domicilios y vuelve a importar, para que el total coincida.`,
          });
          return;
        }
        if (!data?.quoteNumber || !Array.isArray(data.items)) {
          showQuoteFeedback({
            type: "error",
            title: "No se pudo cargar",
            message:
              res?.data?.message ||
              "No se pudo cargar la cotización. Verifica el número o pide una cotización nueva (vigencia 10 días).",
          });
          return;
        }
        openQuotePriceModal(data);
      } catch (e: any) {
        const code = String(e?.response?.data?.code || "");
        const apiMessage = String(e?.response?.data?.message || "").trim();
        const isExpired =
          code === "QUOTE_EXPIRED" || e?.response?.status === 410;
        const isMissing =
          code === "QUOTE_NOT_FOUND" || e?.response?.status === 404;
        showQuoteFeedback({
          type: "error",
          title: isExpired
            ? "Cotización vencida o eliminada"
            : isMissing
              ? "Cotización no disponible"
              : "No se pudo cargar",
          message:
            apiMessage ||
            (isExpired || isMissing
              ? "Los PDF de cotización se eliminan automáticamente a los 10 días desde su creación, por lo que ya no se pueden cargar sus productos al POS. Solicita una cotización nueva desde la tienda."
              : e?.message || "No se encontró la cotización."),
        });
      } finally {
        setQuoteLoading(false);
      }
    };

    if (cart.length > 0) {
      setDataModal({
        isOpen: true,
        title: "Fusionar con el carrito",
        content:
          "El carrito ya tiene productos. Se conservarán tal cual (precios y cantidades) y se agregarán los de la cotización. Si un producto ya está, solo se sumará cantidad (sin cambiar su precio). ¿Continuar?",
        type: "warning",
        showActions: true,
        confirmLabel: "Fusionar",
        cancelLabel: "Cancelar",
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => {
          setDataModal((p) => ({ ...p, isOpen: false }));
          await runFetch();
        },
      });
      return;
    }

    await runFetch();
  }, [
    cart.length,
    linkedQuoteNumber,
    linkedPosFolio,
    linkedReservationRef,
    openQuotePriceModal,
    quoteInput,
    requestGet,
    setDataModal,
    showQuoteFeedback,
    deliveryAddresses.length,
  ]);

  const clearLinkedQuote = useCallback(() => {
    setLinkedQuoteNumber(null);
    setCart((prev) =>
      prev.map((line) => {
        if (!line.quotePriceLocked) return line;
        const restored =
          line.catalogUnitPrice != null &&
          Number.isFinite(line.catalogUnitPrice)
            ? roundMoney(line.catalogUnitPrice)
            : line.unitPrice;
        return {
          ...line,
          unitPrice: restored,
          quotePriceLocked: false,
        };
      }),
    );
  }, []);

  const dismissQuotePageAlert = useCallback(() => {
    setQuotePageAlert(null);
  }, []);

  const showSaleFeedback = useCallback(
    (opts: {
      type: "error" | "warning" | "success";
      title: string;
      message: string;
      sections?: Array<{ title: string; items: string[] }>;
    }) => {
      setSalePageAlert({
        type: opts.type,
        title: opts.title,
        message: opts.message,
        sections: opts.sections?.filter((s) => s.items.length > 0),
      });
    },
    [],
  );

  const applyPosFolioToCart = useCallback(
    (payload: {
      folio: string;
      notes?: string | null;
      requiredFactura?: boolean;
      deliveryAddress?: unknown;
      deliveryAddresses?: unknown;
      customerName?: string | null;
      customerPhone?: string | null;
      customerUserId?: number | null;
      payments?: Array<{
        method?: string;
        amount?: number;
        reference?: string;
      }>;
      items: Array<
        PosProductHit & {
          isManual?: boolean;
          manualKind?: "product" | "service";
          quantity: number;
          unitPrice?: number | null;
          discountPct?: number;
          branchId?: number | null;
          serviceIntake?: PosServiceIntake | null;
          serials?: string[];
          inactive?: boolean;
          name: string;
        }
      >;
    }) => {
      const folioLabel = formatPosFolio(payload.folio);
      const nextCart: PosCartLine[] = [];
      const unidentified: string[] = [];

      for (const product of payload.items) {
        const quantity = Math.max(1, Math.round(Number(product.quantity) || 1));
        const catalogPrice = roundMoney(Number(product.price) || 0);
        const unitPrice =
          product.unitPrice != null && Number.isFinite(Number(product.unitPrice))
            ? roundMoney(Number(product.unitPrice))
            : catalogPrice;
        const discountPct = roundMoney(Number(product.discountPct) || 0);
        const importedSerials = (product.serials || [])
          .map((serial) => String(serial || "").trim())
          .filter(Boolean)
          .slice(0, quantity);
        while (importedSerials.length < quantity) importedSerials.push("");

        if (product.isManual) {
          const manualKind = product.manualKind === "service" ? "service" : "product";
          nextCart.push({
            key: `m-folio-${folioLabel}-${nextCart.length}`,
            productId: 0,
            name: product.name,
            sku: null,
            upc: manualKind === "service" ? null : product.upc,
            unitPrice,
            quantity,
            discountPct,
            branchId: null,
            branchLabel: null,
            stockBranch: 0,
            stocksByBranch: [],
            requiresSerial: false,
            warrantyMonths: product.warrantyMonths ?? null,
            warrantyMode: product.warrantyMode || "none",
            warrantyUnit: "months",
            serials: importedSerials,
            isManual: true,
            manualKind,
            serviceIntake:
              manualKind === "service" ? product.serviceIntake || null : null,
            providerId: null,
            folioPriceLocked: true,
          });
          continue;
        }

        const stocks = product.stocksByBranch || [];
        const catalogProductId = Number(
          product.idProduct ??
            (product as { productId?: number }).productId,
        );
        if (!Number.isSafeInteger(catalogProductId) || catalogProductId <= 0) {
          unidentified.push(product.name || "Producto sin nombre");
          continue;
        }
        const branchIdLine =
          product.branchId ??
          product.suggestedBranchId ??
          stocks[0]?.branchId ??
          null;
        const branchMeta = stocks.find((st) => st.branchId === branchIdLine);
        const stockCap = stocks.length
          ? branchMeta?.stock ?? 0
          : Number(product.stockGlobal) || 0;
        const fixedWarranty =
          Number(product.providerId) === 2 ||
          (Number(product.providerId) === 1 && Boolean(product.isPC));

        nextCart.push({
          key: `p-${catalogProductId}-b-${branchIdLine ?? "g"}-folio-${nextCart.length}`,
          productId: catalogProductId,
          name: product.name,
          sku: product.sku,
          upc: product.upc,
          unitPrice,
          quantity,
          discountPct,
          branchId: branchIdLine,
          branchLabel: branchMeta
            ? formatPosBranchUiLabel({
                name: branchMeta.name,
                label: branchMeta.label,
                city: branchMeta.city,
              })
            : Number(product.providerId) === 1
              ? "PCinBOX-León"
              : null,
          stockBranch: stockCap,
          stocksByBranch: stocks,
          imageUrl: firstImage(product.image_url),
          requiresSerial: Boolean(product.requiresSerial),
          warrantyMonths:
            product.warrantyMonths != null
              ? product.warrantyMonths
              : fixedWarranty
                ? 12
                : null,
          warrantyMode: product.warrantyMode
            ? product.warrantyMode
            : fixedWarranty
              ? "months"
              : null,
          warrantyUnit: "months",
          isPC: Boolean(product.isPC),
          serials: importedSerials,
          isManual: false,
          providerId: product.providerId ?? null,
          folioPriceLocked: true,
          catalogUnitPrice: catalogPrice,
        });
      }

      if (nextCart.length === 0) {
        showSaleFeedback({
          type: "warning",
          title: "El folio no dejó productos en el carrito",
          message: unidentified.length
            ? `El folio ${folioLabel} tiene líneas sin identificador de producto (${unidentified.join(", ")}). Pulsa «Quitar folio» e impórtalo otra vez. Si vuelve a pasar, reporta a soporte el folio ${folioLabel} y esos nombres.`
            : `La venta ${folioLabel} no tiene productos para cargar. Revisa el número en Historial del POS. Si la venta sí tiene productos y no aparecen, reporta a soporte el folio y la hora.`,
        });
        return;
      }

      const allowedMethods: PosPaymentMethod[] = [
        "efectivo_sucursal",
        "tarjeta_credito_sucursal",
        "tarjeta_debito_sucursal",
        "transferencia_bancaria",
        "otro",
      ];
      const importedPayments = (payload.payments || [])
        .map((payment, index) => {
          const rawMethod = String(payment.method || "otro");
          const method = (
            rawMethod === "tarjeta_sucursal"
              ? "tarjeta_credito_sucursal"
              : rawMethod === "openpay_link" || rawMethod === "mercadopago_link"
                ? "otro"
                : rawMethod
          ) as PosPaymentMethod;
          const safeMethod = allowedMethods.includes(method) ? method : "otro";
          const amount = roundMoney(Number(payment.amount) || 0);
          const reference = String(payment.reference || "").trim();
          const referenceText = (
            rawMethod === "mercadopago_link" &&
            !reference.toLowerCase().includes("mercado")
              ? `Mercado Pago${reference ? ` · ${reference}` : ""}`
              : rawMethod === "openpay_link" && !reference.toLowerCase().includes("openpay")
                ? `OpenPay${reference ? ` · ${reference}` : ""}`
              : reference
          ).slice(0, 255);
          return {
            id: `pay-folio-${folioLabel}-${index}`,
            method: safeMethod,
            amount: amount > 0 ? amount : null,
            reference:
              safeMethod === "otro" && referenceText.length < 2
                ? `Folio ${folioLabel}`
                : referenceText,
          };
        })
        .filter((payment) => payment.amount != null && payment.amount > 0);

      setCart(nextCart);
      setLinkedPosFolio(folioLabel);
      setSaleInput(folioLabel);
      setLinkedQuoteNumber(null);
      setLinkedReservationRef(null);
      setReservationInput("");
      setReservationPageAlert(null);
      setQuoteInput("");
      setQuotePageAlert(null);
      setCustomerUserId(
        payload.customerUserId && payload.customerUserId > 0
          ? payload.customerUserId
          : null,
      );
      setCustomerName(payload.customerName || "");
      setGuestEmail("");
      const phone = splitImportedPhone(String(payload.customerPhone || ""));
      if (phone) {
        setPhoneLada(phone.lada);
        setGuestPhone(phone.digits);
      } else {
        setPhoneLada("+52");
        setGuestPhone("");
      }
      setRequiredFactura(Boolean(payload.requiredFactura));
      const importedDeliveries = readPosDeliveryAddresses(
        payload.deliveryAddresses ?? payload.deliveryAddress,
      );
      setHomeDelivery(importedDeliveries.length > 0);
      setDeliveryAddresses(
        importedDeliveries.map((address) => normalizePosDeliveryForm(address)),
      );
      setDeliveryEditor(null);
      setDeliveryErrors({});
      setNotes(String(payload.notes || ""));
      setPayments(importedPayments);

      const serialLines = nextCart.filter(
        (line) => line.requiresSerial && !line.isManual,
      ).length;
      showSaleFeedback({
        type: unidentified.length ? "warning" : "success",
        title: unidentified.length
          ? "Folio cargado con líneas omitidas"
          : "Folio listo para capturar series",
        message: unidentified.length
          ? `Se cargó el folio ${folioLabel}, pero no se pudieron identificar: ${unidentified.join(", ")}. Quita el folio, impórtalo de nuevo y, si se repite, reporta a soporte el folio y esos nombres. En las líneas que sí entraron, captura la serie. El stock no se vuelve a descontar.`
          : `Se cargó el folio ${folioLabel} con sus productos, cliente, garantías y ${importedPayments.length} forma(s) de pago. Las series que ya tenía la venta vienen escritas${serialLines ? ` (${serialLines} producto(s) piden serie)` : ""}. El stock no se vuelve a descontar. Si recargas o cambias de página, esta venta se conserva en este navegador.`,
      });
    },
    [showSaleFeedback],
  );

  const applyReservationToCart = useCallback(
    (payload: {
      reference: string;
      service: string;
      deviceType: string;
      brand: string;
      model?: string;
      description: string;
      date?: string;
      time?: string;
      status?: string;
      cancelReason?: string;
      contactName?: string;
      contactEmail?: string;
      contactPhone?: string;
      customerUserId?: number | null;
      hasSession?: boolean;
      appointmentPassed?: boolean;
    }) => {
      const reference = String(payload.reference || "").trim().toUpperCase();
      const status = String(payload.status || "").toLowerCase();
      if (status === "cancelled") {
        const reason = String(payload.cancelReason || "").trim();
        const byClient = reason === "Cancelada por el cliente";
        setReservationPageAlert({
          type: "error",
          title: "Reserva cancelada",
          message: byClient
            ? `La reserva ${reference} fue cancelada por el cliente. No se importa al punto de venta.`
            : reason
              ? `La reserva ${reference} fue cancelada: ${reason}. No se importa al punto de venta.`
              : `La reserva ${reference} está cancelada. No se importa al punto de venta.`,
        });
        return;
      }
      const deviceLabel =
        String(payload.deviceType || "").toUpperCase() === "PC"
          ? "PC de escritorio"
          : String(payload.deviceType || "Equipo").trim() || "Equipo";
      const equipmentDescription = [deviceLabel, payload.brand, payload.model]
        .map((part) => String(part || "").trim())
        .filter(Boolean)
        .join(" ");
      const sessionLabel = payload.hasSession
        ? "Cliente con sesión iniciada"
        : "Reserva sin iniciar sesión";
      const serviceName = String(payload.service || "Servicio").trim();
      const failure = String(payload.description || "").trim();

      const line: PosCartLine = {
        key: `m-reserva-${reference}`,
        productId: 0,
        name: serviceName,
        sku: null,
        upc: null,
        unitPrice: 0,
        quantity: 1,
        discountPct: 0,
        branchId: null,
        branchLabel: "Servicio adicional",
        stockBranch: 999999,
        stocksByBranch: [],
        requiresSerial: false,
        warrantyMonths: null,
        warrantyMode: "none",
        warrantyUnit: null,
        serials: [""],
        isManual: true,
        manualKind: "service",
        serviceIntake: {
          serviceType: serviceName,
          equipment: [
            {
              quantity: 1,
              description: equipmentDescription || deviceLabel,
              serialNumber: "",
              physicalCondition: POS_PHYSICAL_CONDITION_PRESETS[0],
            },
          ],
          failureOrRequestedService: failure || serviceName,
          technicalObservationsOnReceipt: "",
        },
        providerId: null,
      };

      setCart([line]);
      setLinkedReservationRef(reference);
      setReservationInput(reference);
      setLinkedPosFolio(null);
      setSaleInput("");
      setSalePageAlert(null);
      setLinkedQuoteNumber(null);
      setQuoteInput("");
      setQuotePageAlert(null);
      setCustomerUserId(
        payload.customerUserId && payload.customerUserId > 0
          ? payload.customerUserId
          : null,
      );
      setCustomerName(String(payload.contactName || ""));
      setGuestEmail(String(payload.contactEmail || ""));
      const phone = splitImportedPhone(String(payload.contactPhone || ""));
      if (phone) {
        setPhoneLada(phone.lada);
        setGuestPhone(phone.digits);
      } else {
        setPhoneLada("+52");
        setGuestPhone("");
      }
      setNotes("");
      setPayments([]);
      setTab("cobrar");

      const inProcess = status === "in_process";
      const completed = status === "completed";
      const appointmentPassed = Boolean(payload.appointmentPassed);
      const phoneMissing =
        Boolean(String(payload.contactPhone || "").trim()) && !phone;
      setReservationPageAlert({
        type:
          completed || inProcess || appointmentPassed || phoneMissing
            ? "warning"
            : "success",
        title: completed
          ? "Reserva completada cargada"
          : inProcess
            ? "Reserva en proceso"
            : appointmentPassed
              ? "La cita de esta reserva ya pasó"
              : "Reserva lista en el punto de venta",
        message: [
          `Se cargó ${reference} (${sessionLabel.toLowerCase()}): ${payload.contactName || "cliente"}, ${equipmentDescription || deviceLabel}, servicio «${serviceName}» y la falla descrita.`,
          completed ? "La cita ya estaba completada." : "",
          inProcess ? "La cita ya estaba en proceso." : "",
          appointmentPassed
            ? "La fecha de la cita ya pasó. Confirma con el cliente antes de cobrar."
            : "",
          phoneMissing
            ? "El teléfono de la reserva no se pudo leer. Escríbelo si lo necesitas."
            : "",
          "Captura el precio del servicio antes de cobrar.",
        ]
          .filter(Boolean)
          .join(" "),
      });
    },
    [setTab],
  );

  const loadReservationFolio = useCallback(
    async (rawOverride?: string) => {
      const raw = String(rawOverride ?? reservationInput)
        .trim()
        .replace(/^#/, "")
        .toUpperCase();
      if (!raw) {
        setReservationPageAlert({
          type: "warning",
          title: "Falta el folio de la reserva",
          message:
            "Escribe el folio de la cita, por ejemplo PCX-4821-LP, y pulsa Importar reserva.",
        });
        return;
      }
      if (!RESERVATION_FOLIO_PATTERN.test(raw)) {
        setReservationPageAlert({
          type: "warning",
          title: "Folio de reserva inválido",
          message:
            "El folio de una cita se ve así: PCX-4821-LP o PCX-4821-PC. El número de una venta de este POS se importa en Folio POS.",
        });
        return;
      }
      if (linkedReservationRef && linkedReservationRef !== raw) {
        setDataModal({
          isOpen: true,
          title: "Ya hay una reserva en esta venta",
          content: `Esta venta ya tiene la reserva ${linkedReservationRef}. Pulsa «Quitar reserva» para borrarla e importar ${raw}.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      if (linkedReservationRef === raw) {
        if (rawOverride) return;
        setReservationPageAlert({
          type: "warning",
          title: "Esta reserva ya está cargada",
          message: `El folio ${raw} ya está en el punto de venta. Captura el precio del servicio y cobra, o pulsa «Quitar reserva» para volver a importarla.`,
        });
        return;
      }
      if (linkedPosFolio || linkedQuoteNumber || cart.length > 0) {
        setDataModal({
          isOpen: true,
          title: "Vacía la venta antes de importar la reserva",
          content: linkedPosFolio
            ? `Hay un folio POS vinculado (${linkedPosFolio}). Quita ese folio y luego importa la reserva.`
            : linkedQuoteNumber
              ? `Hay una cotización vinculada (${linkedQuoteNumber}). Desvinculala y vacía el carrito. Después importa la reserva.`
              : "Ya hay productos en el carrito. Una reserva no se mezcla con otra venta. Pulsa «Vaciar carrito» y luego importa el folio.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }

      setReservationLoading(true);
      setReservationPageAlert(null);
      try {
        const res = await requestGet(
          `/pos/reservations/${encodeURIComponent(raw)}`,
          { silent: true },
        );
        const data = res?.data?.data;
        if (!data?.reference) {
          setReservationPageAlert({
            type: "error",
            title: "No se pudo leer la reserva",
            message:
              res?.data?.message ||
              `La respuesta del folio ${raw} llegó incompleta. Vuelve a importarlo.`,
          });
          return;
        }
        applyReservationToCart(data);
      } catch (e: any) {
        const status = Number(e?.response?.status);
        const code = String(e?.response?.data?.code || "");
        const apiMessage = String(e?.response?.data?.message || "").trim();
        const titleByCode: Record<string, string> = {
          RESERVATION_CANCELLED: "Reserva cancelada",
          RESERVATION_COMPLETED: "Reserva ya completada",
          RESERVATION_ALREADY_SOLD: "Esta reserva ya se cobró",
          RESERVATION_INCOMPLETE: "Reserva incompleta",
          RESERVATION_FOLIO_INVALID: "Folio de reserva inválido",
        };
        setReservationPageAlert({
          type: "error",
          title:
            titleByCode[code] ||
            (status === 404
              ? "No hay una reserva con ese folio"
              : "No se pudo consultar la reserva"),
          message:
            apiMessage ||
            `No se pudo consultar el folio ${raw}. Espera un momento y vuelve a intentar.`,
        });
      } finally {
        setReservationLoading(false);
      }
    },
    [
      applyReservationToCart,
      cart.length,
      linkedPosFolio,
      linkedQuoteNumber,
      linkedReservationRef,
      requestGet,
      reservationInput,
      setDataModal,
    ],
  );

  const reservationAutoRef = useRef(false);
  useEffect(() => {
    if (!draftReady || reservationAutoRef.current) return;
    const fromUrl = String(searchParams.get("reserva") || "").trim();
    if (!fromUrl) return;
    reservationAutoRef.current = true;
    setReservationInput(fromUrl.toUpperCase());
    void loadReservationFolio(fromUrl);
  }, [draftReady, loadReservationFolio, searchParams]);

  const clearLinkedReservation = useCallback(() => {
    clearCart();
  }, [clearCart]);

  const dismissReservationPageAlert = useCallback(() => {
    setReservationPageAlert(null);
  }, []);

  const loadPosFolio = useCallback(async (rawOverride?: string) => {
    const raw = String(rawOverride ?? saleInput)
      .trim()
      .replace(/^#/, "")
      .replace(/^PV-/i, "");
    if (!raw) {
      showSaleFeedback({
        type: "warning",
        title: "Falta el folio",
        message:
          "Escribe el número de la venta hecha en este POS, por ejemplo 3414, y pulsa Importar folio. No uses el número de un pedido de la tienda en línea.",
      });
      return;
    }
    const folioLabel = formatPosFolio(raw);
    if (linkedPosFolio && linkedPosFolio !== folioLabel) {
      setDataModal({
        isOpen: true,
        title: "Ya hay un folio en esta venta",
        content: `Esta venta ya tiene el folio ${linkedPosFolio}. Captura las series y cobra, o pulsa «Quitar folio» para borrarla e importar otro. Al quitarlo se eliminan los productos, el cliente y los pagos de esa importación.`,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }
    if (linkedPosFolio === folioLabel) {
      setDataModal({
        isOpen: true,
        title: "Este folio ya está cargado",
        content: `El folio ${folioLabel} ya está en el carrito. Captura las series que falten y cobra. Si quieres volver a cargarlo desde cero, pulsa «Quitar folio» y luego impórtalo otra vez.`,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    const runFetch = async () => {
      setSaleLoading(true);
      setSalePageAlert(null);
      try {
        const res = await requestGet(
          `/pos/sales/folio/${encodeURIComponent(raw)}`,
          { silent: true },
        );
        const data = res?.data?.data;
        if (!data?.folio || !Array.isArray(data.items)) {
          showSaleFeedback({
            type: "error",
            title: "No se pudo leer el folio",
            message:
              res?.data?.message ||
              `La respuesta del folio ${folioLabel} llegó incompleta. Vuelve a importarlo. Si se repite, reporta a soporte el folio y la hora.`,
          });
          return;
        }
        applyPosFolioToCart(data);
      } catch (e: any) {
        const status = Number(e?.response?.status);
        const apiMessage = String(e?.response?.data?.message || "").trim();
        showSaleFeedback({
          type: "error",
          title:
            status === 404
              ? "No hay una venta POS con ese folio"
              : status === 409
                ? "Este folio no se puede importar"
                : "No se pudo consultar el folio",
          message:
            apiMessage ||
            (status === 404
              ? `No encontramos el folio ${folioLabel} en las ventas de este punto de venta. Revisa el número en Historial. No uses un pedido de la tienda en línea. Si el folio sí existe y no carga, reporta a soporte el folio y la hora.`
              : `No se pudo consultar el folio ${folioLabel}. Espera un momento y vuelve a intentar. Si se repite, reporta a soporte el folio y la hora.`),
        });
      } finally {
        setSaleLoading(false);
      }
    };

    if (linkedQuoteNumber || linkedReservationRef || cart.length > 0) {
      setDataModal({
        isOpen: true,
        title: "Vacía la venta antes de importar el folio",
        content: linkedReservationRef
          ? `Hay una reserva vinculada (${linkedReservationRef}). Quita la reserva y luego importa el folio POS.`
          : linkedQuoteNumber
          ? `Hay una cotización vinculada (${linkedQuoteNumber}) y productos en el carrito. Un folio no se mezcla con eso. Desvincula la cotización y pulsa «Vaciar carrito». Después importa el folio.`
          : "Ya hay productos en el carrito. Un folio no se mezcla con productos del catálogo ni con captura sin catálogo. Pulsa «Vaciar carrito» y luego importa el folio.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    await runFetch();
  }, [
    applyPosFolioToCart,
    cart.length,
    linkedQuoteNumber,
    linkedReservationRef,
    linkedPosFolio,
    requestGet,
    saleInput,
    setDataModal,
    showSaleFeedback,
  ]);

  const loadDetectedImport = useCallback(
    async (rawOverride?: string) => {
      const raw = String(rawOverride || "").trim();
      const kind = detectPosImportKind(raw);
      setImportPageAlert(null);
      if (!raw) {
        setImportPageAlert({
          type: "warning",
          title: "Falta el código",
          message:
            "Escribe una cotización (13 dígitos o COT-…), un folio de venta de este POS (por ejemplo 3414) o una reserva (PCX-4821-LP).",
        });
        return;
      }
      if (!kind) {
        setImportPageAlert({
          type: "warning",
          title: "Código no reconocido",
          message:
            "Escribe una cotización (13 dígitos o COT-…), un folio de venta de este POS (por ejemplo 3414) o una reserva (PCX-4821-LP).",
        });
        return;
      }
      setQuotePageAlert(null);
      setSalePageAlert(null);
      setReservationPageAlert(null);
      if (kind === "reservation") {
        setReservationInput(raw.toUpperCase());
        await loadReservationFolio(raw);
        return;
      }
      if (kind === "quote") {
        setQuoteInput(raw.toUpperCase());
        await loadQuote(raw);
        return;
      }
      setSaleInput(raw);
      await loadPosFolio(raw);
    },
    [loadPosFolio, loadQuote, loadReservationFolio],
  );

  const dismissImportPageAlert = useCallback(() => {
    setImportPageAlert(null);
  }, []);

  const clearLinkedPosFolio = useCallback(() => {
    clearCart();
  }, [clearCart]);

  const dismissSalePageAlert = useCallback(() => {
    setSalePageAlert(null);
  }, []);

  const addPayment = useCallback(
    (method: PosPaymentMethod = "efectivo_sucursal") => {
      // Inputs vacíos: el cajero captura el monto (no prellenar 0 ni el restante).
      setPayments((prev) => [
        ...prev,
        {
          id: `pay-${Date.now()}-${prev.length}`,
          method,
          amount: null,
          reference: "",
        },
      ]);
    },
    [],
  );

  const updatePayment = useCallback(
    (id: string, patch: Partial<PosPaymentLine>) => {
      setPayments((prev) => {
        // Un link de pago cubre todo el total: al elegirlo queda como única forma de pago.
        if (
          (patch.method === "mercadopago_link" ||
            patch.method === "openpay_link") &&
          prev.some((p) => p.id === id)
        ) {
          const line = prev.find((p) => p.id === id)!;
          return [{ ...line, method: patch.method, amount: null, reference: "" }];
        }
        return prev.map((p) => {
          if (p.id !== id) return p;
          const next = { ...p, ...patch };
          // Al pasar a método con cambio, el monto recibido vuelve a vacío.
          if (
            (patch.method === "efectivo_sucursal" || patch.method === "otro") &&
            p.method !== patch.method &&
            patch.amount === undefined
          ) {
            next.amount = null;
          }
          return next;
        });
      });
    },
    [],
  );

  const removePayment = useCallback((id: string) => {
    setPayments((prev) => prev.filter((p) => p.id !== id));
  }, []);

  // --- Links de pago declarados como forma de pago -----------------------------------
  const linkLines = payments.filter(
    (p) => p.method === "mercadopago_link" || p.method === "openpay_link",
  );
  const hasLinkPayment = linkLines.length > 0;
  const linkPaymentIssue =
    hasLinkPayment && payments.length > 1
      ? "El link de pago cubre todo el total: deja solo esa forma de pago o quítala para cobrar de otra forma."
      : null;
  /** Proveedor cuyo botón de link está habilitado (solo si es la única forma de pago). */
  const declaredLinkProvider: PosLinkProvider | null =
    hasLinkPayment && !linkPaymentIssue
      ? linkLines[0]!.method === "openpay_link"
        ? "openpay"
        : "mercadopago"
      : null;

  // El monto del link siempre es el total de la venta.
  useEffect(() => {
    if (payments.length !== 1) return;
    const only = payments[0]!;
    if (only.method !== "mercadopago_link" && only.method !== "openpay_link") return;
    const t = roundMoney(totals.total);
    if (t > 0 && only.amount !== t) {
      setPayments((prev) =>
        prev.length === 1 &&
        (prev[0]!.method === "mercadopago_link" ||
          prev[0]!.method === "openpay_link")
          ? [{ ...prev[0]!, amount: t }]
          : prev,
      );
    }
  }, [payments, totals.total]);

  const executeCharge = useCallback(async (opts?: { paymentLink?: PosLinkProvider }) => {
    const linkMode = Boolean(opts?.paymentLink);
    if (chargeLockRef.current || charging) return;
    chargeLockRef.current = true;
    setCharging(true);
    try {
      if (!chargeIdempotencyKeyRef.current) {
        chargeIdempotencyKeyRef.current = newPosIdempotencyKey();
      }
      const idempotencyKey = chargeIdempotencyKeyRef.current;
      const phoneDigits = guestPhone.trim();
      const fullPhone = phoneDigits
        ? `${phoneLada} ${phoneDigits}`.trim()
        : null;
      const usesCash =
        !linkMode && payments.some((p) => p.method === "efectivo_sucursal");
      const res = await requestPost(
        {
          idempotencyKey,
          paymentLink: opts?.paymentLink || undefined,
          branchId,
          customerUserId,
          customerName: customerName.trim() || null,
          sourceFolio: linkedPosFolio,
          customerEmail: guestEmail.trim() || null,
          customerPhone: fullPhone,
          notes: notes || null,
          requiredFactura: requiredFactura ? 1 : 0,
          deliveryAddresses: homeDelivery
            ? deliveryAddresses.map((form) => toPosDeliveryAddress(form))
            : null,
          quoteNumber: linkedQuoteNumber || null,
          reservationReference: linkedReservationRef || null,
          items: cart.map((l) => ({
            productId: l.isManual ? "manual" : l.productId,
            manual: Boolean(l.isManual),
            manualKind: l.isManual
              ? l.manualKind === "service"
                ? "service"
                : "product"
              : undefined,
            name: l.isManual ? l.name : undefined,
            sku: l.isManual ? l.sku : undefined,
            upc: l.isManual ? l.upc : undefined,
            sourceProductId:
              l.isManual && l.costSourceProductId
                ? l.costSourceProductId
                : undefined,
            warrantyMonths: cartWarrantyToPayload(l).warrantyMonths,
            warrantyMode: cartWarrantyToPayload(l).warrantyMode,
            warrantyUnit: cartWarrantyToPayload(l).warrantyUnit,
            requiresSerial:
              l.isManual && l.manualKind !== "service"
                ? Boolean(l.requiresSerial)
                : undefined,
            serviceIntake:
              l.isManual && l.manualKind === "service" && l.serviceIntake
                ? l.serviceIntake
                : undefined,
            branchId: l.branchId,
            quantity: l.quantity,
            unitPrice: l.unitPrice,
            discountPct: l.discountPct || 0,
            useQuotePrice: Boolean(l.quotePriceLocked) && Boolean(linkedQuoteNumber),
            useSourcePrice:
              Boolean(l.folioPriceLocked) && linkedPosFolio != null,
            serials: l.serials.map((s) => s.trim()).filter(Boolean),
          })),
          payments: linkMode
            ? []
            : payments.map((p) => ({
                method: p.method,
                amount: Number(p.amount) || 0,
                reference: p.reference || null,
              })),
        },
        "/pos/sales",
      );
      const sale: PosSale = res?.data?.data;
      setLastSale(sale);
      setTicketOpen(false);
      clearCart();
      if (linkMode) {
        // Venta pendiente: se muestra el link; no hay cajón ni ticket hasta que paguen.
        setPaymentLinkError(res?.data?.paymentLinkError || null);
        setPaymentLinkSale(sale);
        return;
      }
      if (usesCash) void loadCashStatus();

      const qz = loadQzSettings();
      // Con efectivo el cajón va primero: el cajero da cambio mientras imprime.
      let drawerError: unknown = null;
      if (usesCash) {
        try {
          await openCashDrawerQz();
        } catch (err) {
          drawerError = err;
        }
      }
      let printError: unknown = null;
      if (sale && qz.autoPrintOnCharge) {
        try {
          await printPosTicketQz(sale, { openDrawer: false });
        } catch (err) {
          printError = err;
        }
      }
      if (drawerError) {
        setDataModal({
          isOpen: true,
          title: "No se pudo abrir el cajón",
          content:
            `La venta quedó registrada. ${qzErrorMessage(drawerError)}` +
            (printError
              ? " Tampoco se imprimió el ticket; puedes reimprimirlo desde la última venta o el historial."
              : ""),
          type: "warning",
          showActions: true,
          confirmLabel: "Reintentar abrir cajón",
          cancelLabel: "Cerrar",
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => {
            setDataModal((p) => ({ ...p, isOpen: false }));
            await testQzDrawerRef.current();
          },
        });
      } else if (printError) {
        setDataModal({
          isOpen: true,
          title: "No se pudo imprimir el ticket",
          content:
            qzErrorMessage(printError) ||
            "La venta quedó registrada, pero el ticket no se envió a la impresora. Puedes reimprimirlo desde la última venta o el historial.",
          type: "error",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () =>
            setDataModal((p) => ({ ...p, isOpen: false })),
        });
      }
      // Cobro OK: sin modal de éxito (el resumen queda en «Última venta»).
      // Solo se avisa si fallan el cajón o la impresión automática.
    } catch {
      // error modal handled by UtilsService — conservar idempotencyKey para reintento
    } finally {
      chargeLockRef.current = false;
      setCharging(false);
    }
  }, [
    branchId,
    cart,
    payments,
    customerName,
    guestEmail,
    guestPhone,
    phoneLada,
    notes,
    requiredFactura,
    homeDelivery,
    deliveryAddresses,
    linkedQuoteNumber,
    linkedReservationRef,
    linkedPosFolio,
    customerUserId,
    charging,
    requestPost,
    clearCart,
    loadCashStatus,
    setDataModal,
  ]);

  const openCartChangesModal = useCallback(
    (changes: CartChanges) => {
      const actionsRef: { current: CartUnavailableActions } = {
        current: defaultUnavailableActions(changes.unavailable),
      };
      const onActions = (next: CartUnavailableActions) => {
        actionsRef.current = next;
      };
      const paymentsTotal = roundMoney(
        payments.reduce((sum, p) => sum + (Number(p.amount) || 0), 0),
      );
      setDataModal({
        isOpen: true,
        title: "Cambios antes de cobrar",
        type: "warning",
        showActions: true,
        confirmLabel: "Actualizar carrito",
        cancelLabel: "Cancelar",
        maxWidth: "760px",
        content: (
          <CartRevalidationBody
            cart={cart}
            changes={changes}
            paymentsTotal={paymentsTotal}
            onChange={onActions}
          />
        ),
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => {
          const stamp = Date.now();
          setCart((prev) =>
            applyCartChanges(prev, changes, actionsRef.current, stamp),
          );
          setDataModal((p) => ({ ...p, isOpen: false }));
        },
      });
    },
    [cart, payments, setDataModal],
  );

  const charge = useCallback(async (opts?: { paymentLink?: PosLinkProvider }) => {
    const linkMode = Boolean(opts?.paymentLink);
    if (chargeLockRef.current || chargeConfirmOpenRef.current || charging) return;

    const warnLink = (title: string, content: string) =>
      setDataModal({
        isOpen: true,
        title,
        content,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    if (!linkMode && hasLinkPayment) {
      warnLink(
        "Esta venta se paga con link",
        "Elegiste una forma de pago de link: usa el botón del link de pago para generarlo, o quítala para cobrar de otra forma.",
      );
      return;
    }
    if (linkMode) {
      if (linkPaymentIssue) {
        warnLink("Revisa las formas de pago", linkPaymentIssue);
        return;
      }
      if (declaredLinkProvider !== opts?.paymentLink) {
        warnLink(
          "Falta la forma de pago",
          `Agrega la forma de pago «${opts?.paymentLink === "openpay" ? "Link de pago OpenPay" : "Link de pago Mercado Pago"}» para generar este link.`,
        );
        return;
      }
    }

    if (cart.length === 0) {
      setDataModal({
        isOpen: true,
        title: "Carrito vacío",
        content: "Agrega productos antes de cobrar.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    for (const line of cart) {
      if (line.isManual && (!Number.isFinite(line.unitPrice) || line.unitPrice <= 0)) {
        setDataModal({
          isOpen: true,
          title: "Precio inválido",
          content: `«${line.name}» necesita un precio unitario mayor a 0.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      if (!Number.isFinite(line.quantity) || line.quantity < 1) {
        setDataModal({
          isOpen: true,
          title: "Cantidad inválida",
          content: `«${line.name}» necesita cantidad al menos 1.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      if (line.isManual && line.manualKind === "service") {
        const eq = line.serviceIntake?.equipment || [];
        const failure = String(
          line.serviceIntake?.failureOrRequestedService || "",
        ).trim();
        if (eq.length < 1) {
          setDataModal({
            isOpen: true,
            title: "Datos del equipo",
            content: `El servicio «${line.name}» necesita al menos un equipo/componente.`,
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return;
        }
        if (eq.some((row) => !String(row.description || "").trim())) {
          setDataModal({
            isOpen: true,
            title: "Datos del equipo",
            content: `El servicio «${line.name}» tiene filas sin descripción del equipo/componente.`,
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return;
        }
        if (eq.some((row) => !String(row.physicalCondition || "").trim())) {
          setDataModal({
            isOpen: true,
            title: "Estado físico",
            content: `Indica el estado físico de cada equipo en «${line.name}».`,
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return;
        }
        if (failure.length < 2) {
          setDataModal({
            isOpen: true,
            title: "Falla o servicio",
            content: `El servicio «${line.name}» necesita la falla o servicio solicitado.`,
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
          return;
        }
      }
    }

    if (totals.total <= 0) {
      setDataModal({
        isOpen: true,
        title: "Total inválido",
        content: "El total de la venta debe ser mayor a 0.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    // Nombre y teléfono opcionales; si se capturan, validar formato.
    if (customerName.trim().length > 0 && customerName.trim().length < 2) {
      setDataModal({
        isOpen: true,
        title: "Nombre inválido",
        content: "Si capturas el nombre, usa al menos 2 caracteres.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (homeDelivery) {
      if (deliveryEditor) {
        document
          .getElementById("pos-delivery-form")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        setDataModal({
          isOpen: true,
          title: "Domicilio sin registrar",
          content:
            "Pulsa Registrar domicilio para incluirlo en la venta, o Cancela si no vas a enviarlo.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      if (deliveryAddresses.length === 0) {
        document
          .getElementById("pos-delivery-form")
          ?.scrollIntoView({ behavior: "smooth", block: "center" });
        setDataModal({
          isOpen: true,
          title: "Falta el domicilio",
          content: "Registra al menos un domicilio antes de cobrar el envío.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
    }

    if (guestPhone.trim() && !isValidPhoneDigits(guestPhone)) {
      setDataModal({
        isOpen: true,
        title: "Teléfono inválido",
        content: "Si capturas teléfono, debe tener exactamente 10 dígitos.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (!linkMode && payments.length === 0) {
      setDataModal({
        isOpen: true,
        title: "Sin formas de pago",
        content: "Agrega al menos una forma de pago.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (!linkMode && settlement.nonCashOverpay > 0.009) {
      setDataModal({
        isOpen: true,
        title: "Monto de pago excedido",
        content:
          "Tarjeta o transferencia no pueden superar el total. Usa efectivo u «Otro» si el cliente paga de más (ahí se calcula el cambio).",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (!linkMode && !settlement.balanced) {
      setDataModal({
        isOpen: true,
        title: "Falta por pagar",
        content: `Falta por cubrir ${formatMoney(remaining)}.`,
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (
      !linkMode &&
      payments.some(
        (p) =>
          p.amount == null ||
          !Number.isFinite(p.amount) ||
          p.amount <= 0,
      )
    ) {
      setDataModal({
        isOpen: true,
        title: "Monto inválido",
        content: "Cada forma de pago debe tener un monto mayor a 0.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    if (
      !linkMode &&
      payments.some(
        (p) => p.method === "otro" && p.reference.trim().length < 2,
      )
    ) {
      setDataModal({
        isOpen: true,
        title: "Especifica el método",
        content:
          "En forma de pago «Otro» escribe cómo pagó el cliente (mín. 2 caracteres).",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    const usesCash =
      !linkMode && payments.some((p) => p.method === "efectivo_sucursal");
    if (usesCash && !cashOpen) {
      const synced = await loadCashStatus({ retries: 2 });
      if (synced !== true) {
        setDataModal({
          isOpen: true,
          title:
            synced === null ? "No se pudo verificar la caja" : "Caja cerrada",
          content:
            synced === null
              ? "No confirmamos si hay caja abierta. Reintenta en unos segundos; no asumas que está cerrada."
              : "Abre caja en la pestaña Caja antes de cobrar en efectivo. Tarjeta o transferencia no lo requieren.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
    }

    for (const line of cart) {
      if ((line.stocksByBranch?.length || 0) > 0 && line.branchId == null) {
        setDataModal({
          isOpen: true,
          title: "Elige bodega",
          content: `«${line.name}» necesita bodega de origen.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
    }

    for (const line of cart) {
      if (!line.requiresSerial) continue;
      const filled = line.serials.map((s) => s.trim()).filter(Boolean);
      if (filled.length !== line.quantity) {
        setDataModal({
          isOpen: true,
          title: "Faltan números de serie",
          content: `«${line.name}» requiere ${line.quantity} número(s) de serie.`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
    }

    for (const line of cart) {
      if (
        !posWarrantySelectable({
          providerId: line.providerId,
          isPC: line.isPC,
          isManual: line.isManual,
        })
      ) {
        continue;
      }
      const mode = String(line.warrantyMode || "").trim();
      if (!mode) {
        setDataModal({
          isOpen: true,
          title: "Garantía requerida",
          content: `Elige la garantía de «${line.name}» (meses, años, no aplica o centro de servicio).`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      if (
        mode === "months" &&
        (!(Number(line.warrantyMonths) > 0) ||
          !line.warrantyUnit)
      ) {
        setDataModal({
          isOpen: true,
          title: "Duración de garantía",
          content: `Indica cuántos meses o años de garantía para «${line.name}».`,
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
    }

    chargeConfirmOpenRef.current = true;

    const revalidateIds = cartRevalidationIds(cart);
    if (revalidateIds.length > 0) {
      let states: PosProductState[] | null = null;
      try {
        const res = await requestGetRef.current(
          `/pos/products/state?ids=${revalidateIds.join(",")}`,
          { silent: true },
        );
        states = Array.isArray(res?.data?.data) ? res.data.data : null;
      } catch {
        // Sin respuesta se sigue: el servidor rechaza cualquier diferencia al cobrar.
        states = null;
      }
      if (states) {
        const changes = findCartChanges(cart, states);
        if (hasCartChanges(changes)) {
          chargeConfirmOpenRef.current = false;
          openCartChangesModal(changes);
          return;
        }
      }
    }

    let costs = unitCosts;
    const missingCostIds = [
      ...new Set(checkCartAgainstCost(cart, costs).unverified.map(costSourceIdOf)),
    ].filter((id): id is number => id != null);
    if (missingCostIds.length > 0) {
      try {
        costs = { ...costs, ...(await fetchUnitCosts(missingCostIds)) };
      } catch {
        // Se avisa en el modal como "no se pudo verificar".
      }
    }
    const { below: belowCostLines, unverified: unverifiedCostLines } =
      checkCartAgainstCost(cart, costs);
    const belowCostLoss = roundMoney(
      belowCostLines.reduce((s, r) => s + r.loss, 0),
    );
    const costWarning =
      belowCostLines.length > 0 || unverifiedCostLines.length > 0;

    setDataModal({
      isOpen: true,
      title:
        belowCostLines.length > 0
          ? "Cobro debajo del costo"
          : unverifiedCostLines.length > 0
            ? "Costo sin verificar"
            : linkMode
              ? `¿Generar link de ${opts?.paymentLink === "openpay" ? "OpenPay" : "Mercado Pago"}?`
              : "Confirmar cobro",
      type: "warning",
      showActions: true,
      maxWidth: costWarning ? "540px" : "420px",
      confirmLabel: costWarning
        ? linkMode
          ? "Generar de todos modos"
          : "Cobrar de todos modos"
        : linkMode
          ? "Sí, generar link"
          : "Cobrar ahora",
      cancelLabel: "Volver",
      content: (
        <div
          style={{
            textAlign: "left",
            width: "100%",
            display: "flex",
            flexDirection: "column",
            gap: 14,
          }}
        >
          <p
            style={{
              margin: 0,
              fontSize: 14,
              lineHeight: 1.5,
              color: "#57534e",
            }}
          >
            {linkMode
              ? "Se registrará la venta como pendiente de pago y se apartará el inventario. Se confirmará sola cuando el cliente pague."
              : "Revisa el total antes de registrar la venta."}
          </p>
          {linkMode ? (
            <div
              style={{
                borderRadius: 14,
                border: "1px solid #e7e5e4",
                background: "#fafaf9",
                padding: "10px 12px",
                fontSize: 13,
                lineHeight: 1.5,
                color: "#44403c",
              }}
            >
              <strong style={{ display: "block", marginBottom: 2 }}>
                El cliente podrá pagar con:
              </strong>
              {opts?.paymentLink === "openpay"
                ? "Tarjeta de crédito, tarjeta de débito, transferencia o efectivo en establecimientos."
                : "Tarjeta de crédito, tarjeta de débito o saldo en su cuenta de Mercado Pago."}
              <span style={{ display: "block", marginTop: 6, color: "#78716c" }}>
                El link vence a los 15 minutos de generarse.
              </span>
            </div>
          ) : null}
          {belowCostLines.length > 0 ? (
            <div
              role="alert"
              style={{
                borderRadius: 14,
                border: "1px solid #fecaca",
                background: "#fef2f2",
                padding: 12,
                display: "flex",
                flexDirection: "column",
                gap: 10,
              }}
            >
              <div
                style={{
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "space-between",
                  gap: 10,
                  flexWrap: "wrap",
                }}
              >
                <div>
                  <div
                    style={{ fontSize: 14, fontWeight: 800, color: "#991b1b" }}
                  >
                    {belowCostLines.length === 1
                      ? "1 producto debajo de su costo"
                      : `${belowCostLines.length} productos debajo de su costo`}
                  </div>
                  <div style={{ fontSize: 11.5, color: "#b91c1c" }}>
                    Costo = precio de proveedor + IVA. La pérdida también resta 3% de comisión.
                  </div>
                </div>
                <div
                  style={{
                    borderRadius: 12,
                    background: "#b91c1c",
                    color: "#fff",
                    padding: "6px 12px",
                    textAlign: "right",
                  }}
                >
                  <div
                    style={{
                      fontSize: 10,
                      fontWeight: 700,
                      textTransform: "uppercase",
                      letterSpacing: "0.05em",
                      opacity: 0.85,
                    }}
                  >
                    Pérdida total
                  </div>
                  <div
                    style={{
                      fontSize: 18,
                      fontWeight: 800,
                      fontVariantNumeric: "tabular-nums",
                    }}
                  >
                    ≈ {formatMoney(belowCostLoss)}
                  </div>
                </div>
              </div>
              <ul
                style={{
                  margin: 0,
                  padding: 0,
                  listStyle: "none",
                  display: "flex",
                  flexDirection: "column",
                  gap: 8,
                  maxHeight: 300,
                  overflowY: "auto",
                }}
              >
                {belowCostLines.map((r) => {
                  const netUnit = roundMoney(
                    r.chargedUnit * (1 - POS_ONLINE_PAYMENT_FEE_RATE),
                  );
                  const pctBelow =
                    r.costUnit > 0
                      ? ((r.costUnit - netUnit) / r.costUnit) * 100
                      : 0;
                  return (
                    <li
                      key={r.key}
                      style={{
                        display: "flex",
                        gap: 10,
                        background: "#fff",
                        border: "1px solid #fecaca",
                        borderRadius: 12,
                        padding: 10,
                      }}
                    >
                      {costWarningThumb(r.imageUrl, 60)}
                      <div
                        style={{
                          flex: 1,
                          minWidth: 0,
                          display: "flex",
                          flexDirection: "column",
                          gap: 6,
                        }}
                      >
                        <div
                          title={r.name}
                          style={{
                            fontSize: 13,
                            fontWeight: 700,
                            color: "#1c1917",
                            lineHeight: 1.3,
                            display: "-webkit-box",
                            WebkitLineClamp: 2,
                            WebkitBoxOrient: "vertical",
                            overflow: "hidden",
                          }}
                        >
                          {r.name}
                        </div>
                        <div
                          style={{ display: "flex", gap: 4, flexWrap: "wrap" }}
                        >
                          {r.sku
                            ? costWarningTag(`SKU ${r.sku}`, "#57534e", "#f5f5f4")
                            : null}
                          {costWarningTag(
                            `${r.quantity} ${r.quantity === 1 ? "pieza" : "piezas"}`,
                            "#57534e",
                            "#f5f5f4",
                          )}
                          {r.isManual
                            ? costWarningTag("Precio manual", "#92400e", "#fef3c7")
                            : null}
                          {r.discountPct > 0
                            ? costWarningTag(
                                `Descuento ${r.discountPct}%`,
                                "#6d28d9",
                                "#ede9fe",
                              )
                            : null}
                        </div>
                        <div
                          style={{
                            display: "grid",
                            gridTemplateColumns: "repeat(2, minmax(0, 1fr))",
                            gap: 6,
                          }}
                        >
                          {costWarningStat(
                            "Cobrado c/u",
                            formatMoney(r.chargedUnit),
                            "neutral",
                          )}
                          {costWarningStat(
                            "Costo c/u aprox.",
                            formatMoney(r.costUnit),
                            "cost",
                          )}
                          {costWarningStat(
                            r.quantity > 1
                              ? `Pérdida aprox. (${r.quantity} piezas)`
                              : "Pérdida aprox.",
                            formatMoney(r.loss),
                            "loss",
                            `${pctBelow.toFixed(0)}% debajo del costo`,
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
              <div style={{ fontSize: 12, color: "#991b1b" }}>
                Revisa estos precios. Si es correcto, usa{" "}
                <strong>Cobrar de todos modos</strong>.
              </div>
            </div>
          ) : null}
          {unverifiedCostLines.length > 0 ? (
            <div
              role="alert"
              style={{
                borderRadius: 14,
                border: "1px solid #fde68a",
                background: "#fffbeb",
                color: "#92400e",
                padding: "12px 14px",
                display: "flex",
                flexDirection: "column",
                gap: 6,
                fontSize: 13,
                lineHeight: 1.4,
              }}
            >
              <div style={{ fontSize: 14, fontWeight: 700 }}>
                No se pudo verificar el costo de{" "}
                {unverifiedCostLines.length === 1
                  ? "1 producto"
                  : `${unverifiedCostLines.length} productos`}
              </div>
              <ul
                style={{
                  margin: 0,
                  padding: 0,
                  listStyle: "none",
                  display: "flex",
                  flexDirection: "column",
                  gap: 6,
                  maxHeight: 180,
                  overflowY: "auto",
                }}
              >
                {unverifiedCostLines.map((l) => (
                  <li
                    key={l.key}
                    style={{
                      display: "flex",
                      alignItems: "center",
                      gap: 8,
                      background: "#fff",
                      border: "1px solid #fde68a",
                      borderRadius: 10,
                      padding: 6,
                    }}
                  >
                    {costWarningThumb(l.imageUrl, 36)}
                    <span
                      title={l.name}
                      style={{
                        flex: 1,
                        minWidth: 0,
                        fontWeight: 600,
                        color: "#78350f",
                        overflow: "hidden",
                        textOverflow: "ellipsis",
                        whiteSpace: "nowrap",
                      }}
                    >
                      {l.name}
                    </span>
                    <strong
                      style={{
                        fontVariantNumeric: "tabular-nums",
                        color: "#1c1917",
                      }}
                    >
                      {formatMoney(
                        lineTotal(l.unitPrice, l.quantity, l.discountPct || 0),
                      )}
                    </strong>
                  </li>
                ))}
              </ul>
              <div>
                El servidor no respondió con su costo, así que no sabemos si se
                cobran por debajo de él. Revisa el precio antes de continuar.
              </div>
            </div>
          ) : null}
          {customerName.trim() || guestPhone.trim() ? (
            <div
              style={{
                borderRadius: 14,
                border: "1px solid rgba(187, 61, 75, 0.2)",
                background:
                  "linear-gradient(165deg, rgba(187, 61, 75, 0.08) 0%, #fff 55%)",
                padding: "14px 16px",
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 700,
                  letterSpacing: "0.06em",
                  textTransform: "uppercase",
                  color: "#a8a29e",
                  marginBottom: 4,
                }}
              >
                Cliente
              </div>
              {customerName.trim() ? (
                <div
                  style={{
                    fontSize: 17,
                    fontWeight: 700,
                    color: "#1c1917",
                    letterSpacing: "-0.02em",
                  }}
                >
                  {customerName.trim()}
                </div>
              ) : null}
              {guestPhone.trim() ? (
                <div
                  style={{
                    marginTop: customerName.trim() ? 2 : 0,
                    fontSize: 14,
                    fontWeight: 600,
                    color: "#44403c",
                  }}
                >
                  {`${phoneLada} ${guestPhone.trim()}`.trim()}
                </div>
              ) : null}
            </div>
          ) : null}
          <div
            style={{
              display: "grid",
              gridTemplateColumns: changeDue > 0.009 ? "1fr 1fr" : "1fr",
              gap: 10,
            }}
          >
            <div
              style={{
                borderRadius: 14,
                background: "#1c1917",
                color: "#fff",
                padding: "14px 16px",
              }}
            >
              <div
                style={{
                  fontSize: 11,
                  fontWeight: 600,
                  opacity: 0.65,
                  marginBottom: 4,
                  textTransform: "uppercase",
                  letterSpacing: "0.05em",
                }}
              >
                Total a cobrar
              </div>
              <div
                style={{
                  fontSize: 22,
                  fontWeight: 800,
                  letterSpacing: "-0.03em",
                  fontVariantNumeric: "tabular-nums",
                }}
              >
                {formatMoney(totals.total)}
              </div>
            </div>
            {!linkMode && changeDue > 0.009 ? (
              <div
                style={{
                  borderRadius: 14,
                  background: "#ecfdf5",
                  border: "1px solid #a7f3d0",
                  color: "#065f46",
                  padding: "14px 16px",
                }}
              >
                <div
                  style={{
                    fontSize: 11,
                    fontWeight: 600,
                    opacity: 0.8,
                    marginBottom: 4,
                    textTransform: "uppercase",
                    letterSpacing: "0.05em",
                  }}
                >
                  Cambio
                </div>
                <div
                  style={{
                    fontSize: 22,
                    fontWeight: 800,
                    letterSpacing: "-0.03em",
                    fontVariantNumeric: "tabular-nums",
                  }}
                >
                  {formatMoney(changeDue)}
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ),
      onClose: () => {
        chargeConfirmOpenRef.current = false;
        setDataModal((p) => ({ ...p, isOpen: false }));
      },
      onConfirm: async () => {
        chargeConfirmOpenRef.current = false;
        setDataModal((p) => ({ ...p, isOpen: false }));
        await executeCharge({ paymentLink: opts?.paymentLink });
      },
    });
  }, [
    cart,
    payments,
    hasLinkPayment,
    linkPaymentIssue,
    declaredLinkProvider,
    remaining,
    changeDue,
    settlement,
    totals.total,
    customerName,
    guestPhone,
    phoneLada,
    homeDelivery,
    deliveryAddresses,
    deliveryEditor,
    cashOpen,
    charging,
    loadCashStatus,
    setDataModal,
    executeCharge,
    unitCosts,
    fetchUnitCosts,
    openCartChangesModal,
  ]);

  const chargeWithLink = useCallback(
    (provider: PosLinkProvider) => charge({ paymentLink: provider }),
    [charge],
  );

  /** Relee la venta del link (para detectar el pago confirmado por webhook). */
  const refreshPaymentLinkSale = useCallback(async (idPosSale: number) => {
    try {
      // Primero se consulta al proveedor (sin webhooks); luego se relee la venta.
      await requestPostRef.current(
        {},
        `/pos/sales/${idPosSale}/payment-link/refresh`,
        { silent: true },
      ).catch(() => undefined);
      const res = await requestGetRef.current(`/pos/sales/${idPosSale}`, {
        silent: true,
      });
      const fresh: PosSale | undefined = res?.data?.data;
      if (!fresh) return null;
      setPaymentLinkSale((prev) =>
        prev && prev.idPosSale === fresh.idPosSale ? fresh : prev,
      );
      setLastSale((prev) =>
        prev && prev.idPosSale === fresh.idPosSale ? fresh : prev,
      );
      return fresh;
    } catch {
      return null;
    }
  }, []);

  /**
   * Reintenta generar el link cuando falló al crear la venta (opcionalmente con el otro proveedor).
   * Va en silencio: el error se muestra dentro del mismo modal, sin abrir otro encima.
   */
  const regeneratePaymentLink = useCallback(
    async (idPosSale: number, provider?: PosPaymentLinkProvider) => {
      setPaymentLinkBusy(true);
      setPaymentLinkError(null);
      try {
        const res = await requestPost(
          { force: true, ...(provider ? { provider } : {}) },
          `/pos/sales/${idPosSale}/payment-link`,
          { silent: true },
        );
        const fresh: PosSale | undefined = res?.data?.data;
        if (fresh) {
          setPaymentLinkSale(fresh);
          setLastSale((prev) =>
            prev && prev.idPosSale === fresh.idPosSale ? fresh : prev,
          );
          setPaymentLinkError(null);
        }
      } catch (error) {
        const message = (error as { response?: { data?: { message?: string } }; message?: string })
          ?.response?.data?.message;
        setPaymentLinkError(message || "No se pudo generar el link de pago.");
      } finally {
        setPaymentLinkBusy(false);
      }
    },
    [requestPost],
  );

  /** Aplica la venta con el link recién regenerado (flujo con revisión previa). */
  const applyRegeneratedLink = useCallback((fresh: PosSale | undefined) => {
    if (!fresh) return;
    setPaymentLinkSale(fresh);
    setLastSale((prev) =>
      prev && prev.idPosSale === fresh.idPosSale ? fresh : prev,
    );
    setPaymentLinkError(null);
  }, []);

  const closePaymentLink = useCallback(() => {
    setPaymentLinkSale(null);
    setPaymentLinkError(null);
  }, []);

  const loadHistory = useCallback(
    async (
      page = 1,
      overrides?: {
        folio?: string;
        customer?: string;
        from?: string;
        to?: string;
        status?: string;
        cashier?: string;
      },
    ) => {
      setHistoryLoading(true);
      try {
        const folio = (overrides?.folio ?? historyFolio).trim();
        const customer = (overrides?.customer ?? historyCustomer).trim();
        const fromDay = overrides?.from ?? historyFrom;
        const toDay = overrides?.to ?? historyTo;
        const status = overrides?.status ?? historyStatus;
        const cashier = overrides?.cashier ?? historyCashier;

        const params = new URLSearchParams({
          page: String(page),
          limit: "15",
        });
        if (branchId) params.set("branchId", String(branchId));
        if (folio) params.set("folio", folio);
        if (customer) params.set("customerName", customer);
        if (status) params.set("status", status);
        if (cashier) params.set("cashierUserId", cashier);
        if (fromDay) {
          const start = new Date(`${fromDay}T00:00:00`);
          if (!Number.isNaN(start.getTime())) {
            params.set("from", start.toISOString());
          }
        }
        if (toDay) {
          const end = new Date(`${toDay}T23:59:59.999`);
          if (!Number.isNaN(end.getTime())) {
            params.set("to", end.toISOString());
          }
        }
        const res = await requestGet(`/pos/sales?${params.toString()}`, {
          silent: true,
        });
        setHistory(res?.data?.data || []);
        setHistoryPage(res?.data?.pagination?.page || page);
        setHistoryTotalPages(res?.data?.pagination?.totalPages || 0);
        setHistoryTotal(res?.data?.pagination?.total || 0);
      } catch {
        setHistory([]);
      } finally {
        setHistoryLoading(false);
      }
    },
    [
      branchId,
      historyFolio,
      historyCustomer,
      historyFrom,
      historyTo,
      historyStatus,
      historyCashier,
      requestGet,
    ],
  );

  const loadHistoryRef = useRef(loadHistory);
  loadHistoryRef.current = loadHistory;
  const historySelfSyncRef = useRef(false);
  const historySuppressLiveRef = useRef(false);
  const historyLastFetchKeyRef = useRef("");
  const historyUrlTimerRef = useRef<number | null>(null);
  const historyFetchTimerRef = useRef<number | null>(null);
  const historyFiltersRef = useRef({
    folio: historyFolio,
    customer: historyCustomer,
    from: historyFrom,
    to: historyTo,
    status: historyStatus,
    cashier: historyCashier,
  });
  historyFiltersRef.current = {
    folio: historyFolio,
    customer: historyCustomer,
    from: historyFrom,
    to: historyTo,
    status: historyStatus,
    cashier: historyCashier,
  };
  const historySearchParamsRef = useRef(searchParams);
  historySearchParamsRef.current = searchParams;

  const historyFilterFetchKey = useCallback(
    (page: number) => {
      const f = historyFiltersRef.current;
      return [
        page,
        f.folio.trim(),
        f.customer.trim(),
        f.from,
        f.to,
        f.status,
        f.cashier,
        branchId ?? "",
      ].join("|");
    },
    [branchId],
  );

  const persistHistoryFiltersUrl = useCallback(() => {
    if (historySuppressLiveRef.current) return;
    const folio = historyFiltersRef.current.folio.trim();
    const customer = historyFiltersRef.current.customer.trim();
    const from = historyFiltersRef.current.from;
    const to = historyFiltersRef.current.to;
    const status = historyFiltersRef.current.status;
    const cashier = historyFiltersRef.current.cashier;
    const sp = historySearchParamsRef.current;
    if (
      folio === (sp.get("hFolio") || "") &&
      customer === (sp.get("hCustomer") || "") &&
      from === (sp.get("hFrom") || "") &&
      to === (sp.get("hTo") || "") &&
      status === (sp.get("hStatus") || "") &&
      cashier === (sp.get("hCashier") || "")
    ) {
      return;
    }
    historySelfSyncRef.current = true;
    setQueryParams({
      hPage: null,
      hFolio: folio || null,
      hCustomer: customer || null,
      hFrom: from || null,
      hTo: to || null,
      hStatus: status || null,
      hCashier: cashier || null,
    });
  }, [setQueryParams]);

  const fetchHistoryWithLocalFilters = useCallback(
    (page = 1) => {
      if (historySuppressLiveRef.current) return;
      const folio = historyFiltersRef.current.folio.trim();
      const customer = historyFiltersRef.current.customer.trim();
      const from = historyFiltersRef.current.from;
      const to = historyFiltersRef.current.to;
      const status = historyFiltersRef.current.status;
      const cashier = historyFiltersRef.current.cashier;
      const key = historyFilterFetchKey(page);
      if (historyLastFetchKeyRef.current === key) return;
      historyLastFetchKeyRef.current = key;
      void loadHistoryRef.current(page, {
        folio,
        customer,
        from,
        to,
        status,
        cashier,
      });
    },
    [historyFilterFetchKey],
  );

  const flushHistoryLiveFilters = useCallback(() => {
    if (historyUrlTimerRef.current != null) {
      window.clearTimeout(historyUrlTimerRef.current);
      historyUrlTimerRef.current = null;
    }
    if (historyFetchTimerRef.current != null) {
      window.clearTimeout(historyFetchTimerRef.current);
      historyFetchTimerRef.current = null;
    }
    persistHistoryFiltersUrl();
    fetchHistoryWithLocalFilters(1);
  }, [persistHistoryFiltersUrl, fetchHistoryWithLocalFilters]);

  const clearHistoryFilters = useCallback(() => {
    historySuppressLiveRef.current = true;
    historyFiltersRef.current = {
      folio: "",
      customer: "",
      from: "",
      to: "",
      status: "",
      cashier: "",
    };
    setHistoryFolio("");
    setHistoryCustomer("");
    setHistoryFrom("");
    setHistoryTo("");
    setHistoryStatus("");
    setHistoryCashier("");
    historySelfSyncRef.current = true;
    historyLastFetchKeyRef.current = historyFilterFetchKey(1);
    setQueryParams({
      hPage: null,
      hFolio: null,
      hCustomer: null,
      hFrom: null,
      hTo: null,
      hStatus: null,
      hCashier: null,
    });
    void loadHistoryRef.current(1, {
      folio: "",
      customer: "",
      from: "",
      to: "",
      status: "",
      cashier: "",
    });
    window.setTimeout(() => {
      historySuppressLiveRef.current = false;
    }, 0);
  }, [setQueryParams, historyFilterFetchKey]);

  const goHistoryPage = useCallback(
    (page: number) => {
      setQueryParams({ hPage: page <= 1 ? null : page });
    },
    [setQueryParams],
  );

  const historyQueryKey = [
    searchParams.get("hPage"),
    searchParams.get("hFolio"),
    searchParams.get("hCustomer"),
    searchParams.get("hFrom"),
    searchParams.get("hTo"),
    searchParams.get("hStatus"),
    searchParams.get("hCashier"),
  ].join("|");

  useEffect(() => {
    if (tab !== "historial") return;
    if (historySelfSyncRef.current) {
      historySelfSyncRef.current = false;
      return;
    }
    const page = parseListPage(searchParams.get("hPage"));
    const folio = searchParams.get("hFolio") || "";
    const customer = searchParams.get("hCustomer") || "";
    const from = searchParams.get("hFrom") || "";
    const to = searchParams.get("hTo") || "";
    const status = searchParams.get("hStatus") || "";
    const cashier = searchParams.get("hCashier") || "";
    setHistoryFolio(folio);
    setHistoryCustomer(customer);
    setHistoryFrom(from);
    setHistoryTo(to);
    setHistoryStatus(status);
    setHistoryCashier(cashier);
    historyLastFetchKeyRef.current = [
      page,
      folio,
      customer,
      from,
      to,
      status,
      cashier,
      branchId ?? "",
    ].join("|");
    void loadHistoryRef.current(page, {
      folio,
      customer,
      from,
      to,
      status,
      cashier,
    });
  }, [tab, branchId, historyQueryKey, searchParams]);

  // Text: URL pronto (persistencia), fetch con debounce más largo
  useEffect(() => {
    if (tab !== "historial") return;
    historyUrlTimerRef.current = window.setTimeout(() => {
      historyUrlTimerRef.current = null;
      persistHistoryFiltersUrl();
    }, FILTER_URL_DEBOUNCE_MS);
    historyFetchTimerRef.current = window.setTimeout(() => {
      historyFetchTimerRef.current = null;
      persistHistoryFiltersUrl();
      fetchHistoryWithLocalFilters(1);
    }, FILTER_FETCH_DEBOUNCE_MS);
    return () => {
      if (historyUrlTimerRef.current != null) {
        window.clearTimeout(historyUrlTimerRef.current);
        historyUrlTimerRef.current = null;
      }
      if (historyFetchTimerRef.current != null) {
        window.clearTimeout(historyFetchTimerRef.current);
        historyFetchTimerRef.current = null;
      }
    };
  }, [
    tab,
    historyFolio,
    historyCustomer,
    persistHistoryFiltersUrl,
    fetchHistoryWithLocalFilters,
  ]);

  // Fechas / estado: inmediato
  useEffect(() => {
    if (tab !== "historial") return;
    persistHistoryFiltersUrl();
    fetchHistoryWithLocalFilters(1);
  }, [
    tab,
    historyFrom,
    historyTo,
    historyStatus,
    historyCashier,
    persistHistoryFiltersUrl,
    fetchHistoryWithLocalFilters,
  ]);

  // Cajeros con cobros (solo admin/support; para el cajero el backend responde 403).
  useEffect(() => {
    if (tab !== "historial" && tab !== "garantias") return;
    let cancelled = false;
    void (async () => {
      try {
        const res = await requestGetRef.current("/pos/cashiers", {
          silent: true,
        });
        if (!cancelled) setCashierOptions(res?.data?.data || []);
      } catch {
        if (!cancelled) setCashierOptions([]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [tab]);

  const loadWarranties = useCallback(
    async (
      page = 1,
      overrides?: {
        folio?: string;
        customer?: string;
        saleId?: string;
        serial?: string;
        from?: string;
        to?: string;
        cashier?: string;
      },
    ) => {
      setWarrantiesLoading(true);
      try {
        const folio = (overrides?.folio ?? warrantyFolio).trim();
        const customer = (overrides?.customer ?? warrantyCustomer).trim();
        const saleId = (overrides?.saleId ?? warrantySaleId).trim();
        const serial = (overrides?.serial ?? warrantySerial).trim();
        // No consultar por serie con 1–2 chars: evita ruido y carga inútil.
        const serialQuery =
          serial.replace(/[^a-zA-Z0-9]/g, "").length >= 3 ? serial : "";
        const fromDay = overrides?.from ?? warrantyFrom;
        const toDay = overrides?.to ?? warrantyTo;
        const cashier = overrides?.cashier ?? warrantyCashier;

        const params = new URLSearchParams({
          page: String(page),
          limit: "15",
          status: "completed",
          hasSerials: "1",
        });
        if (branchId) params.set("branchId", String(branchId));
        if (folio) params.set("folio", folio);
        if (customer) params.set("customerName", customer);
        if (saleId) params.set("saleId", saleId.replace(/^#/, ""));
        if (serialQuery) params.set("serial", serialQuery);
        if (cashier) params.set("cashierUserId", cashier);
        if (fromDay) {
          const start = new Date(`${fromDay}T00:00:00`);
          if (!Number.isNaN(start.getTime())) {
            params.set("from", start.toISOString());
          }
        }
        if (toDay) {
          const end = new Date(`${toDay}T23:59:59.999`);
          if (!Number.isNaN(end.getTime())) {
            params.set("to", end.toISOString());
          }
        }
        const res = await requestGet(`/pos/sales?${params.toString()}`, {
          silent: true,
        });
        setWarranties(res?.data?.data || []);
        setWarrantiesPage(res?.data?.pagination?.page || page);
        setWarrantiesTotalPages(res?.data?.pagination?.totalPages || 0);
        setWarrantiesTotal(res?.data?.pagination?.total || 0);
      } catch {
        setWarranties([]);
      } finally {
        setWarrantiesLoading(false);
      }
    },
    [
      branchId,
      warrantyFolio,
      warrantyCustomer,
      warrantySaleId,
      warrantySerial,
      warrantyFrom,
      warrantyTo,
      warrantyCashier,
      requestGet,
    ],
  );

  const loadWarrantiesRef = useRef(loadWarranties);
  loadWarrantiesRef.current = loadWarranties;
  const warrantySelfSyncRef = useRef(false);
  const warrantySuppressLiveRef = useRef(false);
  const warrantyLastFetchKeyRef = useRef("");
  const warrantyUrlTimerRef = useRef<number | null>(null);
  const warrantyFetchTimerRef = useRef<number | null>(null);
  const warrantyFiltersRef = useRef({
    folio: warrantyFolio,
    customer: warrantyCustomer,
    saleId: warrantySaleId,
    serial: warrantySerial,
    from: warrantyFrom,
    to: warrantyTo,
    cashier: warrantyCashier,
  });
  warrantyFiltersRef.current = {
    folio: warrantyFolio,
    customer: warrantyCustomer,
    saleId: warrantySaleId,
    serial: warrantySerial,
    from: warrantyFrom,
    to: warrantyTo,
    cashier: warrantyCashier,
  };
  const warrantySearchParamsRef = useRef(searchParams);
  warrantySearchParamsRef.current = searchParams;

  const warrantyFilterFetchKey = useCallback(
    (page: number) => {
      const f = warrantyFiltersRef.current;
      const serialNorm = f.serial.replace(/[^a-zA-Z0-9]/g, "").toUpperCase();
      return [
        page,
        f.folio.trim(),
        f.customer.trim(),
        f.saleId.trim(),
        serialNorm.length >= 3 ? serialNorm : "",
        f.from,
        f.to,
        f.cashier,
        branchId ?? "",
      ].join("|");
    },
    [branchId],
  );

  const persistWarrantyFiltersUrl = useCallback(() => {
    if (warrantySuppressLiveRef.current) return;
    const folio = warrantyFiltersRef.current.folio.trim();
    const customer = warrantyFiltersRef.current.customer.trim();
    const saleId = warrantyFiltersRef.current.saleId.trim();
    const serial = warrantyFiltersRef.current.serial.trim();
    const from = warrantyFiltersRef.current.from;
    const to = warrantyFiltersRef.current.to;
    const cashier = warrantyFiltersRef.current.cashier;
    const sp = warrantySearchParamsRef.current;
    if (
      folio === (sp.get("wFolio") || "") &&
      customer === (sp.get("wCustomer") || "") &&
      saleId === (sp.get("wSaleId") || "") &&
      serial === (sp.get("wSerial") || "") &&
      from === (sp.get("wFrom") || "") &&
      to === (sp.get("wTo") || "") &&
      cashier === (sp.get("wCashier") || "")
    ) {
      return;
    }
    warrantySelfSyncRef.current = true;
    setQueryParams({
      wPage: null,
      wFolio: folio || null,
      wCustomer: customer || null,
      wSaleId: saleId || null,
      wSerial: serial || null,
      wFrom: from || null,
      wTo: to || null,
      wCashier: cashier || null,
    });
  }, [setQueryParams]);

  const fetchWarrantiesWithLocalFilters = useCallback(
    (page = 1) => {
      if (warrantySuppressLiveRef.current) return;
      const folio = warrantyFiltersRef.current.folio.trim();
      const customer = warrantyFiltersRef.current.customer.trim();
      const saleId = warrantyFiltersRef.current.saleId.trim();
      const serial = warrantyFiltersRef.current.serial.trim();
      const from = warrantyFiltersRef.current.from;
      const to = warrantyFiltersRef.current.to;
      const cashier = warrantyFiltersRef.current.cashier;
      const key = warrantyFilterFetchKey(page);
      if (warrantyLastFetchKeyRef.current === key) return;
      warrantyLastFetchKeyRef.current = key;
      void loadWarrantiesRef.current(page, {
        folio,
        customer,
        saleId,
        serial,
        from,
        to,
        cashier,
      });
    },
    [warrantyFilterFetchKey],
  );

  const flushWarrantyLiveFilters = useCallback(() => {
    if (warrantyUrlTimerRef.current != null) {
      window.clearTimeout(warrantyUrlTimerRef.current);
      warrantyUrlTimerRef.current = null;
    }
    if (warrantyFetchTimerRef.current != null) {
      window.clearTimeout(warrantyFetchTimerRef.current);
      warrantyFetchTimerRef.current = null;
    }
    persistWarrantyFiltersUrl();
    fetchWarrantiesWithLocalFilters(1);
  }, [persistWarrantyFiltersUrl, fetchWarrantiesWithLocalFilters]);

  const clearWarrantyFilters = useCallback(() => {
    warrantySuppressLiveRef.current = true;
    warrantyFiltersRef.current = {
      folio: "",
      customer: "",
      saleId: "",
      serial: "",
      from: "",
      to: "",
      cashier: "",
    };
    setWarrantyFolio("");
    setWarrantyCustomer("");
    setWarrantySaleId("");
    setWarrantySerial("");
    setWarrantyFrom("");
    setWarrantyTo("");
    setWarrantyCashier("");
    warrantySelfSyncRef.current = true;
    warrantyLastFetchKeyRef.current = warrantyFilterFetchKey(1);
    setQueryParams({
      wPage: null,
      wFolio: null,
      wCustomer: null,
      wSaleId: null,
      wSerial: null,
      wFrom: null,
      wTo: null,
      wCashier: null,
    });
    void loadWarrantiesRef.current(1, {
      folio: "",
      customer: "",
      saleId: "",
      serial: "",
      from: "",
      to: "",
      cashier: "",
    });
    window.setTimeout(() => {
      warrantySuppressLiveRef.current = false;
    }, 0);
  }, [setQueryParams, warrantyFilterFetchKey]);

  const goWarrantiesPage = useCallback(
    (page: number) => {
      setQueryParams({ wPage: page <= 1 ? null : page });
    },
    [setQueryParams],
  );

  const warrantyQueryKey = [
    searchParams.get("wPage"),
    searchParams.get("wFolio"),
    searchParams.get("wCustomer"),
    searchParams.get("wSaleId"),
    searchParams.get("wSerial"),
    searchParams.get("wFrom"),
    searchParams.get("wTo"),
    searchParams.get("wCashier"),
  ].join("|");

  useEffect(() => {
    if (tab !== "garantias") return;
    if (warrantySelfSyncRef.current) {
      warrantySelfSyncRef.current = false;
      return;
    }
    const page = parseListPage(searchParams.get("wPage"));
    const folio = searchParams.get("wFolio") || "";
    const customer = searchParams.get("wCustomer") || "";
    const saleId = searchParams.get("wSaleId") || "";
    const serial = searchParams.get("wSerial") || "";
    const from = searchParams.get("wFrom") || "";
    const to = searchParams.get("wTo") || "";
    const cashier = searchParams.get("wCashier") || "";
    setWarrantyFolio(folio);
    setWarrantyCustomer(customer);
    setWarrantySaleId(saleId);
    setWarrantySerial(serial);
    setWarrantyFrom(from);
    setWarrantyTo(to);
    setWarrantyCashier(cashier);
    warrantyLastFetchKeyRef.current = [
      page,
      folio,
      customer,
      saleId,
      serial,
      from,
      to,
      cashier,
      branchId ?? "",
    ].join("|");
    void loadWarrantiesRef.current(page, {
      folio,
      customer,
      saleId,
      serial,
      from,
      to,
      cashier,
    });
  }, [tab, branchId, warrantyQueryKey, searchParams]);

  useEffect(() => {
    if (tab !== "garantias") return;
    warrantyUrlTimerRef.current = window.setTimeout(() => {
      warrantyUrlTimerRef.current = null;
      persistWarrantyFiltersUrl();
    }, FILTER_URL_DEBOUNCE_MS);
    warrantyFetchTimerRef.current = window.setTimeout(() => {
      warrantyFetchTimerRef.current = null;
      persistWarrantyFiltersUrl();
      fetchWarrantiesWithLocalFilters(1);
    }, FILTER_FETCH_DEBOUNCE_MS);
    return () => {
      if (warrantyUrlTimerRef.current != null) {
        window.clearTimeout(warrantyUrlTimerRef.current);
        warrantyUrlTimerRef.current = null;
      }
      if (warrantyFetchTimerRef.current != null) {
        window.clearTimeout(warrantyFetchTimerRef.current);
        warrantyFetchTimerRef.current = null;
      }
    };
  }, [
    tab,
    warrantyFolio,
    warrantyCustomer,
    warrantySaleId,
    warrantySerial,
    persistWarrantyFiltersUrl,
    fetchWarrantiesWithLocalFilters,
  ]);

  useEffect(() => {
    if (tab !== "garantias") return;
    persistWarrantyFiltersUrl();
    fetchWarrantiesWithLocalFilters(1);
  }, [
    tab,
    warrantyFrom,
    warrantyTo,
    warrantyCashier,
    persistWarrantyFiltersUrl,
    fetchWarrantiesWithLocalFilters,
  ]);

  // Al salir / recargar: no perder lo tecleado pendiente de debounce
  const flushHistoryLiveFiltersRef = useRef(flushHistoryLiveFilters);
  flushHistoryLiveFiltersRef.current = flushHistoryLiveFilters;
  const flushWarrantyLiveFiltersRef = useRef(flushWarrantyLiveFilters);
  flushWarrantyLiveFiltersRef.current = flushWarrantyLiveFilters;

  useEffect(() => {
    const flushPendingFilters = () => {
      flushHistoryLiveFiltersRef.current();
      flushWarrantyLiveFiltersRef.current();
    };
    window.addEventListener("pagehide", flushPendingFilters);
    return () => {
      window.removeEventListener("pagehide", flushPendingFilters);
      flushPendingFilters();
    };
  }, []);

  const openWarrantyDetail = useCallback(
    async (id: number) => {
      const res = await requestGet(`/pos/sales/${id}`, { silent: true });
      setWarrantyDetail(res?.data?.data || null);
    },
    [requestGet],
  );

  const openWarrantySheet = useCallback(
    (id: number) => {
      void (async () => {
        const preview = window.open("about:blank", "_blank");
        try {
          const res = await requestGet(`/pos/sales/${id}`, { silent: true });
          const sale = (res?.data?.data || null) as PosSale | null;
          if (!sale) {
            throw new Error("Venta no encontrada.");
          }
          if (sale.status !== "completed") {
            throw new Error(
              "La hoja de garantía solo aplica a ventas completadas con series entregadas.",
            );
          }
          const rows = buildWarrantyPdfRows(sale);
          if (!rows.length) {
            throw new Error(
              "Esta venta no tiene números de serie para garantía.",
            );
          }

          const { pdf } = await import("@react-pdf/renderer");
          const blob = await pdf(<WarrantySheetPdf sale={sale} />).toBlob();
          const url = URL.createObjectURL(blob);
          if (preview && !preview.closed) {
            preview.location.href = url;
          } else {
            window.open(url, "_blank", "noopener,noreferrer");
          }
          // Liberar después de que el visor cargue.
          window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
        } catch (e: any) {
          if (preview && !preview.closed) preview.close();
          setDataModal({
            isOpen: true,
            title: "Hoja de garantía",
            content:
              e?.message ||
              "No se pudo generar la hoja de garantía en PDF.",
            type: "error",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
        }
      })();
    },
    [requestGet, setDataModal],
  );

  const openDetail = useCallback(
    async (id: number) => {
      const res = await requestGet(`/pos/sales/${id}`, { silent: true });
      setDetailSale(res?.data?.data || null);
      setCancelReason("");
      cancelPasswordRef.current = "";
    },
    [requestGet],
  );

  const cancelSale = useCallback(async () => {
    if (!detailSale) return;
    if (!cancelGate.allowed) {
      setDataModal({
        isOpen: true,
        title: "Cancelación no permitida",
        content: cancelGate.reason || "No puedes cancelar esta venta.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }
    if (cancelReason.trim().length < 3) {
      setDataModal({
        isOpen: true,
        title: "Motivo requerido",
        content: "Escribe un motivo de cancelación (mín. 3 caracteres).",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }

    const reason = cancelReason.trim();
    const saleId = detailSale.idPosSale;

    const openPasswordModal = (errorMessage?: string) => {
      cancelPasswordRef.current = "";
      // Input no controlado: el content del modal global no se re-renderiza
      // con el state de usePos; value={state} dejaba el campo trabado en "".
      setDataModal({
        isOpen: true,
        title: "Confirmar cancelación",
        type: "warning",
        showActions: true,
        confirmLabel: "Cancelar venta",
        cancelLabel: "Volver",
        loading: false,
        maxWidth: "440px",
        content: (
          <div style={{ textAlign: "left", width: "100%" }}>
            <p style={{ margin: "0 0 12px", color: "#4b5563", fontSize: 15 }}>
              Se restaurará el inventario, se liberarán series y, si hubo
              efectivo, se descontará de la caja. Confirma con tu contraseña de
              administrador.
            </p>
            {errorMessage ? (
              <Alert severity="error" sx={{ mb: 1.5, textAlign: "left" }}>
                {errorMessage}
              </Alert>
            ) : null}
            <TextField
              key={`cancel-pwd-${errorMessage || "ok"}-${Date.now()}`}
              fullWidth
              size="small"
              type="password"
              label="Contraseña de administrador"
              autoComplete="current-password"
              autoFocus
              defaultValue=""
              onChange={(e) => {
                cancelPasswordRef.current = e.target.value;
              }}
              helperText="La misma contraseña con la que inicias sesión"
              error={Boolean(errorMessage)}
              inputProps={{
                "data-testid": "pos-cancel-password",
              }}
            />
          </div>
        ),
        onClose: () => {
          cancelPasswordRef.current = "";
          setDataModal((p) => ({ ...p, isOpen: false, loading: false }));
        },
        onConfirm: async () => {
          const password = cancelPasswordRef.current.trim();
          if (!password) {
            openPasswordModal(
              "Escribe tu contraseña de administrador para continuar.",
            );
            return;
          }

          setDataModal((p) => ({ ...p, loading: true }));
          setCancelling(true);
          try {
            const res = await requestPost(
              { reason, password },
              `/pos/sales/${saleId}/cancel`,
              { silent: true },
            );
            cancelPasswordRef.current = "";
            setCancelReason("");
            setDetailSale(res?.data?.data || null);
            await loadHistory(historyPage);
            void loadCashStatus();
            setDataModal({
              isOpen: true,
              title: "Venta cancelada",
              content: res?.data?.message || "Cancelación registrada.",
              type: "success",
              showActions: true,
              onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
              onConfirm: async () =>
                setDataModal((p) => ({ ...p, isOpen: false })),
            });
          } catch (error: any) {
            const apiMessage =
              error?.response?.data?.message ||
              error?.message ||
              "No se pudo cancelar la venta.";
            // Mantener modal abierto; el Alert va dentro (silent evita modal global).
            openPasswordModal(String(apiMessage));
          } finally {
            setCancelling(false);
          }
        },
      });
    };

    openPasswordModal();
  }, [
    detailSale,
    cancelGate,
    cancelReason,
    requestPost,
    loadHistory,
    historyPage,
    loadCashStatus,
    setDataModal,
  ]);

  const openTicketHtml = useCallback(async (id: number, createdAt?: string) => {
    const preview = window.open("about:blank", "_blank");
    try {
      const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
      const token = getAdminMemoryToken() || "";
      const res = await fetch(`${base}/pos/sales/${id}/ticket`, {
        credentials: "include",
        headers: token ? { Authorization: `Bearer ${token}` } : {},
      });
      if (!res.ok) {
        throw new Error("No se pudo cargar el ticket.");
      }
      const html = createdAt
        ? replaceTicketHtmlDate(await res.text(), createdAt)
        : await res.text();
      if (preview && !preview.closed) {
        preview.document.open();
        preview.document.write(html);
        preview.document.close();
      } else {
        const w = window.open("", "_blank");
        if (w) {
          w.document.write(html);
          w.document.close();
        }
      }
    } catch (e: any) {
      if (preview && !preview.closed) preview.close();
      setDataModal({
        isOpen: true,
        title: "Ticket",
        content: e?.message || "No se pudo abrir el ticket.",
        type: "error",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    }
  }, [setDataModal]);

  const printTicket = useCallback(
    async (
      saleOrId: PosSale | number,
      opts?: {
        openDrawer?: boolean;
        preferHtml?: boolean;
        createdAt?: string;
      },
    ) => {
      try {
        let sale: PosSale | null =
          typeof saleOrId === "number" ? null : saleOrId;
        if (!sale) {
          const res = await requestGet(`/pos/sales/${saleOrId}`, {
            silent: true,
          });
          sale = res?.data?.data || null;
        }
        if (!sale) throw new Error("Venta no encontrada");
        if (opts?.createdAt) {
          sale = { ...sale, createdAt: opts.createdAt };
        }

        if (opts?.preferHtml) {
          await openTicketHtml(sale.idPosSale, sale.createdAt);
          return;
        }

        try {
          await printPosTicketQz(sale, {
            openDrawer: Boolean(opts?.openDrawer),
          });
        } catch (qzErr) {
          const isPdfPrinter =
            qzErr instanceof QzPdfPrinterError ||
            isQzPdfOrVirtualPrinter(loadQzSettings().printerName);
          await openTicketHtml(sale.idPosSale, sale.createdAt);
          setDataModal({
            isOpen: true,
            title: isPdfPrinter
              ? "Usa la vista previa para imprimir"
              : "Ticket en el navegador",
            content: isPdfPrinter
              ? qzErrorMessage(qzErr) +
                " Se abrió la vista previa HTML: desde ahí puedes Imprimir o Guardar como PDF."
              : qzErrorMessage(qzErr) +
                " Se abrió el ticket HTML como respaldo.",
            type: "warning",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
        }
      } catch {
        setDataModal({
          isOpen: true,
          title: "Error",
          content: "No se pudo imprimir el ticket.",
          type: "error",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
      }
    },
    [openTicketHtml, requestGet, setDataModal],
  );

  const openTicket = useCallback(
    (id: number, opts?: { folio?: string | null; createdAt?: string }) => {
      const folioLabel = opts?.folio
        ? ` del folio ${formatPosFolio(opts.folio)}`
        : "";
      setDataModal({
        isOpen: true,
        title: "Imprimir ticket",
        content: `¿Deseas imprimir el ticket${folioLabel}?`,
        type: "info",
        showActions: true,
        confirmLabel: "Imprimir",
        cancelLabel: "Cancelar",
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => {
          setDataModal((p) => ({ ...p, isOpen: false }));
          await printTicket(id, { createdAt: opts?.createdAt });
        },
      });
    },
    [printTicket, setDataModal],
  );

  const downloadTicketPdf = useCallback(
    (id: number, opts?: { folio?: string | null; createdAt?: string }) => {
      void (async () => {
        const preview = window.open("about:blank", "_blank");
        let htmlUrl: string | null = null;
        let pdfUrl: string | null = null;
        try {
          if (preview && !preview.closed) {
            preview.document.write(
              "<!doctype html><title>Ticket</title><body style=\"font-family:system-ui;padding:24px;color:#374151\">Cargando ticket…</body>",
            );
            preview.document.close();
          }

          const base = process.env.NEXT_PUBLIC_API_URL?.replace(/\/$/, "") || "";
          const token = getAdminMemoryToken() || "";
          const res = await fetch(`${base}/pos/sales/${id}/ticket`, {
            credentials: "include",
            headers: token ? { Authorization: `Bearer ${token}` } : {},
          });
          if (!res.ok) throw new Error("No se pudo cargar el ticket.");
          const html = opts?.createdAt
            ? replaceTicketHtmlDate(await res.text(), opts.createdAt)
            : await res.text();

          // 1) Mostrar de inmediato el mismo HTML (blob:), sin esperar el PDF.
          const htmlBlob = new Blob([html], {
            type: "text/html;charset=utf-8",
          });
          htmlUrl = URL.createObjectURL(htmlBlob);
          if (!preview || preview.closed) {
            URL.revokeObjectURL(htmlUrl);
            return;
          }
          preview.location.href = htmlUrl;

          // 2) Intentar PDF; si el usuario ya cerró, no abrir otra pestaña.
          try {
            const pdfBlob = await ticketHtmlToPdfBlob(html);
            if (!preview || preview.closed) return;
            pdfUrl = URL.createObjectURL(pdfBlob);
            preview.location.href = pdfUrl;
            if (htmlUrl) {
              URL.revokeObjectURL(htmlUrl);
              htmlUrl = null;
            }
            window.setTimeout(() => {
              if (pdfUrl) URL.revokeObjectURL(pdfUrl);
            }, 60_000);
          } catch {
            // Se queda el HTML (idéntico); el usuario puede Imprimir / Guardar PDF.
          }
        } catch (e: any) {
          if (htmlUrl) URL.revokeObjectURL(htmlUrl);
          if (pdfUrl) URL.revokeObjectURL(pdfUrl);
          if (preview && !preview.closed) preview.close();
          setDataModal({
            isOpen: true,
            title: "Ticket PDF",
            content:
              e?.message || "No se pudo generar el ticket en PDF.",
            type: "error",
            showActions: true,
            onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
            onConfirm: async () =>
              setDataModal((p) => ({ ...p, isOpen: false })),
          });
        }
      })();
    },
    [setDataModal],
  );

  const refreshQzPrinters = useCallback(async () => {
    setQzBusy(true);
    try {
      const list = await listQzPrinters();
      setQzPrinters(list);
      const current = loadQzSettings();
      if (!current.printerName && list.length === 1) {
        const next = saveQzSettings({ printerName: list[0] });
        setQzSettings(next);
      }
      if (list.length === 0) {
        setDataModal({
          isOpen: true,
          title: "Sin impresoras detectadas",
          content:
            "QZ Tray respondió, pero Windows no listó ninguna impresora. " +
            "1) Instala el driver de la térmica y verifica que aparezca en " +
            "Configuración → Bluetooth y dispositivos → Impresoras. " +
            "2) Imprime una página de prueba desde Windows. " +
            "3) Deja QZ Tray abierto, permite este sitio en Site Manager y " +
            "vuelve a pulsar «Detectar impresoras».",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () =>
            setDataModal((p) => ({ ...p, isOpen: false })),
        });
      }
      return list;
    } catch (err) {
      setDataModal({
        isOpen: true,
        title: "Impresora",
        content: qzErrorMessage(err),
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return [] as string[];
    } finally {
      setQzBusy(false);
    }
  }, [setDataModal]);

  const updateQzSettings = useCallback((patch: Partial<QzPosSettings>) => {
    setQzSettings(saveQzSettings(patch));
  }, []);

  const testQzPrint = useCallback(async () => {
    setQzBusy(true);
    try {
      const sample: PosSale = {
        idPosSale: 0,
        folio: "PRUEBA-QZ",
        branchId: branchId || 0,
        branchName: "Prueba",
        branchCity: null,
        cashierUserId: 0,
        cashierName: "PCinBOX",
        customerUserId: null,
        customerName: "Cliente prueba",
        customerPhone: "+52 4771234567",
        status: "completed",
        subtotal: 100,
        discountTotal: 0,
        total: 100,
        notes: "Ticket de prueba QZ Tray",
        cancelReason: null,
        cancelledAt: null,
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        items: [
          {
            idPosSaleItem: 1,
            productId: 0,
            productName: "Producto de prueba",
            productSku: null,
            productUpc: null,
            quantity: 1,
            unitPrice: 100,
            discountPct: 0,
            lineTotal: 100,
          },
        ],
        payments: [
          {
            idPosPayment: 1,
            method: "efectivo_sucursal",
            amount: 100,
            reference: "Recibido 100.00",
            createdAt: new Date().toISOString(),
          },
        ],
      };
      await printPosTicketQz(sample, { openDrawer: false });
      setDataModal({
        isOpen: true,
        title: "Impresión enviada",
        content: "Se envió un ticket de prueba a la impresora.",
        type: "success",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    } catch (err) {
      setDataModal({
        isOpen: true,
        title: "Impresora",
        content: qzErrorMessage(err),
        type: "error",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    } finally {
      setQzBusy(false);
    }
  }, [branchId, setDataModal]);

  const testQzDrawer = useCallback(async () => {
    setQzBusy(true);
    try {
      await openCashDrawerQz();
    } catch (err) {
      setDataModal({
        isOpen: true,
        title: "Impresora",
        content: qzErrorMessage(err),
        type: "error",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    } finally {
      setQzBusy(false);
    }
  }, [setDataModal]);
  testQzDrawerRef.current = testQzDrawer;

  // Nueva clave de cobro si cambia el contenido de la venta (conservar clave si falla el POST).
  useEffect(() => {
    if (chargeLockRef.current) return;
    chargeIdempotencyKeyRef.current = null;
  }, [
    cart,
    payments,
    customerName,
    guestEmail,
    guestPhone,
    phoneLada,
    notes,
    requiredFactura,
    homeDelivery,
    deliveryAddresses,
    linkedQuoteNumber,
  ]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "F2") {
        e.preventDefault();
        searchRef.current?.focus();
      }
      if (e.key === "F4") {
        e.preventDefault();
        if (tab === "cobrar" && !charging && !chargeLockRef.current && !chargeConfirmOpenRef.current) {
          void charge();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [tab, charging, charge]);

  const searchSerials = useCallback(async () => {
    if (serialQuery.trim().length < 2) {
      setSerialHits([]);
      return;
    }
    setSerialSearching(true);
    try {
      const res = await requestGet(
        `/pos/serials/search?q=${encodeURIComponent(serialQuery.trim())}`,
        { silent: true },
      );
      setSerialHits(res?.data?.data || []);
    } catch {
      setSerialHits([]);
    } finally {
      setSerialSearching(false);
    }
  }, [serialQuery, requestGet]);

  const openSerialDetail = useCallback(
    async (serialNumber: string) => {
      try {
        const res = await requestGet(
          `/pos/serials/${encodeURIComponent(serialNumber)}`,
          { silent: true },
        );
        setSerialDetail(res?.data?.data || null);
        setRmaNotes("");
      } catch {
        setSerialDetail(null);
      }
    },
    [requestGet],
  );

  const markRma = useCallback(async () => {
    if (!serialDetail) return;
    setRmaBusy(true);
    try {
      const res = await requestPost(
        {
          serialNumber: serialDetail.serialNumber,
          notes: rmaNotes || null,
        },
        "/pos/serials/rma",
      );
      setSerialDetail(res?.data?.data || null);
      await searchSerials();
      setDataModal({
        isOpen: true,
        title: "RMA registrado",
        content: res?.data?.message || "Serie marcada como RMA.",
        type: "success",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    } catch {
      // handled
    } finally {
      setRmaBusy(false);
    }
  }, [serialDetail, rmaNotes, requestPost, searchSerials, setDataModal]);

  const registerSerial = useCallback(async () => {
    const productId = Number(newSerialProductId);
    const serialNumber = newSerialNumber.trim();
    if (!Number.isSafeInteger(productId) || productId <= 0 || !serialNumber) {
      setDataModal({
        isOpen: true,
        title: "Datos incompletos",
        content: "Indica id de producto y número de serie.",
        type: "warning",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
      return;
    }
    setNewSerialBusy(true);
    try {
      await requestPost(
        {
          productId,
          serialNumber,
          branchId: branchId || null,
        },
        "/pos/serials",
      );
      setNewSerialNumber("");
      setSerialQuery(serialNumber);
      await searchSerials();
      setDataModal({
        isOpen: true,
        title: "Serie registrada",
        content: "Quedó como disponible en inventario serializado.",
        type: "success",
        showActions: true,
        onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
        onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
      });
    } catch {
      // handled
    } finally {
      setNewSerialBusy(false);
    }
  }, [
    newSerialProductId,
    newSerialNumber,
    branchId,
    requestPost,
    searchSerials,
    setDataModal,
  ]);

  const toggleRequiresSerial = useCallback(
    async (lineKey: string, productId: number, requiresSerial: boolean) => {
      const line = cart.find((l) => l.key === lineKey);
      if (line?.isManual) {
        setCart((prev) =>
          prev.map((l) =>
            l.key === lineKey ? { ...l, requiresSerial } : l,
          ),
        );
        return;
      }
      if (!isAdmin) {
        setDataModal({
          isOpen: true,
          title: "Sin permiso",
          content: "Solo un administrador puede marcar serie obligatoria en catálogo.",
          type: "warning",
          showActions: true,
          onClose: () => setDataModal((p) => ({ ...p, isOpen: false })),
          onConfirm: async () => setDataModal((p) => ({ ...p, isOpen: false })),
        });
        return;
      }
      try {
        await requestPost(
          { requiresSerial },
          `/pos/products/${productId}/serial-config`,
        );
        setCart((prev) =>
          prev.map((l) =>
            l.key === lineKey ? { ...l, requiresSerial } : l,
          ),
        );
      } catch {
        // handled
      }
    },
    [cart, isAdmin, requestPost, setDataModal],
  );

  const [inventoryRows, setInventoryRows] = useState<
    Array<{
      idInventoryMovement: number;
      productName: string | null;
      productSku: string | null;
      branchName: string | null;
      delta: number;
      reason: string;
      refType: string | null;
      refId: string | null;
      note: string | null;
      createdAt: string;
    }>
  >([]);
  const [inventoryLoading, setInventoryLoading] = useState(false);

  const loadInventory = useCallback(async () => {
    setInventoryLoading(true);
    try {
      const params = new URLSearchParams({ page: "1", limit: "40" });
      if (branchId) params.set("branchId", String(branchId));
      if (inventoryReason) params.set("reason", inventoryReason);
      const res = await requestGet(`/pos/inventory/movements?${params}`, {
        silent: true,
      });
      setInventoryRows(res?.data?.data || []);
    } catch {
      setInventoryRows([]);
    } finally {
      setInventoryLoading(false);
    }
  }, [branchId, inventoryReason, requestGet]);

  return {
    hydrated,
    draftReady,
    isAdmin,
    maxDiscount,
    cancelGate,
    tab,
    setTab,
    branches,
    branchId,
    setBranchId,
    search,
    setSearch,
    hits,
    searching,
    searchRef,
    cart,
    cartSearch,
    setCartSearch,
    cartPageItems,
    cartFilteredTotal,
    cartPage,
    cartTotalPages,
    cartPageSize: CART_PAGE_SIZE,
    goCartPage,
    addProduct,
    addManualLine,
    updateLine,
    removeLine,
    setLineSerial,
    clearCart,
    requestClearCart,
    manualCapture,
    setManualCapture,
    customerName,
    setCustomerName,
    guestEmail,
    setGuestEmail,
    phoneLada,
    setPhoneLada,
    guestPhone,
    setGuestPhone,
    emailValid: isValidEmailFormat(guestEmail),
    phoneValid: isValidPhoneDigits(guestPhone),
    payments,
    addPayment,
    updatePayment,
    removePayment,
    notes,
    setNotes,
    requiredFactura,
    setRequiredFactura,
    homeDelivery,
    setHomeDelivery: (enabled: boolean) => {
      setHomeDelivery(enabled);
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
      setDeliveryEditor((current) =>
        current
          ? { ...current, form: normalizePosDeliveryForm({ ...next, id: current.form.id }) }
          : current,
      );
      setDeliveryErrors({});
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
    deliveryErrors,
    quoteInput,
    setQuoteInput,
    linkedQuoteNumber,
    quoteLoading,
    loadQuote,
    clearLinkedQuote,
    quotePageAlert,
    dismissQuotePageAlert,
    saleInput,
    setSaleInput,
    linkedPosFolio,
    saleLoading,
    loadPosFolio,
    clearLinkedPosFolio,
    salePageAlert,
    dismissSalePageAlert,
    reservationInput,
    setReservationInput,
    linkedReservationRef,
    reservationLoading,
    loadReservationFolio,
    clearLinkedReservation,
    reservationPageAlert,
    dismissReservationPageAlert,
    importPageAlert,
    dismissImportPageAlert,
    loadDetectedImport,
    totals,
    cartCostSummary,
    paidSum,
    remaining,
    changeDue,
    settlement,
    charging,
    charge,
    chargeWithLink,
    hasLinkPayment,
    linkPaymentIssue,
    declaredLinkProvider,
    paymentLinkSale,
    paymentLinkError,
    paymentLinkBusy,
    refreshPaymentLinkSale,
    regeneratePaymentLink,
    applyRegeneratedLink,
    closePaymentLink,
    lastSale,
    ticketOpen,
    setTicketOpen,
    openTicket,
    downloadTicketPdf,
    printTicket,
    qzSettings,
    qzPrinters,
    qzBusy,
    refreshQzPrinters,
    updateQzSettings,
    testQzPrint,
    testQzDrawer,
    history,
    historyLoading,
    historyPage,
    historyTotalPages,
    historyTotal,
    historyFolio,
    setHistoryFolio,
    historyCustomer,
    setHistoryCustomer,
    historyFrom,
    setHistoryFrom,
    historyTo,
    setHistoryTo,
    historyStatus,
    setHistoryStatus,
    historyCashier,
    setHistoryCashier,
    cashierOptions,
    loadHistory,
    goHistoryPage,
    clearHistoryFilters,
    warranties,
    warrantiesLoading,
    warrantiesPage,
    warrantiesTotalPages,
    warrantiesTotal,
    warrantyFolio,
    setWarrantyFolio,
    warrantyCustomer,
    setWarrantyCustomer,
    warrantySaleId,
    setWarrantySaleId,
    warrantySerial,
    setWarrantySerial,
    warrantyFrom,
    setWarrantyFrom,
    warrantyTo,
    setWarrantyTo,
    warrantyCashier,
    setWarrantyCashier,
    loadWarranties,
    goWarrantiesPage,
    clearWarrantyFilters,
    warrantyDetail,
    setWarrantyDetail,
    openWarrantyDetail,
    openWarrantySheet,
    detailSale,
    setDetailSale,
    openDetail,
    cancelReason,
    setCancelReason,
    cancelSale,
    cancelling,
    lineTotal,
    cashOpen,
    cashSession,
    cashExpected,
    cashPaymentSummary,
    cashLoading,
    cashSync,
    cashSyncMessage,
    cashSessions,
    cashSessionsPage,
    cashSessionsTotalPages,
    cashSessionsTotal,
    cashSessionsLoading,
    loadCashSessions,
    goCashSessionsPage,
    openingFloat,
    setOpeningFloat,
    closingCounted,
    setClosingCounted,
    differenceReason,
    setDifferenceReason,
    cashMoveAmount,
    setCashMoveAmount,
    cashMoveReason,
    setCashMoveReason,
    cashNotes,
    setCashNotes,
    cashBusy,
    openCash,
    addCashMovement,
    closeCash,
    closeCashBlind,
    openCashSessionDetail,
    cashSessionDetail,
    setCashSessionDetail,
    cashSessionDetailLoading,
    hasCashPayment,
    loadCashStatus,
    serialQuery,
    setSerialQuery,
    serialHits,
    serialSearching,
    searchSerials,
    serialDetail,
    setSerialDetail,
    openSerialDetail,
    rmaNotes,
    setRmaNotes,
    markRma,
    rmaBusy,
    newSerialProductId,
    setNewSerialProductId,
    newSerialNumber,
    setNewSerialNumber,
    newSerialBusy,
    registerSerial,
    toggleRequiresSerial,
    inventoryRows,
    inventoryLoading,
    inventoryReason,
    setInventoryReason,
    loadInventory,
  };
}
