import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface QueueTask {
  run: () => Promise<void>;
}

const MAX_CONCURRENT_RENDERS = 2;

export class PdfThumbnailRenderer {
  private loadingTasks = new Map<string, pdfjsLib.PDFDocumentLoadingTask>();
  private docPromises = new Map<string, Promise<pdfjsLib.PDFDocumentProxy>>();
  private thumbCache = new Map<string, string>();
  private inFlight = new Map<string, Promise<string>>();
  private queue: QueueTask[] = [];
  private activeCount = 0;

  private getOrLoadDocument(sourceId: string, bytes: Uint8Array): Promise<pdfjsLib.PDFDocumentProxy> {
    let promise = this.docPromises.get(sourceId);
    if (!promise) {
      // Clone bytes because PDF.js transfers the ArrayBuffer to its worker
      const dataCopy = bytes.slice();
      const loadingTask = pdfjsLib.getDocument({
        data: dataCopy,
        cMapUrl: '/pdfjs/cmaps/',
        cMapPacked: true,
        standardFontDataUrl: '/pdfjs/standard_fonts/',
        useSystemFonts: true
      });
      this.loadingTasks.set(sourceId, loadingTask);
      promise = loadingTask.promise.catch((err) => {
        this.loadingTasks.delete(sourceId);
        this.docPromises.delete(sourceId);
        throw err;
      });
      this.docPromises.set(sourceId, promise);
    }
    return promise;
  }

  private enqueue<T>(job: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const task: QueueTask = {
        run: async () => {
          try {
            const result = await job();
            resolve(result);
          } catch (err) {
            reject(err);
          } finally {
            this.activeCount--;
            this.pumpQueue();
          }
        }
      };
      this.queue.push(task);
      this.pumpQueue();
    });
  }

  private pumpQueue(): void {
    while (this.activeCount < MAX_CONCURRENT_RENDERS && this.queue.length > 0) {
      const next = this.queue.shift();
      if (!next) break;
      this.activeCount++;
      void next.run();
    }
  }

  public getCachedThumbnail(sourceId: string, pageIndex: number, targetWidth = 220): string | null {
    return this.thumbCache.get(`${sourceId}:${pageIndex}:${targetWidth}`) ?? null;
  }

  public renderThumbnail(
    sourceId: string,
    bytes: Uint8Array,
    pageIndex: number,
    targetWidth = 220
  ): Promise<string> {
    const cacheKey = `${sourceId}:${pageIndex}:${targetWidth}`;
    const cached = this.thumbCache.get(cacheKey);
    if (cached) {
      return Promise.resolve(cached);
    }

    const existing = this.inFlight.get(cacheKey);
    if (existing) {
      return existing;
    }

    const promise = this.enqueue(async () => {
      const doc = await this.getOrLoadDocument(sourceId, bytes);
      const page = await doc.getPage(pageIndex + 1);
      const baseViewport = page.getViewport({ scale: 1 });
      const scale = Math.min(2.0, Math.max(0.15, targetWidth / Math.max(baseViewport.width, 1)));
      const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
      const viewport = page.getViewport({ scale: scale * dpr });

      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.floor(viewport.width));
      canvas.height = Math.max(1, Math.floor(viewport.height));

      const ctx = canvas.getContext('2d', { alpha: false });
      if (!ctx) {
        throw new Error('無法取得 Canvas 2D 繪圖環境');
      }

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport
      }).promise;

      page.cleanup();

      const dataUrl = canvas.toDataURL('image/jpeg', 0.82);
      canvas.width = 0;
      canvas.height = 0;

      // Avoid caching if document was released while rendering
      if (this.docPromises.has(sourceId)) {
        this.thumbCache.set(cacheKey, dataUrl);
      }
      return dataUrl;
    }).finally(() => {
      this.inFlight.delete(cacheKey);
    });

    this.inFlight.set(cacheKey, promise);
    return promise;
  }

  public async renderHighResPage(
    sourceId: string,
    bytes: Uint8Array,
    pageIndex: number,
    additionalRotationDeg = 0,
    targetMaxPx = 1400
  ): Promise<{ dataUrl: string; widthPt: number; heightPt: number }> {
    const doc = await this.getOrLoadDocument(sourceId, bytes);
    const page = await doc.getPage(pageIndex + 1);
    const baseRotation = page.rotate || 0;
    const totalRotation = ((baseRotation + additionalRotationDeg) % 360 + 360) % 360;
    const baseViewport = page.getViewport({ scale: 1, rotation: totalRotation });
    const maxDim = Math.max(baseViewport.width, baseViewport.height, 1);
    const scale = Math.min(3.0, Math.max(0.5, targetMaxPx / maxDim));
    const viewport = page.getViewport({ scale, rotation: totalRotation });

    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));

    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) {
      throw new Error('無法取得 Canvas 2D 繪圖環境');
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({
      canvasContext: ctx,
      canvas,
      viewport
    }).promise;

    page.cleanup();
    const dataUrl = canvas.toDataURL('image/png');
    canvas.width = 0;
    canvas.height = 0;

    return {
      dataUrl,
      widthPt: baseViewport.width,
      heightPt: baseViewport.height
    };
  }

  public async releaseSource(sourceId: string): Promise<void> {
    const prefix = `${sourceId}:`;
    for (const key of Array.from(this.thumbCache.keys())) {
      if (key.startsWith(prefix)) {
        this.thumbCache.delete(key);
      }
    }
    const task = this.loadingTasks.get(sourceId);
    this.loadingTasks.delete(sourceId);
    this.docPromises.delete(sourceId);
    if (task) {
      try {
        await task.destroy();
      } catch {
        // ignore cleanup error
      }
    }
  }

  public async disposeAll(): Promise<void> {
    this.queue.length = 0;
    this.thumbCache.clear();
    this.inFlight.clear();
    const tasks = Array.from(this.loadingTasks.values());
    this.loadingTasks.clear();
    this.docPromises.clear();
    await Promise.allSettled(tasks.map((task) => task.destroy()));
  }
}
