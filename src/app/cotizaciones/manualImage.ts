/** Reduce la imagen a JPEG liviano (data URL) para guardarla en la cotización. */
export function readManualImage(file: File): Promise<string> {
  if (!/^image\/(jpeg|png|webp)$/i.test(file.type)) {
    return Promise.reject(new Error("Usa una imagen JPG, PNG o WEBP."));
  }
  if (file.size > 8 * 1024 * 1024) {
    return Promise.reject(new Error("La imagen debe pesar menos de 8 MB."));
  }
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error("No se pudo leer la imagen."));
    reader.onload = () => {
      const source = new Image();
      source.onload = () => {
        const max = 440;
        const longest = Math.max(source.width, source.height) || 1;
        const scale = Math.min(1, max / longest);
        const canvas = document.createElement("canvas");
        canvas.width = Math.max(1, Math.round(source.width * scale));
        canvas.height = Math.max(1, Math.round(source.height * scale));
        const ctx = canvas.getContext("2d");
        if (!ctx) {
          reject(new Error("No se pudo preparar la imagen."));
          return;
        }
        ctx.fillStyle = "#ffffff";
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.drawImage(source, 0, 0, canvas.width, canvas.height);
        const dataUrl = canvas.toDataURL("image/jpeg", 0.82);
        if (dataUrl.length > 700_000) {
          reject(new Error("La imagen sigue siendo muy pesada. Prueba con otra."));
          return;
        }
        resolve(dataUrl);
      };
      source.onerror = () => reject(new Error("La imagen no es válida."));
      source.src = String(reader.result || "");
    };
    reader.readAsDataURL(file);
  });
}
