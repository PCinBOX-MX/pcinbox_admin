import { warrantyCoverageLabel } from "../punto-de-venta/posWarranty";

export type QuoteServiceEquipment = {
  quantity: number;
  description: string;
  serialNumber: string;
  physicalCondition: string;
};

/**
 * Servicio sin catálogo dentro de una cotización.
 * Es el mismo intake que pide el POS: al importar, el servicio entra al carrito
 * ya completo y se puede cobrar sin volver a capturarlo.
 */
export type QuoteServiceDetail = {
  serviceType: string;
  equipment: QuoteServiceEquipment[];
  failureOrRequestedService: string;
  technicalObservationsOnReceipt: string;
  warrantyMode: "months" | "none" | "service_center";
  /** Cantidad en la unidad elegida (warrantyUnit). */
  warrantyMonths: number | null;
  warrantyUnit: "months" | "years" | null;
};

export function quoteServiceWarrantyLabel(service: QuoteServiceDetail): string {
  if (service.warrantyMode !== "months") {
    return warrantyCoverageLabel(service.warrantyMode, null);
  }
  const amount = Number(service.warrantyMonths) || 0;
  return warrantyCoverageLabel(
    "months",
    service.warrantyUnit === "years" ? amount * 12 : amount,
  );
}

/** Lo que el cliente ve del servicio en el PDF completo. Sin series ni estado físico. */
export function quoteServicePdfDetail(service: QuoteServiceDetail): {
  description: string;
  caracteristicas: Array<{ prop: string; value: string }>;
} {
  const equipment = service.equipment
    .map((row) => `${row.quantity} × ${row.description}`)
    .join(", ");
  return {
    description: service.failureOrRequestedService.slice(0, 600),
    caracteristicas: [
      ...(equipment
        ? [{ prop: "Equipo", value: equipment.slice(0, 300) }]
        : []),
      { prop: "Garantía", value: quoteServiceWarrantyLabel(service) },
    ],
  };
}

/** Acepta lo que llegue del servidor o del borrador; null si no es usable. */
export function normalizeQuoteService(raw: unknown): QuoteServiceDetail | null {
  if (!raw || typeof raw !== "object") return null;
  const value = raw as Record<string, unknown>;
  const equipment = (Array.isArray(value.equipment) ? value.equipment : [])
    .map((item) => {
      if (!item || typeof item !== "object") return null;
      const row = item as Record<string, unknown>;
      const description = String(row.description ?? "").trim().slice(0, 300);
      if (!description) return null;
      return {
        quantity: Math.min(
          999,
          Math.max(1, Math.round(Number(row.quantity) || 1)),
        ),
        description,
        serialNumber: String(row.serialNumber ?? "").trim().slice(0, 120),
        physicalCondition: String(row.physicalCondition ?? "")
          .trim()
          .slice(0, 200),
      };
    })
    .filter((row): row is QuoteServiceEquipment => Boolean(row))
    .slice(0, 20);
  const failure = String(value.failureOrRequestedService ?? "").trim();
  const mode = String(value.warrantyMode ?? "").trim();
  if (equipment.length < 1 || failure.length < 2) return null;
  if (mode !== "months" && mode !== "none" && mode !== "service_center") {
    return null;
  }
  const amount = Math.round(Number(value.warrantyMonths));
  if (mode === "months" && (!Number.isFinite(amount) || amount <= 0)) {
    return null;
  }
  return {
    serviceType: String(value.serviceType ?? "").trim().slice(0, 180),
    equipment,
    failureOrRequestedService: failure.slice(0, 4000),
    technicalObservationsOnReceipt: String(
      value.technicalObservationsOnReceipt ?? "",
    )
      .trim()
      .slice(0, 4000),
    warrantyMode: mode,
    warrantyMonths: mode === "months" ? amount : null,
    warrantyUnit:
      mode === "months" ? (value.warrantyUnit === "years" ? "years" : "months") : null,
  };
}
