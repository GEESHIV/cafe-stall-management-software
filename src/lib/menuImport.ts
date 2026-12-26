import type { Worker } from "tesseract.js";

export interface ParsedMenuItem {
  name: string;
  price: number;
  category: string;
}

type ProgressHandler = (progress: number, message: string) => void;

const MAX_FILE_SIZE = 20 * 1024 * 1024;
const MAX_PDF_PAGES = 20;

function priceFromText(value: string): number | null {
  const match = value.trim().match(/^(?:₹\s*|rs\.?\s*|inr\s*)?(\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?)(?:\s*\/-)?$/i);
  if (!match) return null;
  const price = Number(match[1].replace(/,/g, ""));
  return Number.isFinite(price) && price > 0 ? price : null;
}

function isCategoryHeading(line: string): boolean {
  const words = line.split(/\s+/);
  return line.endsWith(":")
    || (words.length <= 4 && line === line.toLocaleUpperCase() && /[A-Z]/.test(line))
    || (words.length <= 3 && words.every((word) => /^[A-Z][a-z]+$/.test(word)));
}

function splitCsvRow(line: string): string[] {
  const fields: string[] = [];
  let field = "";
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"' && quoted && line[index + 1] === '"') {
      field += '"';
      index += 1;
    } else if (character === '"') {
      quoted = !quoted;
    } else if (character === "," && !quoted) {
      fields.push(field.trim());
      field = "";
    } else {
      field += character;
    }
  }
  fields.push(field.trim());
  return fields;
}

export function parseMenuText(text: string, isCsv = false): ParsedMenuItem[] {
  const items: ParsedMenuItem[] = [];
  let category = "";

  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim().replace(/^[*•-]\s*/, "").replace(/^\d+[.)]\s*/, "");
    if (!line) continue;

    if (isCsv) {
      const fields = splitCsvRow(line);
      const priceIndex = fields.findIndex((field) => priceFromText(field) !== null);
      if (priceIndex >= 0) {
        const name = fields[0];
        const price = priceFromText(fields[priceIndex]);
        const categoryField = fields.length === 3
          ? fields[priceIndex === 1 ? 2 : 1]
          : fields[priceIndex + 1] ?? "";
        if (name && price !== null && !/^(item|dish|name|menu item)$/i.test(name)) {
          items.push({ name, price, category: categoryField || category });
        }
        continue;
      }
      if (/^(item|dish|name|menu item).*(price|amount)/i.test(line)) continue;
    }

    const priceMatch = line.match(/(?:₹\s*|rs\.?\s*|inr\s*)?\d{1,5}(?:,\d{3})*(?:\.\d{1,2})?(?:\s*\/-)?\s*$/i);
    if (!priceMatch || priceMatch.index === undefined) {
      const heading = line.replace(/:$/, "").trim();
      if (heading.length <= 40 && isCategoryHeading(line)) category = heading;
      continue;
    }

    const price = priceFromText(priceMatch[0]);
    const name = line.slice(0, priceMatch.index).replace(/[\s–—:|,?-]+$/, "").trim();
    if (!name || price === null || /^(item|dish|name|menu item)$/i.test(name)) continue;
    items.push({ name, price, category });
  }

  return items;
}

export async function extractMenuText(file: File, onProgress: ProgressHandler): Promise<string> {
  if (file.size > MAX_FILE_SIZE) throw new Error("Please choose a file smaller than 20 MB.");
  const extension = file.name.split(".").pop()?.toLowerCase();

  if (extension === "txt" || extension === "csv") {
    onProgress(1, "Reading file");
    return file.text();
  }

  if (file.type === "application/pdf" || extension === "pdf") {
    const [pdfjs, workerAsset] = await Promise.all([
      import("pdfjs-dist"),
      import("pdfjs-dist/build/pdf.worker.min.mjs?url"),
    ]);
    pdfjs.GlobalWorkerOptions.workerSrc = workerAsset.default;
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
    const pdfDocument = await loadingTask.promise;
    let worker: Worker | null = null;
    let currentPage = 1;
    const pages: string[] = [];
    try {
      if (pdfDocument.numPages > MAX_PDF_PAGES) {
        throw new Error(`Please choose a PDF with ${MAX_PDF_PAGES} pages or fewer.`);
      }
      for (let pageNumber = 1; pageNumber <= pdfDocument.numPages; pageNumber += 1) {
        currentPage = pageNumber;
        const page = await pdfDocument.getPage(pageNumber);
        const textContent = await page.getTextContent();
        const textItems = textContent.items.filter((item) => "str" in item);
        const lines: { y: number; parts: { x: number; text: string }[] }[] = [];
        for (const item of textItems) {
          const line = lines.find((candidate) => Math.abs(candidate.y - item.transform[5]) < 3);
          if (line) line.parts.push({ x: item.transform[4], text: item.str });
          else lines.push({ y: item.transform[5], parts: [{ x: item.transform[4], text: item.str }] });
        }
        let pageText = lines
          .sort((a, b) => b.y - a.y)
          .map((line) => line.parts.sort((a, b) => a.x - b.x).map((part) => part.text).join(" "))
          .join("\n")
          .trim();

        if (!pageText) {
          if (!worker) {
            const { createWorker } = await import("tesseract.js");
            worker = await createWorker("eng", undefined, {
              logger: ({ progress, status }) => onProgress(
                (currentPage - 1 + progress) / pdfDocument.numPages,
                `Reading page ${currentPage} of ${pdfDocument.numPages}: ${status}`,
              ),
            });
          }
          const initialViewport = page.getViewport({ scale: 1 });
          const viewport = page.getViewport({
            scale: Math.min(2, 2800 / Math.max(initialViewport.width, initialViewport.height)),
          });
          const canvas = window.document.createElement("canvas");
          canvas.width = Math.ceil(viewport.width);
          canvas.height = Math.ceil(viewport.height);
          const context = canvas.getContext("2d");
          if (!context) throw new Error("Could not prepare a PDF page for reading.");
          await page.render({ canvas, canvasContext: context, viewport }).promise;
          pageText = (await worker.recognize(canvas)).data.text;
        } else {
          onProgress(pageNumber / pdfDocument.numPages, `Reading page ${pageNumber} of ${pdfDocument.numPages}`);
        }
        pages.push(pageText);
      }
      return pages.join("\n");
    } finally {
      if (worker) await worker.terminate();
      await loadingTask.destroy();
    }
  }

  if (!file.type.startsWith("image/")) {
    throw new Error("Choose a photo, PDF, CSV, or TXT file.");
  }

  const { createWorker } = await import("tesseract.js");
  const worker = await createWorker("eng", undefined, {
    logger: ({ progress, status }) => onProgress(progress, status),
  });
  try {
    onProgress(0, "Starting English text recognition");
    return (await worker.recognize(file)).data.text;
  } finally {
    await worker.terminate();
  }
}
