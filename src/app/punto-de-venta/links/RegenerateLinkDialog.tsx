"use client";

import { useEffect, useState } from "react";
import { CircularProgress } from "@mui/material";
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Minus,
  Package,
  PackageX,
  Loader2,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import { formatMoney } from "../posFormat";
import type { PosLinkRevalLine } from "../../interfaces/pos/pos.interface";
import type { LinkRegeneration } from "./useLinkRegeneration";
import styles from "./regen.module.css";

const providerLabel = (p: string) =>
  p === "openpay" ? "OpenPay" : "Mercado Pago";

const isProblem = (l: PosLinkRevalLine) =>
  l.issue === "no_stock" || l.issue === "unavailable";

/** Elige con qué proveedor se genera el link nuevo (el actual o el otro). */
function ProviderPicker({ regen }: { regen: LinkRegeneration }) {
  const { target, provider, setProvider, busy } = regen;
  if (!target) return null;
  const options: Array<"mercadopago" | "openpay"> = ["mercadopago", "openpay"];
  return (
    <div className={styles.provWrap}>
      <span className={styles.provTitle}>Generar con</span>
      <div className={styles.provRow} role="radiogroup" aria-label="Proveedor del link nuevo">
        {options.map((p) => {
          const isCurrent = p === target.provider;
          return (
            <label
              key={p}
              className={`${styles.prov} ${provider === p ? styles.provOn : ""} ${isCurrent ? styles.provCurrent : ""}`}
            >
              <input
                type="radio"
                name="linkProvider"
                checked={provider === p}
                disabled={busy}
                onChange={() => setProvider(p)}
              />
              <span>
                <strong>{providerLabel(p)}</strong>
                <small>{isCurrent ? "Proveedor del link anterior" : "Cambiar de proveedor"}</small>
              </span>
            </label>
          );
        })}
      </div>
    </div>
  );
}

function Thumb({ src, alt }: { src?: string | null; alt: string }) {
  const [failed, setFailed] = useState(false);
  return (
    <span className={styles.thumb}>
      {src && !failed ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={src} alt={alt} loading="lazy" onError={() => setFailed(true)} />
      ) : (
        <Package size={22} aria-hidden />
      )}
    </span>
  );
}

/** Una línea de la venta: foto, nombre, descripción recortada, cantidad y total. */
function LineItem({
  line,
  regen,
}: {
  line: PosLinkRevalLine;
  regen: LinkRegeneration;
}) {
  const { choices, setChoice, busy, mode } = regen;
  const problem = isProblem(line);
  const choice = choices[line.idPosSaleItem];
  const removed = problem && choice === "remove";
  const adjusted = problem && choice === "adjust";
  const priceChanged = line.issue === "price_changed";
  const showNew = priceChanged && mode === "current";

  return (
    <li
      className={`${styles.item} ${problem ? styles.itemBad : ""} ${priceChanged ? styles.itemWarn : ""} ${removed ? styles.itemRemoved : ""}`}
    >
      <div className={styles.itemMain}>
        <Thumb src={line.image} alt={line.name} />
        <div className={styles.itemInfo}>
          <strong className={styles.itemName} title={line.name}>{line.name}</strong>
          {line.description ? (
            <p className={styles.itemDesc} title={line.description}>{line.description}</p>
          ) : null}
          <span className={styles.itemMeta}>
            {adjusted ? (
              <>
                <s>{line.quantity}</s> <b>{line.available}</b> × {formatMoney(line.unitPrice ?? 0)}
              </>
            ) : (
              <>
                {line.quantity} × {formatMoney(priceChanged && showNew ? line.newPrice ?? 0 : line.unitPrice ?? 0)}
              </>
            )}
            {priceChanged ? (
              <span className={styles.priceTag}>
                {formatMoney(line.oldPrice ?? 0)} <ArrowRight size={11} aria-hidden />{" "}
                <b className={(line.newPrice ?? 0) > (line.oldPrice ?? 0) ? styles.up : styles.down}>
                  {formatMoney(line.newPrice ?? 0)}
                </b>
              </span>
            ) : null}
          </span>
        </div>
        <div className={styles.itemTotal}>
          {removed ? (
            <s>{formatMoney(line.lineTotal ?? 0)}</s>
          ) : adjusted ? (
            <>
              <s>{formatMoney(line.lineTotal ?? 0)}</s>
              <strong>{formatMoney(line.adjustedLineTotal ?? 0)}</strong>
            </>
          ) : showNew ? (
            <>
              <s>{formatMoney(line.oldLineTotal ?? 0)}</s>
              <strong>{formatMoney(line.newLineTotal ?? 0)}</strong>
            </>
          ) : (
            <strong>{formatMoney(line.lineTotal ?? 0)}</strong>
          )}
        </div>
      </div>

      {problem ? (
        <div className={styles.fix}>
          <p className={styles.fixMsg}>
            <AlertTriangle size={14} aria-hidden />
            {line.issue === "unavailable"
              ? "Este producto ya no está activo en el catálogo."
              : line.available
                ? `Solo hay ${line.available} en bodega y la venta tiene ${line.quantity}.`
                : `Sin existencia en bodega (la venta tiene ${line.quantity}).`}
          </p>
          {line.locked ? (
            <p className={styles.fixLocked}>
              Tiene números de serie asignados: cancela la venta y crea una nueva.
            </p>
          ) : (
            <div className={styles.fixOpts} role="radiogroup" aria-label={`Qué hacer con ${line.name}`}>
              {line.issue === "no_stock" && line.canAdjust ? (
                <label className={`${styles.fixOpt} ${choice === "adjust" ? styles.fixOptOn : ""}`}>
                  <input
                    type="radio"
                    name={`fix-${line.idPosSaleItem}`}
                    checked={choice === "adjust"}
                    disabled={busy}
                    onChange={() => setChoice(line.idPosSaleItem, "adjust")}
                  />
                  <Minus size={14} aria-hidden />
                  <span>
                    Dejar {line.available}
                    <small>Ajusta la cantidad a lo disponible</small>
                  </span>
                </label>
              ) : null}
              <label className={`${styles.fixOpt} ${choice === "remove" ? styles.fixOptOn : ""}`}>
                <input
                  type="radio"
                  name={`fix-${line.idPosSaleItem}`}
                  checked={choice === "remove"}
                  disabled={busy}
                  onChange={() => setChoice(line.idPosSaleItem, "remove")}
                />
                <Trash2 size={14} aria-hidden />
                <span>
                  Quitar de la venta
                  <small>Libera el stock apartado</small>
                </span>
              </label>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}

export default function RegenerateLinkDialog({
  regen,
}: {
  regen: LinkRegeneration;
}) {
  const { open, target, report, checking, busy, mode, provider, choices, keptLines } = regen;
  const switching = !!target && provider !== target.provider;

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") regen.close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, regen]);

  if (!open || !target) return null;

  const lines = report?.lines ?? [];
  const problems = lines.filter(isProblem);
  const hasPrice = !!report?.priceChanged;

  // Total tras las decisiones tomadas (y, si se elige, a precios de hoy).
  const adjustedTotal = report
    ? lines.reduce((sum, l) => {
        if (!isProblem(l)) return sum;
        const c = choices[l.idPosSaleItem];
        if (c === "remove") return sum - (l.lineTotal ?? 0);
        if (c === "adjust") return sum + ((l.adjustedLineTotal ?? 0) - (l.lineTotal ?? 0));
        return sum;
      }, report.oldTotal)
    : target.total;
  const priceDelta = report ? report.newTotal - report.oldTotal : 0;
  const finalTotal = adjustedTotal + (hasPrice && mode === "current" ? priceDelta : 0);
  const changed = Math.abs(finalTotal - (report?.oldTotal ?? target.total)) > 0.009;
  const hardBlocked = !!report && !report.viable;
  const canConfirm = !!report && report.viable && keptLines > 0;

  const tone = hardBlocked ? "Bad" : problems.length > 0 || hasPrice ? "Warn" : "Ok";
  const title = hardBlocked
    ? "No se puede generar un link nuevo"
    : problems.length > 0
      ? "Revisa los productos antes de generar el link"
      : hasPrice
        ? "Cambió el precio de algunos productos"
        : "¿Generar un link nuevo?";
  const subtitle = hardBlocked
    ? `Venta ${target.folio} · no queda ningún producto disponible para cobrar.`
    : problems.length > 0
      ? `Venta ${target.folio} · ${problems.length === 1 ? "1 producto necesita" : `${problems.length} productos necesitan`} tu decisión.`
      : hasPrice
        ? `Venta ${target.folio} · elige con qué precio se genera el link.`
        : `Venta ${target.folio} · todo sigue vigente.`;

  return (
    <div className={styles.overlay} role="presentation" onMouseDown={(e) => {
      if (e.target === e.currentTarget) regen.close();
    }}>
      <div className={styles.dialog} role="dialog" aria-modal="true" aria-labelledby="regen-title">
        <button type="button" className={styles.close} onClick={regen.close} aria-label="Cerrar">
          <X size={16} />
        </button>

        {checking || !report ? (
          <div className={styles.state}>
            <CircularProgress size={26} sx={{ color: "#bb3d4b" }} />
            <h2 id="regen-title">Revisando la venta {target.folio}…</h2>
            <p>Verificamos que productos, existencias y precios sigan vigentes.</p>
          </div>
        ) : (
          <>
            <header className={`${styles.head} ${styles[`head${tone}`]}`}>
              <span className={styles.ico}>
                {tone === "Bad" ? <PackageX size={20} /> : tone === "Warn" ? <AlertTriangle size={20} /> : <CheckCircle2 size={20} />}
              </span>
              <div>
                <h2 id="regen-title">{title}</h2>
                <p>{subtitle}</p>
              </div>
            </header>

            <div className={styles.body}>
              <section>
                <h3 className={styles.secTitle}>
                  Productos de la venta <span>{lines.length}</span>
                </h3>
                <ul className={styles.items}>
                  {lines.map((l) => (
                    <LineItem key={l.idPosSaleItem} line={l} regen={regen} />
                  ))}
                </ul>
              </section>

              {hardBlocked ? (
                <div className={styles.tip}>
                  <b>¿Qué hacer?</b>
                  <ol>
                    <li>
                      <strong>Cancela esta venta</strong> desde el historial del POS (libera el
                      stock reservado) y crea una nueva solo con lo que sí está disponible.
                    </li>
                    <li>
                      O <strong>repón la existencia / reactiva el producto</strong> y pulsa
                      «Volver a revisar».
                    </li>
                  </ol>
                </div>
              ) : (
                <>
                  {hasPrice ? (
                    <section>
                      <h3 className={styles.secTitle}>Precio a usar</h3>
                      <div className={styles.choices} role="radiogroup" aria-label="Precio a usar">
                        <label className={`${styles.choice} ${mode === "keep" ? styles.choiceOn : ""}`}>
                          <input type="radio" name="priceMode" checked={mode === "keep"} onChange={() => regen.setMode("keep")} />
                          <span>
                            <strong>Mantener lo cotizado</strong>
                            <small>Respeta el precio que ya se le dio al cliente. Recomendado si ya se lo comunicaste.</small>
                          </span>
                        </label>
                        <label className={`${styles.choice} ${mode === "current" ? styles.choiceOn : ""}`}>
                          <input type="radio" name="priceMode" checked={mode === "current"} onChange={() => regen.setMode("current")} />
                          <span>
                            <strong>
                              Actualizar a precios de hoy{" "}
                              <em className={priceDelta > 0 ? styles.up : styles.down}>
                                ({priceDelta > 0 ? "+" : ""}{formatMoney(priceDelta)})
                              </em>
                            </strong>
                            <small>Se corrige la venta (líneas y total) y se avisará al cliente el nuevo monto.</small>
                          </span>
                        </label>
                      </div>
                    </section>
                  ) : null}

                  <ProviderPicker regen={regen} />

                  <div className={styles.summary}>
                    {changed ? (
                      <div className={styles.sumRow}>
                        <span>Total anterior</span>
                        <s>{formatMoney(report.oldTotal)}</s>
                      </div>
                    ) : null}
                    <div className={`${styles.sumRow} ${styles.sumTotal}`}>
                      <span>Total del link nuevo</span>
                      <strong>{formatMoney(finalTotal)}</strong>
                    </div>
                    <p className={styles.note}>
                      Se creará un link de {providerLabel(provider)} que vencerá a los 15 minutos. El
                      link anterior de {providerLabel(target.provider)} ya no estará vigente.
                      {switching ? " Si el cliente ya lo tiene abierto, verá que fue reemplazado." : ""}
                    </p>
                  </div>
                </>
              )}
            </div>

            <footer className={`${styles.foot} ${hardBlocked ? styles.footCenter : ""}`}>
              {hardBlocked ? (
                <>
                  <button type="button" className={styles.ghost} onClick={regen.recheck}>
                    <RefreshCw size={14} /> Volver a revisar
                  </button>
                  <button type="button" className={styles.primary} onClick={regen.close}>
                    Entendido
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className={styles.ghost} onClick={regen.close} disabled={busy}>
                    Cancelar
                  </button>
                  <button
                    type="button"
                    className={styles.primary}
                    onClick={() => void regen.confirm()}
                    disabled={busy || !canConfirm}
                    title={keptLines === 0 ? "La venta se quedaría sin productos" : undefined}
                  >
                    {busy
                      ? (<><Loader2 size={15} className={styles.btnSpin} /> Generando…</>)
                      : `Generar link por ${formatMoney(finalTotal)}${switching ? ` · ${providerLabel(provider)}` : ""}`}
                  </button>
                </>
              )}
            </footer>
          </>
        )}
      </div>
    </div>
  );
}
