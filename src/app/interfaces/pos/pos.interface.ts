export type PosPaymentMethod =
  | "efectivo_sucursal"
  | "tarjeta_sucursal"
  | "tarjeta_credito_sucursal"
  | "tarjeta_debito_sucursal"
  | "transferencia_bancaria"
  | "openpay_link"
  | "mercadopago_link"
  | "otro";

export type PosSaleStatus = "completed" | "cancelled" | "pending_payment";

export type PosCashSessionStatus = "open" | "closed";

export type PosCashMovementType =
  | "cash_in"
  | "cash_out"
  | "sale_cash"
  | "sale_cash_void";

export type PosCashMovement = {
  idCashMovement: number;
  type: PosCashMovementType;
  amount: number;
  reason: string | null;
  posSaleId: number | null;
  userId: number;
  userName: string | null;
  createdAt: string;
};

export type PosCashSession = {
  idCashSession: number;
  branchId: number;
  branchName: string | null;
  branchCity: string | null;
  openedByUserId: number;
  openedByName: string | null;
  closedByUserId: number | null;
  closedByName: string | null;
  status: PosCashSessionStatus;
  openingFloat: number;
  closingCounted: number | null;
  expectedCash: number | null;
  difference: number | null;
  differenceReason?: string | null;
  notes: string | null;
  openedAt: string;
  closedAt: string | null;
  movementsTotal?: number;
  movements?: PosCashMovement[];
};

export type PosCashPaymentSummary = {
  salesCount: number;
  salesTotal: number;
  cancelledCount?: number;
  byMethod: Partial<Record<PosPaymentMethod, number>>;
};

export type PosBranch = {
  idBranche: number;
  name: string | null;
  city: string | null;
  providerId: number;
  providerName?: string | null;
  label: string;
};

export type PosBranchStock = {
  branchId: number;
  name: string | null;
  city: string | null;
  providerId: number;
  providerName: string | null;
  stock: number;
  label: string;
};

export type PosProductHit = {
  idProduct: number;
  idProductExt: string | null;
  name: string;
  price: number;
  stockGlobal: number;
  stockBranch: number;
  sku: string | null;
  upc: string | null;
  marca: string | null;
  category?: string | null;
  image_url: unknown;
  requiresSerial?: boolean;
  warrantyMonths?: number | null;
  warrantyMode?: string | null;
  /** PC gamer / estaciones (provider 1 → 1 año fijo). */
  isPC?: boolean;
  /** Etiqueta corta: PC Gamer Pro, Workstation, etc. */
  pcLabel?: string | null;
  providerId?: number;
  providerName?: string | null;
  stocksByBranch?: PosBranchStock[];
  suggestedBranchId?: number | null;
  /** false cuando no hay existencia vendible en ninguna bodega POS. */
  inStock?: boolean;
  score: number;
};

/** Sin stock vendible (product_stock / products.stock) — los 3 proveedores. */
export function isPosProductOutOfStock(
  hit: Pick<
    PosProductHit,
    "stockGlobal" | "stocksByBranch" | "inStock" | "providerId"
  >,
): boolean {
  if (typeof hit.inStock === "boolean") return !hit.inStock;
  const stocks = hit.stocksByBranch || [];
  if (stocks.length > 0) {
    return stocks.every((s) => Number(s.stock) <= 0);
  }
  return Number(hit.stockGlobal) <= 0;
}

export type PosCustomerHit = {
  idUser: number;
  name: string;
  lastname: string | null;
  email: string;
  phone: string | null;
  label: string;
};

/** Datos de equipo / falla capturados en servicio POS sin catálogo. */
export type PosServiceEquipmentRow = {
  quantity: number;
  description: string;
  serialNumber: string;
  physicalCondition: string;
};

export type PosServiceIntake = {
  serviceType: string;
  equipment: PosServiceEquipmentRow[];
  failureOrRequestedService: string;
  technicalObservationsOnReceipt: string;
};

export const POS_PHYSICAL_CONDITION_PRESETS = [
  "Buen estado",
  "Rayones leves",
  "Golpes / abolladuras",
  "Faltan piezas",
  "No enciende",
  "Otro",
] as const;

export const POS_SERVICE_TYPE_PRESETS = [
  "Mantenimiento",
  "Revisión",
  "Ensamble",
  "Instalación",
  "Diagnóstico",
  "Otro",
] as const;

export type PosCartLine = {
  key: string;
  productId: number;
  name: string;
  sku: string | null;
  upc: string | null;
  unitPrice: number;
  quantity: number;
  discountPct: number;
  /** Bodega de origen del stock (por proveedor). */
  branchId: number | null;
  branchLabel: string | null;
  stockBranch: number;
  stocksByBranch: PosBranchStock[];
  imageUrl?: string | null;
  requiresSerial: boolean;
  warrantyMonths: number | null;
  /** months | none | service_center — solo editable en componentes PCinBOX */
  warrantyMode?: string | null;
  /** months | years cuando warrantyMode=months */
  warrantyUnit?: "months" | "years" | null;
  /** PC gamer / estación */
  isPC?: boolean;
  serials: string[];
  /** Captura libre (no está en catálogo / no descuenta stock). */
  isManual?: boolean;
  /** product = artículo; service = mantenimiento/revisión/etc. */
  manualKind?: "product" | "service";
  /** Intake de taller cuando manualKind=service. */
  serviceIntake?: PosServiceIntake | null;
  /** Proveedor del catálogo; solo providerId=1 descuenta stock. */
  providerId?: number | null;
  /**
   * Línea manual que viene de un producto de catálogo (prov. 2/3) agregado
   * «de todos modos»: de aquí salen inversión y margen internos.
   */
  costSourceProductId?: number | null;
  /**
   * Precio fijado desde cotización: no lo pisa el cron y al cobrar se envía
   * useQuotePrice para validar contra linesJson.
   */
  quotePriceLocked?: boolean;
  /** Precio fijado desde un folio POS importado. */
  folioPriceLocked?: boolean;
  /** Precio de catálogo al importar (para restaurar si se quita el vínculo). */
  catalogUnitPrice?: number;
  /** El socket avisó que el producto se desactivó en el catálogo. */
  catalogInactive?: boolean;
};

export type PosProductSerial = {
  idProductSerial: number;
  productId: number;
  productName: string | null;
  productSku: string | null;
  serialNumber: string;
  branchId: number | null;
  branchName: string | null;
  status: "available" | "sold" | "rma" | "returned";
  posSaleId: number | null;
  folio: string | null;
  customerUserId: number | null;
  customerName: string | null;
  soldAt: string | null;
  warrantyMonths: number | null;
  warrantyMode?: string | null;
  warrantyExpiresAt: string | null;
  notes: string | null;
};

export type PosPaymentLine = {
  id: string;
  method: PosPaymentMethod;
  /** `null` = input vacío (aún no capturado). */
  amount: number | null;
  reference: string;
};

/** Efectivo y «Otro» pueden exceder el total (cambio); tarjeta/transferencia no. */
export function paymentAllowsChange(method: PosPaymentMethod | string): boolean {
  return method === "efectivo_sucursal" || method === "otro";
}

/** Asienta pagos: efectivo/Otro pueden exceder (cambio); tarjeta/transferencia no. */
export function settlePosPayments(
  total: number,
  payments: Array<{ method: PosPaymentMethod; amount: number | null }>,
) {
  const round = (n: number) => Math.round((Number(n) + Number.EPSILON) * 100) / 100;
  let nonCashSum = 0;
  let cashReceived = 0;
  for (const p of payments) {
    const amt = Number(p.amount) || 0;
    if (!Number.isFinite(amt) || amt < 0) continue;
    if (paymentAllowsChange(p.method)) {
      cashReceived = round(cashReceived + amt);
    } else {
      nonCashSum = round(nonCashSum + amt);
    }
  }
  const safeTotal = round(Math.max(0, Number(total) || 0));
  const nonCashOverpay = round(Math.max(0, nonCashSum - safeTotal));
  const cashDue = round(Math.max(0, safeTotal - Math.min(nonCashSum, safeTotal)));
  const appliedCash = round(Math.min(cashReceived, cashDue));
  const changeDue = round(Math.max(0, cashReceived - cashDue));
  const paidApplied = round(Math.min(nonCashSum, safeTotal) + appliedCash);
  const remaining = round(Math.max(0, safeTotal - paidApplied));
  return {
    nonCashSum,
    cashReceived,
    cashDue,
    changeDue,
    paidApplied,
    remaining,
    nonCashOverpay,
    balanced: remaining <= 0.009 && nonCashOverpay <= 0.009,
  };
}

/**
 * Resumen interno de inversión (solo proveedores 2/3).
 * Nunca imprimir en ticket ni en la hoja de garantía.
 */
export type PosCostSummary = {
  lines: number;
  units: number;
  /** Σ (products_providers.price + 16% IVA) × cantidad */
  investment: number;
  /** Cobrado − 3% de comisión de pago en línea − investment (puede ser negativa). */
  profitMargin: number;
  /** Σ importe cobrado (precio cotización/manual con descuento) de esas líneas */
  totalCost: number;
};

export type PosUnitCost = {
  productId: number;
  costUnit: number;
  profitMarginUnit: number;
  catalogPriceUnit: number;
};

export type PosSale = {
  idPosSale: number;
  folio: string;
  costSummary?: PosCostSummary | null;
  branchId: number;
  branchName: string | null;
  branchCity: string | null;
  cashierUserId: number;
  cashierName: string | null;
  /** Nombre real de quien cobró (cashierName es la marca "PCinBOX"). */
  cashierRealName?: string | null;
  /** Rol de quien cobró (admin | support | cashier). */
  cashierRole?: string | null;
  customerUserId: number | null;
  customerName: string | null;
  status: PosSaleStatus;
  subtotal: number;
  discountTotal: number;
  total: number;
  notes: string | null;
  /** 1 = requiere factura; 0 = no */
  requiredFactura?: number;
  cancelReason: string | null;
  cancelledAt: string | null;
  customerEmail?: string | null;
  customerPhone?: string | null;
  paymentLinkUrl?: string | null;
  /** ISO; el link de pago vence 15 min después de crearse. */
  paymentLinkExpiresAt?: string | null;
  checkoutLinkUrl?: string | null;
  linkReferencia?: string | null;
  /** Código de 6 dígitos que el cliente debe escribir al abrir el link (se le da por separado). */
  paymentLinkCode?: string | null;
  idLinkPago?: number | null;
  cashSessionId?: number | null;
  quoteNumber?: string | null;
  /** Folio importado al cobrar; ticket compacto (nombre/cantidad/serie). */
  sourceFolio?: string | null;
  /** Domicilios de la venta. El primero también queda en deliveryAddress. */
  deliveryAddresses?: Array<{
    street: string;
    noExt: string;
    noInt: string | null;
    postalCode: string;
    cologne: string;
    city: string;
    state: string;
    country: string;
    shippingCost: number;
  }> | null;
  /** Primer domicilio. Las ventas anteriores solo traen este campo. */
  deliveryAddress?: {
    street: string;
    noExt: string;
    noInt: string | null;
    postalCode: string;
    cologne: string;
    city: string;
    state: string;
    country: string;
    shippingCost: number;
  } | null;
  createdAt: string;
  updatedAt: string;
  items: Array<{
    idPosSaleItem: number;
    productId: number;
    branchId?: number | null;
    branchName?: string | null;
    branchCity?: string | null;
    branchLabel?: string | null;
    providerId?: number | null;
    productName: string;
    productSku: string | null;
    productUpc: string | null;
    productImage?: string | null;
    quantity: number;
    unitPrice: number;
    discountPct: number;
    lineTotal: number;
    warrantyMonths?: number | null;
    warrantyMode?: string | null;
    serials?: Array<{
      idProductSerial: number;
      serialNumber: string;
      status: string;
      warrantyMonths: number | null;
      warrantyMode?: string | null;
      warrantyExpiresAt: string | null;
    }>;
    /** Intake de taller (servicios POS). */
    serviceIntake?: PosServiceIntake | null;
    costUnit?: number | null;
    profitMarginUnit?: number | null;
    catalogPriceUnit?: number | null;
  }>;
  payments: Array<{
    idPosPayment: number;
    method: PosPaymentMethod;
    amount: number;
    reference: string | null;
    createdAt: string;
  }>;
  events?: Array<{
    idPosSaleEvent: number;
    eventType: string;
    reason: string | null;
    payload: unknown;
    userId: number | null;
    createdAt: string;
  }>;
};

export const POS_PAYMENT_LABELS: Record<PosPaymentMethod, string> = {
  efectivo_sucursal: "Efectivo en caja",
  tarjeta_sucursal: "Tarjeta",
  tarjeta_credito_sucursal: "Tarjeta de crédito",
  tarjeta_debito_sucursal: "Tarjeta de débito",
  transferencia_bancaria: "Transferencia bancaria",
  openpay_link: "Link de pago OpenPay",
  mercadopago_link: "Link de pago Mercado Pago",
  otro: "Otro",
};

/** Etiqueta para UI / ticket / historial (Otro incluye el texto capturado). */
export function formatPosPaymentLabel(
  method: PosPaymentMethod | string,
  reference?: string | null,
): string {
  if (method === "otro") {
    const raw = String(reference || "").trim();
    // Quitar metadatos Recibido/Cambio del label legible.
    const detail = raw
      .replace(/\s*·\s*Recibido\s+[\d.]+/gi, "")
      .replace(/\s*·\s*Cambio\s+[\d.]+/gi, "")
      .replace(/\s*Recibido\s+[\d.]+/gi, "")
      .replace(/\s*Cambio\s+[\d.]+/gi, "")
      .replace(/^\s*·\s*|\s*·\s*$/g, "")
      .trim();
    return detail ? `Otro: ${detail}` : "Otro";
  }
  return (
    POS_PAYMENT_LABELS[method as PosPaymentMethod] || String(method || "")
  );
}

/** Métodos disponibles al cobrar (sin OpenPay link ni legado). */
export const POS_PAYMENT_OPTIONS: PosPaymentMethod[] = [
  "efectivo_sucursal",
  "tarjeta_credito_sucursal",
  "tarjeta_debito_sucursal",
  "transferencia_bancaria",
  "mercadopago_link",
  "openpay_link",
  "otro",
];

export const POS_PHONE_LADAS = [
  "+52",
  "+1",
  "+34",
  "+54",
  "+57",
  "+56",
  "+51",
  "+58",
] as const;

export const POS_CASH_MOVEMENT_LABELS: Record<PosCashMovementType, string> = {
  cash_in: "Meter efectivo",
  cash_out: "Sacar efectivo",
  sale_cash: "Venta en efectivo",
  sale_cash_void: "Cancelación (efectivo)",
};

export const SELLER_MAX_DISCOUNT_PCT = 3;

/** Fecha calendario YYYY-MM-DD en America/Mexico_City. */
export function calendarDateInMexicoCity(isoOrDate: string | Date): string {
  const d = typeof isoOrDate === "string" ? new Date(isoOrDate) : isoOrDate;
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "America/Mexico_City",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(d);
}

/**
 * Reglas de cancelación alineadas con el API:
 * - admin (override): cualquier venta no cancelada
 * - support: pending_payment siempre; completed solo mismo día CDMX
 */
export function canCancelPosSale(params: {
  status: PosSaleStatus;
  createdAt: string;
  canCancel: boolean;
  canOverride: boolean;
}): { allowed: boolean; reason: string | null } {
  if (params.status === "cancelled") {
    return { allowed: false, reason: "La venta ya está cancelada" };
  }
  if (!params.canCancel) {
    return { allowed: false, reason: "No tienes permiso para cancelar ventas" };
  }
  if (params.canOverride) {
    return { allowed: true, reason: null };
  }
  if (params.status === "pending_payment") {
    return { allowed: true, reason: null };
  }
  if (params.status === "completed") {
    const saleDay = calendarDateInMexicoCity(params.createdAt);
    const today = calendarDateInMexicoCity(new Date());
    if (saleDay === today) return { allowed: true, reason: null };
    return {
      allowed: false,
      reason:
        "Como soporte solo puedes cancelar ventas completadas del mismo día. Solicita override a un administrador.",
    };
  }
  return { allowed: false, reason: "No se puede cancelar esta venta" };
}

export type PosPaymentLinkProvider = "mercadopago" | "openpay";

export type PosPaymentLinkStatus =
  | "pending"
  | "paid"
  | "expired"
  | "cancelled"
  | "no_link";

export const POS_PAYMENT_LINK_STATUS_LABELS: Record<PosPaymentLinkStatus, string> = {
  pending: "Pendiente",
  paid: "Pagado",
  expired: "Vencido",
  cancelled: "Cancelado",
  no_link: "Sin link",
};

export const POS_PAYMENT_LINK_PROVIDER_LABELS: Record<PosPaymentLinkProvider, string> = {
  mercadopago: "Mercado Pago",
  openpay: "OpenPay",
};

export type PosPaymentLinkRow = {
  idPosSale: number;
  folio: string;
  customerName: string | null;
  customerEmail: string | null;
  customerPhone: string | null;
  total: number;
  provider: PosPaymentLinkProvider;
  linkStatus: PosPaymentLinkStatus;
  /** El link venció o fue rechazado: se puede generar otro (incluso con el otro proveedor). */
  canReplace?: boolean;
  /** Pago recibido con la venta ya cancelada: reembolsado o pendiente de reembolso manual. */
  lateAlert?: "refunded" | "unrefunded" | null;
  saleStatus: PosSaleStatus;
  paymentLinkUrl: string | null;
  linkReferencia: string | null;
  /** Código de verificación del link (solo mientras está pendiente). */
  paymentLinkCode?: string | null;
  /** Pagos (meses) del cobro con tarjeta: 1 = una sola exhibición. */
  installments?: number | null;
  /** Contracargo confirmado o disputa abierta por el titular sobre el pago. */
  chargeback?: "chargeback" | "dispute" | null;
  createdAt: string;
  expiresAt: string | null;
  paidAt: string | null;
  payMethodLabel: string | null;
  /** Tarjeta/marca/últimos 4, saldo, transferencia o efectivo. */
  payMethodDetail: string | null;
  failureReason: string | null;
  cashierName: string | null;
};

export type PosPaymentLinkSummary = Record<PosPaymentLinkStatus, number> & {
  paidAmount: number;
  /** Pagos de ventas canceladas que siguen sin reembolsarse. */
  unrefunded: number;
};

/** Revisión previa a regenerar un link vencido (productos, existencias y precios). */
export type PosLinkRevalIssue = "price_changed" | "unavailable" | "no_stock";

export type PosLinkRevalLine = {
  idPosSaleItem: number;
  name: string;
  quantity: number;
  /** null = la línea sigue vigente tal cual. */
  issue: PosLinkRevalIssue | null;
  sku?: string | null;
  image?: string | null;
  description?: string | null;
  unitPrice?: number;
  lineTotal?: number;
  oldPrice?: number;
  newPrice?: number;
  available?: number;
  oldLineTotal?: number;
  newLineTotal?: number;
  /** Sin existencia suficiente pero con ≥ 1 disponible: se puede ajustar la cantidad. */
  canAdjust?: boolean;
  adjustedLineTotal?: number;
  /** Tiene series asignadas: no se ajusta sola. */
  locked?: boolean;
};

export type PosLinkLineAction = "adjust" | "remove";

export type PosLinkRevalReport = {
  blocked: boolean;
  /** Tras quitar/ajustar lo que tiene problema queda al menos una línea. */
  viable: boolean;
  priceChanged: boolean;
  lines: PosLinkRevalLine[];
  oldTotal: number;
  newTotal: number;
};
