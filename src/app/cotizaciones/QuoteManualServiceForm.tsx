"use client";

import { MenuItem, TextField } from "@mui/material";
import { Plus, Trash2 } from "lucide-react";
import { useRef, useState } from "react";
import PosNumberField from "../punto-de-venta/PosNumberField";
import CatalogWarrantyFields from "../shared/components/especific/CatalogWarrantyFields";
import {
  POS_PHYSICAL_CONDITION_PRESETS,
  POS_SERVICE_TYPE_PRESETS,
} from "../interfaces/pos/pos.interface";
import {
  catalogWarrantyToPayload,
  validateCatalogWarranty,
  type CatalogWarrantyState,
} from "../shared/utils/catalogWarranty";
import { PROVIDER_PCINBOX } from "../constants/providers.constants";
import { adminFieldSx } from "../theme/adminFieldSx";
import styles from "./generar.module.css";
import posStyles from "../punto-de-venta/punto-de-venta.module.css";
import type { QuoteServiceDetail } from "./quoteService";
import type { QuoteCatalogProduct } from "./useGenerarCotizacion";
import { readManualImage } from "./manualImage";
import { MANUAL_PRODUCT_IMAGE } from "./pdf/manualProductImage";

type EquipRow = {
  key: string;
  quantity: string;
  description: string;
  serialNumber: string;
  conditionPreset: string;
  conditionOther: string;
};

const WARRANTY_OPTS = { providerId: PROVIDER_PCINBOX, isPC: 0 };

function newEquipRow(): EquipRow {
  return {
    key: `eq-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    quantity: "1",
    description: "",
    serialNumber: "",
    conditionPreset: POS_PHYSICAL_CONDITION_PRESETS[0],
    conditionOther: "",
  };
}

type Props = {
  busy: boolean;
  onSubmit: (input: {
    name: string;
    price: number;
    quantity: number;
    service: QuoteServiceDetail;
    image?: string | null;
  }) => Promise<boolean>;
  /** Se llama cuando el servicio ya quedó en el carrito. */
  onAdded?: () => void;
  /** Línea del carrito que se edita; si viene, el formulario arranca con sus datos. */
  editing?: (QuoteCatalogProduct & { quantity: number | "" }) | null;
  onCancel?: () => void;
};

function rowsFromService(service: QuoteServiceDetail | null | undefined): EquipRow[] {
  if (!service?.equipment?.length) return [newEquipRow()];
  return service.equipment.map((eq) => {
    const known =
      (POS_PHYSICAL_CONDITION_PRESETS as readonly string[]).includes(
        eq.physicalCondition,
      ) && eq.physicalCondition !== "Otro";
    return {
      ...newEquipRow(),
      quantity: String(eq.quantity || 1),
      description: eq.description,
      serialNumber: eq.serialNumber,
      conditionPreset: known
        ? eq.physicalCondition
        : eq.physicalCondition
          ? "Otro"
          : POS_PHYSICAL_CONDITION_PRESETS[0],
      conditionOther: known ? "" : eq.physicalCondition,
    };
  });
}

/** Servicio sin catálogo para la cotización. Pide lo mismo que el POS para cobrarlo. */
export default function QuoteManualServiceForm({
  busy,
  onSubmit,
  onAdded,
  editing,
  onCancel,
}: Props) {
  const svc = editing?.service;
  const [image, setImage] = useState(
    editing && String(editing.image_url || "").startsWith("data:image/")
      ? String(editing.image_url)
      : "",
  );
  const [imageError, setImageError] = useState("");
  const fileRef = useRef<HTMLInputElement>(null);
  const editingPreset =
    editing &&
    (POS_SERVICE_TYPE_PRESETS as readonly string[]).includes(editing.name);
  const [serviceType, setServiceType] = useState<string>(
    editing
      ? editingPreset
        ? editing.name
        : "Otro"
      : POS_SERVICE_TYPE_PRESETS[0],
  );
  const [name, setName] = useState(
    editing && !editingPreset ? editing.name : "",
  );
  const [price, setPrice] = useState(editing ? String(editing.price ?? "") : "");
  const [qty, setQty] = useState(
    editing ? String(editing.quantity === "" ? 1 : editing.quantity) : "1",
  );
  const [rows, setRows] = useState<EquipRow[]>(() => rowsFromService(svc));
  const [failure, setFailure] = useState(svc?.failureOrRequestedService || "");
  const [techObs, setTechObs] = useState(
    svc?.technicalObservationsOnReceipt || "",
  );
  const [warranty, setWarranty] = useState<CatalogWarrantyState>(() =>
    svc
      ? {
          choice:
            svc.warrantyMode === "months"
              ? svc.warrantyUnit === "years"
                ? "years"
                : "months"
              : svc.warrantyMode,
          amount:
            svc.warrantyMode === "months" && svc.warrantyMonths
              ? svc.warrantyMonths
              : "",
        }
      : { choice: "", amount: "" },
  );
  const [saving, setSaving] = useState(false);

  const resolvedName = serviceType === "Otro" ? name.trim() : serviceType;
  const patchRow = (key: string, patch: Partial<EquipRow>) =>
    setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const equipment = rows
    .map((row) => ({
      quantity: Math.max(1, parseInt(row.quantity, 10) || 1),
      description: row.description.trim(),
      serialNumber: row.serialNumber.trim(),
      physicalCondition:
        row.conditionPreset === "Otro"
          ? row.conditionOther.trim()
          : row.conditionPreset.trim(),
    }))
    .filter((row) => row.description.length > 0);
  const priceNumber = Number(String(price).replace(/,/g, ""));
  const qtyNumber = parseInt(qty, 10);
  const [formError, setFormError] = useState("");
  /** Primer dato que falta, en lenguaje claro. Vacío si ya se puede agregar. */
  const missingField = (): string => {
    if (resolvedName.length < 2) return "Escribe el nombre del servicio (mínimo 2 caracteres).";
    if (!Number.isFinite(priceNumber) || priceNumber <= 0) return "Captura el precio del servicio (mayor a 0).";
    if (!Number.isInteger(qtyNumber) || qtyNumber < 1) return "La cantidad debe ser al menos 1.";
    const warrantyError = validateCatalogWarranty(warranty, WARRANTY_OPTS);
    if (warrantyError) return "Elige la garantía (meses, años, no aplica o centro de servicio).";
    if (equipment.length < 1) return "Describe al menos un equipo o componente en la tabla.";
    if (equipment.some((row) => row.physicalCondition.length === 0)) {
      return "Indica el estado físico de cada equipo (si eliges Otro, escribe el detalle).";
    }
    if (failure.trim().length < 2) return "Describe la falla o el servicio solicitado.";
    return "";
  };

  const reset = () => {
    setServiceType(POS_SERVICE_TYPE_PRESETS[0]);
    setName("");
    setPrice("");
    setQty("1");
    setRows([newEquipRow()]);
    setFailure("");
    setTechObs("");
    setWarranty({ choice: "", amount: "" });
    setImage("");
    setImageError("");
    if (fileRef.current) fileRef.current.value = "";
  };

  const submit = async () => {
    if (saving || busy) return;
    const missing = missingField();
    setFormError(missing);
    if (missing) return;
    const payload = catalogWarrantyToPayload(warranty, WARRANTY_OPTS);
    const mode = payload?.warrantyMode;
    if (mode !== "months" && mode !== "none" && mode !== "service_center") {
      setFormError("Elige la garantía (meses, años, no aplica o centro de servicio).");
      return;
    }
    setSaving(true);
    try {
      const added = await onSubmit({
        name: resolvedName,
        price: priceNumber,
        quantity: qtyNumber,
        image,
        service: {
          serviceType: resolvedName,
          equipment,
          failureOrRequestedService: failure.trim(),
          technicalObservationsOnReceipt: techObs.trim(),
          warrantyMode: mode,
          warrantyMonths: mode === "months" ? payload?.warrantyMonths ?? null : null,
          warrantyUnit:
            mode === "months"
              ? payload?.warrantyUnit === "years"
                ? "years"
                : "months"
              : null,
        },
      });
      if (added) {
        if (!editing) reset();
        onAdded?.();
      }
    } finally {
      setSaving(false);
    }
  };

  const disabled = busy || saving;

  return (
    <>
        <form
          className={styles.manualCard}
          onSubmit={(event) => {
            event.preventDefault();
            void submit();
          }}
        >
          <div className={styles.manualHead}>
            <div>
              <strong>{editing ? "Editar servicio" : "Nuevo servicio"}</strong>
              <p>
                En el PDF completo se ve el nombre, el equipo, la falla y la garantía.
                En el PDF con datos ocultos solo el nombre y la cantidad. El POS lo
                importa con todos estos datos.
              </p>
            </div>
          </div>
          <div className={styles.manualBody}>
          <div className={styles.manualPhoto}>
            <input
              ref={fileRef}
              type="file"
              accept="image/jpeg,image/png,image/webp"
              hidden
              data-testid="quote-service-image"
              onChange={(event) => {
                const file = event.target.files?.[0];
                event.target.value = "";
                if (!file) return;
                setImageError("");
                void readManualImage(file)
                  .then((dataUrl) => setImage(dataUrl))
                  .catch((error: unknown) =>
                    setImageError(
                      error instanceof Error ? error.message : "No se pudo usar esa imagen.",
                    ),
                  );
              }}
            />
            <button
              type="button"
              className={styles.manualPhotoButton}
              disabled={disabled}
              onClick={() => fileRef.current?.click()}
            >
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={image || MANUAL_PRODUCT_IMAGE}
                alt={image ? "Imagen del servicio" : "Sin imagen"}
              />
              <span>{image ? "Cambiar imagen" : "Subir imagen"}</span>
            </button>
            {image ? (
              <button
                type="button"
                className={styles.manualPhotoClear}
                disabled={disabled}
                onClick={() => {
                  setImage("");
                  setImageError("");
                }}
              >
                Quitar imagen
              </button>
            ) : (
              <p className={styles.manualHint}>
                Imagen de referencia. Si no subes foto, se usa esta.
              </p>
            )}
            {imageError ? <p className={styles.manualImageError}>{imageError}</p> : null}
          </div>
          <div className={styles.manualFields}>
            <TextField
              select
              size="small"
              fullWidth
              label="Tipo de servicio"
              value={serviceType}
              disabled={disabled}
              onChange={(event) => setServiceType(event.target.value)}
              sx={adminFieldSx}
              inputProps={{ "data-testid": "quote-service-type" }}
            >
              {POS_SERVICE_TYPE_PRESETS.map((option) => (
                <MenuItem key={option} value={option}>
                  {option}
                </MenuItem>
              ))}
            </TextField>
            {serviceType === "Otro" ? (
              <TextField
                size="small"
                fullWidth
                label="Nombre del servicio"
                placeholder="Ej. Limpieza profunda de PC"
                value={name}
                disabled={disabled}
                onChange={(event) =>
                  setName(event.target.value.replace(/\s+/g, " ").slice(0, 180))
                }
                sx={adminFieldSx}
                inputProps={{ "data-testid": "quote-service-name", maxLength: 180 }}
              />
            ) : null}
            <div className={styles.manualGrid}>
              <PosNumberField
                label="Precio"
                value={price}
                moneyInWords
                sx={adminFieldSx}
                onCommit={(raw) => {
                  const amount = Number(raw);
                  if (raw !== "" && (!Number.isFinite(amount) || amount > 999999.99)) {
                    return;
                  }
                  setPrice(raw);
                }}
              />
              <TextField
                size="small"
                fullWidth
                label="Cantidad"
                type="number"
                value={qty}
                disabled={disabled}
                onChange={(event) =>
                  setQty(event.target.value.replace(/\D/g, "").slice(0, 3))
                }
                sx={adminFieldSx}
                inputProps={{ min: 1, max: 999, "data-testid": "quote-service-qty" }}
              />
            </div>
            <CatalogWarrantyFields alwaysShow value={warranty} onChange={setWarranty} />

            <div className={posStyles.serviceIntakeBlock}>
              <div className={posStyles.serviceIntakeHead}>
                <strong>Datos del Equipo y/o componente</strong>
                <span>Registra cada equipo o componente del servicio.</span>
              </div>
              <div className={posStyles.equipTableWrap}>
                <table className={posStyles.equipTable}>
                  <thead>
                    <tr>
                      <th style={{ width: 72 }}>Cant.</th>
                      <th>Descripción / Marca / Modelo</th>
                      <th style={{ width: 140 }}>Nº serie</th>
                      <th style={{ width: 180 }}>Estado físico</th>
                      <th style={{ width: 44 }} aria-label="Quitar" />
                    </tr>
                  </thead>
                  <tbody>
                    {rows.map((row) => (
                      <tr key={row.key}>
                        <td>
                          <TextField
                            size="small"
                            value={row.quantity}
                            disabled={disabled}
                            onChange={(event) =>
                              patchRow(row.key, {
                                quantity: event.target.value
                                  .replace(/\D/g, "")
                                  .slice(0, 3),
                              })
                            }
                            sx={adminFieldSx}
                            inputProps={{ inputMode: "numeric", maxLength: 3 }}
                          />
                        </td>
                        <td>
                          <TextField
                            size="small"
                            fullWidth
                            value={row.description}
                            disabled={disabled}
                            onChange={(event) =>
                              patchRow(row.key, {
                                description: event.target.value.slice(0, 300),
                              })
                            }
                            placeholder="Ej. Laptop HP Pavilion 15"
                            sx={adminFieldSx}
                            inputProps={{ "data-testid": "quote-service-equip" }}
                          />
                        </td>
                        <td>
                          <TextField
                            size="small"
                            fullWidth
                            value={row.serialNumber}
                            disabled={disabled}
                            onChange={(event) =>
                              patchRow(row.key, {
                                serialNumber: event.target.value.slice(0, 120),
                              })
                            }
                            placeholder="Opcional"
                            sx={adminFieldSx}
                          />
                        </td>
                        <td>
                          <TextField
                            select
                            size="small"
                            fullWidth
                            value={row.conditionPreset}
                            disabled={disabled}
                            onChange={(event) =>
                              patchRow(row.key, { conditionPreset: event.target.value })
                            }
                            sx={adminFieldSx}
                          >
                            {POS_PHYSICAL_CONDITION_PRESETS.map((option) => (
                              <MenuItem key={option} value={option}>
                                {option}
                              </MenuItem>
                            ))}
                          </TextField>
                          {row.conditionPreset === "Otro" ? (
                            <TextField
                              size="small"
                              fullWidth
                              value={row.conditionOther}
                              disabled={disabled}
                              onChange={(event) =>
                                patchRow(row.key, {
                                  conditionOther: event.target.value.slice(0, 200),
                                })
                              }
                              placeholder="Describe el estado…"
                              sx={{ ...adminFieldSx, mt: 0.75 }}
                            />
                          ) : null}
                        </td>
                        <td>
                          <button
                            type="button"
                            className={posStyles.equipRowRemove}
                            disabled={rows.length <= 1 || disabled}
                            onClick={() =>
                              setRows((prev) =>
                                prev.length <= 1
                                  ? prev
                                  : prev.filter((r) => r.key !== row.key),
                              )
                            }
                            aria-label="Quitar fila"
                          >
                            <Trash2 size={14} />
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <button
                type="button"
                className={posStyles.equipAddRowBtn}
                disabled={disabled || rows.length >= 20}
                onClick={() => setRows((prev) => [...prev, newEquipRow()])}
              >
                <Plus size={14} style={{ display: "inline", marginRight: 4 }} />
                Agregar fila
              </button>
              <div className={posStyles.serviceTextField}>
                <label
                  className={`${posStyles.serviceFieldLabel} ${posStyles.serviceFieldLabelRequired}`}
                  htmlFor="quote-service-failure"
                >
                  Falla o Servicio solicitado
                </label>
                <TextField
                  id="quote-service-failure"
                  fullWidth
                  size="small"
                  multiline
                  minRows={3}
                  maxRows={8}
                  value={failure}
                  disabled={disabled}
                  onChange={(event) => setFailure(event.target.value.slice(0, 4000))}
                  placeholder="Describe la falla o el servicio que solicita el cliente…"
                  sx={adminFieldSx}
                  inputProps={{ "data-testid": "quote-service-failure" }}
                />
              </div>
              <div className={posStyles.serviceTextField}>
                <label
                  className={posStyles.serviceFieldLabel}
                  htmlFor="quote-service-obs"
                >
                  Observaciones Técnicas al Recibir (solo interno)
                </label>
                <TextField
                  id="quote-service-obs"
                  fullWidth
                  size="small"
                  multiline
                  minRows={2}
                  maxRows={6}
                  value={techObs}
                  disabled={disabled}
                  onChange={(event) => setTechObs(event.target.value.slice(0, 4000))}
                  placeholder="Opcional"
                  sx={adminFieldSx}
                />
              </div>
            </div>
            {formError ? (
              <p className={styles.manualImageError} role="alert" data-testid="quote-service-error">
                {formError}
              </p>
            ) : null}
            <div className={styles.manualActions}>
              <button
                type="submit"
                className={`admin-btn-primary ${styles.manualSubmit}`}
                disabled={disabled}
                data-testid="quote-service-submit"
              >
                {editing ? "Guardar cambios" : "Agregar servicio"}
              </button>
              {editing ? (
                <button
                  type="button"
                  className="admin-btn-secondary"
                  onClick={onCancel}
                  disabled={disabled}
                  style={{ marginLeft: 8 }}
                >
                  Cancelar
                </button>
              ) : null}
            </div>
          </div>
          </div>
        </form>
    </>
  );
}
