// pdf.js ships its worker as a module without type declarations. It is
// imported once, so the PDF is parsed on the page's own thread (see pdf-pages.tsx).
declare module 'pdfjs-dist/build/pdf.worker.min.mjs' {
  export const WorkerMessageHandler: unknown;
}
