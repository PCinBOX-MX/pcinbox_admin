"use client";

import { useState, useEffect, useRef } from "react";
import { X, CheckCircle, AlertCircle, AlertTriangle, Info } from "lucide-react";
import { Modal, Typography } from "@mui/material";
import Box from "@mui/material/Box";

type ModalType = "success" | "error" | "warning" | "info";

const ModalComponent = ({
  isOpen,
  onClose,
  type = "success",
  title,
  content,
  children,
  onConfirm,
  showActions,
  showCancel = true,
  headerLayout = "center",
  maxWidth,
  loading = false,
  confirmLabel = "Aceptar",
  cancelLabel = "Cancelar",
}: {
  isOpen: boolean;
  onClose: () => void;
  type: ModalType;
  title: string;
  content: any;
  children: React.ReactNode;
  onConfirm: () => void;
  showActions: boolean;
  showCancel?: boolean;
  headerLayout?: "center" | "inline";
  maxWidth?: string;
  loading?: boolean;
  confirmLabel?: string;
  cancelLabel?: string;
}) => {
  // Si onConfirm devuelve una promesa, el modal muestra la carga por sí solo
  // (aunque quien lo abrió no haya puesto loading) hasta que termine.
  const [busy, setBusy] = useState(false);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const isLoading = loading || busy;
  const [isVisible, setIsVisible] = useState(false);
  const [showConfirmClose, setShowConfirmClose] = useState(false);
  const boxRef = useRef<HTMLDivElement>(null);

  // useEffect(() => {
  //   if (isOpen) {
  //     setIsVisible(true);
  //     document.body.style.overflow = "hidden";
  //   } else {
  //     document.body.style.overflow = "unset";
  //   }

  //   return () => {
  //     document.body.style.overflow = "unset";
  //   };
  // }, [isOpen, type]);

  const initialSnapshot = useRef<string | null>(null);

  const getSnapshot = () => {
    if (!boxRef.current) return null;
    const inputs = boxRef.current.querySelectorAll("input, textarea");
    const vals: any[] = [];
    inputs.forEach((input: any) => {
      if (
        input.type !== "submit" &&
        input.type !== "button" &&
        input.type !== "file" &&
        !input.readOnly &&
        !input.disabled
      ) {
        if (input.type === "checkbox" || input.type === "radio") {
          vals.push(input.checked);
        } else {
          vals.push(input.value);
        }
      }
    });
    return JSON.stringify(vals);
  };

  useEffect(() => {
    if (isOpen) {
      initialSnapshot.current = null;

      // Retrasar el snapshot 800ms para ignorar autocompletado y carga de datos asíncrona
      const timer = setTimeout(() => {
        initialSnapshot.current = getSnapshot();
      }, 800);

      const scrollY = window.scrollY;
      setIsVisible(true);
      document.documentElement.style.overflow = "hidden";
      document.documentElement.style.position = "fixed";
      document.documentElement.style.top = `-${scrollY}px`;
      document.documentElement.style.width = "100%";

      return () => {
        clearTimeout(timer);
        document.documentElement.style.overflow = "";
        document.documentElement.style.position = "";
        document.documentElement.style.top = "";
        window.scrollTo(0, scrollY);
      };
    }
  }, [isOpen, type]);

  useEffect(() => {
    if (!isLoading) return;

    const onBeforeUnload = (event: BeforeUnloadEvent) => {
      event.preventDefault();
      event.returnValue = "";
    };

    window.addEventListener("beforeunload", onBeforeUnload);
    return () => window.removeEventListener("beforeunload", onBeforeUnload);
  }, [isLoading]);

  const handleClose = () => {
    if (isLoading) return;
    if (initialSnapshot.current !== null) {
      const currentSnapshot = getSnapshot();
      if (currentSnapshot !== null && currentSnapshot !== initialSnapshot.current) {
        setShowConfirmClose(true);
        return;
      }
    }
    forceClose();
  };

  const forceClose = () => {
    if (isLoading) return;
    setIsVisible(false);
    setShowConfirmClose(false);
    setTimeout(() => {
      onClose();
    }, 200);
  };

  const handleConfirm = () => {
    if (isLoading) return;
    if (!onConfirm) return;
    const result = onConfirm() as unknown;
    if (result && typeof (result as Promise<unknown>).then === "function") {
      setBusy(true);
      void (result as Promise<unknown>)
        .catch(() => undefined)
        .finally(() => {
          if (mountedRef.current) setBusy(false);
        });
    }
  };

  const getTypeConfig = () => {
    const configs = {
      success: {
        icon: CheckCircle,
        bgColor: "bg-green-50",
        iconColor: "text-green-500",
        borderColor: "border-green-200",
        buttonColor: "bg-green-600 hover:bg-green-700",
        type: "success",
      },
      error: {
        icon: AlertCircle,
        bgColor: "bg-red-50",
        iconColor: "text-red-500",
        borderColor: "border-red-200",
        buttonColor: "bg-red-600 hover:bg-red-700",
        type: "error",
      },
      warning: {
        icon: AlertTriangle,
        bgColor: "bg-yellow-50",
        iconColor: "text-yellow-500",
        borderColor: "border-yellow-200",
        buttonColor: "bg-yellow-600 hover:bg-yellow-700",
        type: "warning",
      },
      info: {
        icon: Info,
        bgColor: "bg-blue-50",
        iconColor: "text-blue-500",
        borderColor: "border-blue-200",
        buttonColor: "bg-blue-600 hover:bg-blue-700",
        type: "info",
      },
    };
    return configs[type] || configs.info;
  };

  const config = getTypeConfig();
  const IconComponent = config.icon;
  // La X de arriba ya cierra el modal: no se repite un botón "Cerrar" abajo.
  const closeOnlyConfirm = confirmLabel === "Cerrar";
  const hideCancel = cancelLabel === "Cerrar";
  // "Volver" / "Entendido" son acciones visibles, con el mismo estilo del botón primario.
  const backAsPrimary = cancelLabel === "Volver" || cancelLabel === "Entendido";
  const showActionBar = (showActions && !closeOnlyConfirm) || isLoading;
  const inlineHeader = headerLayout === "inline";
  const busyLabel = "Procesando, espera un momento…";
  const confirmButtonLabel = isLoading
    ? "Procesando…"
    : confirmLabel || "Aceptar";

  if (!isOpen) return null;

  return (
    <div className={`fixed inset-0 flex items-center justify-center w-auto`}>
      <Modal
        className="flex justify-center items-center"
        open={isVisible}
        // Permite enfocar/usar Select y menús portaleados dentro del modal.
        disableEnforceFocus
        disableAutoFocus
        onClose={(_, reason) => {
          // Bloquear backdrop / Escape mientras loading (p. ej. import Excel).
          if (isLoading) return;
          if (reason === "backdropClick" || reason === "escapeKeyDown") {
            handleClose();
            return;
          }
          handleClose();
        }}
        aria-labelledby="modal-modal-title"
        aria-describedby="modal-modal-description"
        sx={{
          zIndex: 10000,
        }}
        slotProps={{
          backdrop: {
            className: "animate-fade-in-overlay",
            sx: {
              backgroundColor: "rgba(15, 23, 42, 0.6)",
              backdropFilter: "blur(4px)",
              pointerEvents: isLoading ? "none" : "auto",
            }
          }
        }}
      >
        <Box
          ref={boxRef}
          onClick={(e) => e.stopPropagation()}
          style={
            maxWidth
              ? ({
                  "--admin-modal-size": maxWidth,
                  width: maxWidth,
                  maxWidth,
                  minWidth: maxWidth,
                } as React.CSSProperties)
              : undefined
          }
          sx={{
            width: maxWidth || "fit-content",
            minWidth: maxWidth || "min(90vw, 360px)",
            maxWidth: maxWidth || "min(90vw, 440px)",
            maxHeight: "90vh",
            overflow: "hidden",
            borderRadius: "20px",
            boxShadow:
              "0 25px 50px -12px rgba(15, 23, 42, 0.28), 0 0 0 1px rgba(15, 23, 42, 0.04)",
            outline: "none",
            display: "flex",
            flexDirection: "column",
            paddingBottom: "20px",
            position: "relative",
          }}
          className={`admin-modal-box animate-in fade-in zoom-in-95 duration-200${maxWidth ? " admin-modal-box--sized" : ""}`}
        >
          <div
            style={{
              height: 4,
              background:
                type === "error"
                  ? "linear-gradient(90deg, #dc2626, #f87171)"
                  : type === "success"
                    ? "linear-gradient(90deg, #16a34a, #4ade80)"
                    : type === "warning"
                      ? "linear-gradient(90deg, #bb3d4b, #e11d48)"
                      : "linear-gradient(90deg, #2563eb, #60a5fa)",
              flexShrink: 0,
            }}
          />
          {inlineHeader ? (
            <div
              style={{
                display: "flex",
                alignItems: "center",
                gap: 14,
                flexShrink: 0,
                padding: "16px 16px 14px 24px",
              }}
            >
              <div
                className={`admin-modal-icon ${config.bgColor} ${config.iconColor}`}
                style={{ width: 44, height: 44, borderRadius: 14, marginBottom: 0, flexShrink: 0 }}
              >
                <IconComponent size={22} strokeWidth={2} />
              </div>
              <Typography
                id="modal-modal-title"
                variant="h6"
                component="h2"
                sx={{
                  flex: 1,
                  minWidth: 0,
                  color: type === "error" ? "#ef4444" : "#1f2937",
                  fontWeight: "700",
                  fontSize: "1.15rem",
                  lineHeight: 1.3,
                  marginBottom: 0,
                  textAlign: "left",
                }}
              >
                {title}
              </Typography>
              <button
                onClick={handleClose}
                disabled={isLoading}
                className="admin-modal-close"
                aria-label="Cerrar modal"
              >
                <X size={20} strokeWidth={2.5} />
              </button>
            </div>
          ) : (
            <>
              <div style={{ display: "flex", justifyContent: "flex-end", flexShrink: 0, padding: "12px 16px 0 0" }}>
                <button
                  onClick={handleClose}
                  disabled={isLoading}
                  className="admin-modal-close"
                  aria-label="Cerrar modal"
                >
                  <X size={20} strokeWidth={2.5} />
                </button>
              </div>
              <div style={{ display: "flex", flexDirection: "column", alignItems: "center", flexShrink: 0, padding: "0 24px 8px 24px", textAlign: "center" }}>
                <div className={`admin-modal-icon ${config.bgColor} ${config.iconColor}`}>
                  <IconComponent size={34} strokeWidth={2} />
                </div>
                <Typography
                  id="modal-modal-title"
                  variant="h6"
                  component="h2"
                  sx={{
                    color: type === "error" ? "#ef4444" : "#1f2937",
                    fontWeight: "700",
                    fontSize: "1.25rem",
                    lineHeight: "1.75rem",
                    marginBottom: "8px",
                  }}
                >
                  {title}
                </Typography>
              </div>
            </>
          )}

          {/* Contenido: unico contenedor con scroll */}
          <div
            className="admin-modal-content-scroll"
            style={{
              display: "flex",
              flex: "1 1 auto",
              minHeight: 0,
              overflowX: "hidden",
              overflowY: "auto",
              margin: 0,
            }}
          >
            <div
              className="admin-modal-content-inner"
              style={{
                margin: 0,
                padding: 0,
                width: "100%",
                opacity: isLoading ? 0.55 : 1,
                pointerEvents: isLoading ? "none" : "auto",
                transition: "opacity 0.2s ease",
                filter: isLoading ? "grayscale(0.15)" : "none",
              }}
              aria-hidden={isLoading}
            >
              {content}
            </div>
          </div>

          {isLoading && (
            <div className="admin-modal-busy-overlay" role="status" aria-live="polite">
              <span className="admin-modal-busy-spinner" aria-hidden />
              <span>{busyLabel}</span>
            </div>
          )}

          {isLoading && (
            <div className="admin-modal-loading-warning" role="status" aria-live="polite">
              <AlertTriangle size={16} strokeWidth={2.4} aria-hidden />
              <span>
                No actualices ni cierres el navegador mientras se completa la petición.
              </span>
            </div>
          )}

          {/* Botones de Accion */}
          {showActionBar && (
            <div className="admin-modal-actions">
              {showCancel && !hideCancel ? (
                <button
                  disabled={isLoading}
                  className={backAsPrimary ? "admin-modal-btn-confirm" : "admin-modal-btn-cancel"}
                  style={backAsPrimary ? { padding: "12px 28px", minWidth: 148 } : undefined}
                  onClick={handleClose}
                >
                  {cancelLabel || "Cancelar"}
                </button>
              ) : null}
              <button
                disabled={isLoading}
                className={`admin-modal-btn-confirm${isLoading ? " is-loading" : ""}`}
                style={{
                  padding: "12px 28px",
                  minWidth: 148,
                  backgroundColor: type === 'error' ? '#dc2626' : '#bb3d4b',
                  color: "white",
                  fontWeight: "600",
                  borderRadius: "10px",
                  border: "none",
                  cursor: isLoading ? "wait" : "pointer",
                  boxShadow: "0 8px 16px -8px rgba(187, 61, 75, 0.55)",
                  transition: "background-color 0.2s, opacity 0.2s",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                  gap: 8,
                  opacity: isLoading ? 0.92 : 1,
                }}
                onClick={handleConfirm}
              >
                {isLoading && (
                  <span className="admin-modal-spinner admin-modal-spinner--sm" aria-hidden />
                )}
                {confirmButtonLabel}
              </button>
            </div>
          )}
        </Box>
      </Modal>

      {/* Segundo Modal de Confirmacin para Cierre */}
      {showConfirmClose && (
        <Modal
          open={showConfirmClose}
          onClose={() => setShowConfirmClose(false)}
          sx={{ zIndex: 10050 }}
          className="flex justify-center items-center"
          slotProps={{
            backdrop: {
              className: "animate-fade-in-overlay",
              sx: { backgroundColor: "rgba(0, 0, 0, 0.6)" }
            }
          }}
        >
          <Box className="admin-modal-box" sx={{ maxWidth: "400px", padding: "24px", textAlign: "center" }}>
            <AlertTriangle size={48} color="#eab308" style={{ margin: "0 auto 16px auto" }} />
            <Typography variant="h6" sx={{ fontWeight: "bold", mb: 2 }}>
              ¿Descartar cambios?
            </Typography>
            <Typography sx={{ color: "#4b5563", mb: 3 }}>
              Tienes datos sin guardar. ¿Estás seguro de que deseas cerrar y perder la información?
            </Typography>
            <div className="admin-modal-actions">
              <button
                onClick={() => setShowConfirmClose(false)}
                className="admin-modal-btn-cancel"
              >
                No, volver
              </button>
              <button
                onClick={forceClose}
                className="admin-modal-btn-confirm"
                style={{
                  background: "linear-gradient(135deg, #dc2626 0%, #b91c1c 100%)",
                }}
              >
                Sí, cerrar
              </button>
            </div>
          </Box>
        </Modal>
      )}
    </div>
  );
};

export default ModalComponent;
































