// Attachment handling for the AI chat composer.
//
// Images are normalised in the browser before they ever reach Rust: decoded,
// downscaled to a model-friendly max dimension, and re-encoded as JPEG. That
// gives us three things for free — HEIC / exotic formats become something the
// model APIs accept, oversized phone photos shrink to a sane token cost, and the
// bytes are consistent regardless of source. Rust persists them into the chat's
// folder (as `![[timestamped name]]`) and forwards the base64 as a vision block.
//
// Non-image files that are plainly text (md/txt/csv/code/json…) are read as UTF-8
// and folded into the message text as a fenced block, so the model can analyse
// them without any special API support. Anything else (PDF, binaries) is rejected
// with a clear reason rather than silently dropped.

/** One prepared attachment, matching Rust `AttachmentInput` (serde camelCase). */
export interface AgentAttachment {
  filename: string;
  mediaType: string; // "image/jpeg" (normalised image) or "application/pdf"
  dataB64: string; // base64, no data: prefix
}
/** @deprecated alias kept for callers that imported the old name. */
export type AgentImage = AgentAttachment;

/** Largest dimension we send — Anthropic downsamples above ~1568px anyway. */
const MAX_DIM = 1568;
const JPEG_QUALITY = 0.85;

const TEXT_EXTS = new Set([
  "txt", "md", "markdown", "csv", "tsv", "json", "yaml", "yml", "toml", "xml",
  "html", "htm", "css", "js", "jsx", "ts", "tsx", "py", "rs", "go", "rb", "java",
  "c", "h", "cpp", "hpp", "cs", "swift", "kt", "sh", "bash", "zsh", "sql", "log",
  "ini", "conf", "env", "gitignore", "mw",
]);

const extOf = (name: string): string => {
  const i = name.lastIndexOf(".");
  return i >= 0 ? name.slice(i + 1).toLowerCase() : "";
};

export function isImageFile(file: File): boolean {
  if (file.type.startsWith("image/")) return true;
  return ["png", "jpg", "jpeg", "gif", "webp", "heic", "heif", "bmp", "tiff", "tif"].includes(extOf(file.name));
}

export function isTextFile(file: File): boolean {
  if (file.type.startsWith("text/")) return true;
  if (file.type === "application/json") return true;
  return TEXT_EXTS.has(extOf(file.name));
}

export function isPdfFile(file: File): boolean {
  return file.type === "application/pdf" || extOf(file.name) === "pdf";
}

/** Anthropic accepts PDFs up to 32 MB; reject anything bigger up front. */
const MAX_PDF_BYTES = 32 * 1024 * 1024;

/** `YYYY-MM-DD HHMM SS` — the vault's timestamp naming convention. */
function stamp(d: Date): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}${p(d.getMinutes())} ${p(d.getSeconds())}`;
}

/** Strip characters that would break an Obsidian `![[...]]` embed or a filename. */
function safeBase(name: string): string {
  const dot = name.lastIndexOf(".");
  const base = (dot > 0 ? name.slice(0, dot) : name).trim();
  const cleaned = base.replace(/[\\/\[\]|#^]+/g, " ").replace(/\s+/g, " ").trim();
  return cleaned || "image";
}

function loadImage(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error("could not decode image"));
    img.src = url;
  });
}

/**
 * Normalise one image file to a downscaled JPEG. `at` + `index` produce a unique
 * timestamped vault filename shared across a batch (so a raw `ls` reads in order).
 */
export async function prepareImage(file: File, at: Date, index: number): Promise<AgentAttachment> {
  const url = URL.createObjectURL(file);
  try {
    const img = await loadImage(url);
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    if (!w || !h) throw new Error("empty image");
    const scale = Math.min(1, MAX_DIM / Math.max(w, h));
    const cw = Math.max(1, Math.round(w * scale));
    const ch = Math.max(1, Math.round(h * scale));
    const canvas = document.createElement("canvas");
    canvas.width = cw;
    canvas.height = ch;
    const ctx = canvas.getContext("2d");
    if (!ctx) throw new Error("no 2d canvas context");
    ctx.drawImage(img, 0, 0, cw, ch);
    const dataUrl = canvas.toDataURL("image/jpeg", JPEG_QUALITY);
    const comma = dataUrl.indexOf(",");
    const dataB64 = comma >= 0 ? dataUrl.slice(comma + 1) : dataUrl;
    const suffix = index > 0 ? ` ${index + 1}` : "";
    const filename = `${stamp(at)} ${safeBase(file.name)}${suffix}.jpg`;
    return { filename, mediaType: "image/jpeg", dataB64 };
  } finally {
    URL.revokeObjectURL(url);
  }
}

/** Read a text file as UTF-8 for inlining into the message. */
export function readTextFile(file: File): Promise<string> {
  return file.text();
}

/** Base64-encode arbitrary file bytes (no canvas) via a data URL. */
function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => {
      const s = String(r.result ?? "");
      const comma = s.indexOf(",");
      resolve(comma >= 0 ? s.slice(comma + 1) : s);
    };
    r.onerror = () => reject(new Error("could not read file"));
    r.readAsDataURL(file);
  });
}

/** Prepare a PDF as a document attachment (no re-encoding). */
export async function prepareDocument(file: File, at: Date, index: number): Promise<AgentAttachment> {
  if (file.size > MAX_PDF_BYTES) throw new Error("PDF too large (32 MB max)");
  const dataB64 = await fileToBase64(file);
  const suffix = index > 0 ? ` ${index + 1}` : "";
  const filename = `${stamp(at)} ${safeBase(file.name)}${suffix}.pdf`;
  return { filename, mediaType: "application/pdf", dataB64 };
}

/** Fenced-code wrapper for an inlined text attachment. */
export function inlineTextBlock(filename: string, content: string): string {
  const lang = extOf(filename);
  const fence = content.includes("```") ? "~~~" : "```";
  return `Attached file \`${filename}\`:\n\n${fence}${lang}\n${content.replace(/\s+$/, "")}\n${fence}`;
}

export interface PreparedAttachments {
  /** Model-ready attachments (normalised images + PDFs), passed to the turn. */
  attachments: AgentAttachment[];
  /** Data URLs of attached images, for the optimistic user bubble. */
  imagePreviews: string[];
  /** Names of non-image attachments (PDFs), for a file chip in the bubble. */
  fileNames: string[];
  /** Text appended to the message body (inlined text files). */
  appendedText: string;
  /** Files we couldn't handle, by name, with a short reason. */
  rejected: { name: string; reason: string }[];
}

/**
 * Turn a batch of dropped/pasted/picked files into model-ready attachments.
 * Images are normalised, PDFs are passed as document blocks, text files are
 * inlined into the message body, and anything else is rejected with a reason.
 */
export async function prepareAttachments(files: File[]): Promise<PreparedAttachments> {
  const at = new Date();
  const attachments: AgentAttachment[] = [];
  const imagePreviews: string[] = [];
  const fileNames: string[] = [];
  const textParts: string[] = [];
  const rejected: { name: string; reason: string }[] = [];
  const imageFiles = files.filter(isImageFile);
  const pdfFiles = files.filter(isPdfFile);
  let imgIndex = 0;
  let pdfIndex = 0;
  for (const file of files) {
    try {
      if (isImageFile(file)) {
        const img = await prepareImage(file, at, imageFiles.length > 1 ? imgIndex : 0);
        imgIndex += 1;
        attachments.push(img);
        imagePreviews.push(`data:${img.mediaType};base64,${img.dataB64}`);
      } else if (isPdfFile(file)) {
        const doc = await prepareDocument(file, at, pdfFiles.length > 1 ? pdfIndex : 0);
        pdfIndex += 1;
        attachments.push(doc);
        fileNames.push(doc.filename);
      } else if (isTextFile(file)) {
        const text = await readTextFile(file);
        textParts.push(inlineTextBlock(file.name, text));
      } else {
        rejected.push({ name: file.name, reason: "unsupported type (images, PDFs, and text files)" });
      }
    } catch (e) {
      rejected.push({ name: file.name, reason: e instanceof Error ? e.message : "could not read" });
    }
  }
  return { attachments, imagePreviews, fileNames, appendedText: textParts.join("\n\n"), rejected };
}
