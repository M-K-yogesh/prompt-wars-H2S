export async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers || {});
  headers.set("X-Requested-With", "FindIt");

  const resp = await fetch(url, {
    ...options,
    headers,
    credentials: "same-origin",
  });

  const isJson = (resp.headers.get("content-type") || "").includes("application/json");
  const data = isJson ? await resp.json() : null;

  if (!resp.ok) {
    if (resp.status === 401 && !url.startsWith("/api/auth/") && typeof window !== "undefined") {
      window.location.href = "/login?expired=1";
    }
    const detail = (data && typeof data.detail === "string" && data.detail) || `Request failed (${resp.status})`;
    throw new Error(detail);
  }
  return data as T;
}

export async function compressImageToJpeg(file: File): Promise<File> {
  const img = new Image();
  const objectUrl = URL.createObjectURL(file);
  try {
    await new Promise<void>((resolve, reject) => {
      img.onload = () => resolve();
      img.onerror = () => reject(new Error("Could not read image."));
      img.src = objectUrl;
    });

    const maxDim = 1024;
    let { width, height } = img;
    if (width > maxDim || height > maxDim) {
      if (width >= height) {
        height = Math.round((height * maxDim) / width);
        width = maxDim;
      } else {
        width = Math.round((width * maxDim) / height);
        height = maxDim;
      }
    }

    const canvas = document.createElement("canvas");
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext("2d");
    if (!ctx) return file;
    ctx.drawImage(img, 0, 0, width, height);

    const blob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, "image/jpeg", 0.82)
    );
    if (!blob) return file;
    return new File([blob], file.name.replace(/\.[^.]+$/, ".jpg"), { type: "image/jpeg" });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}
