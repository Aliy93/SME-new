/**
 * Runs in the browser once, after the framework's start-up code and before
 * hydration (see node_modules/next/dist/docs → instrumentation-client).
 *
 * Next.js publishes its exact version as `window.next.version`, which is what
 * technology scanners read to report "Next.js 16.x.y": a ready-made lookup key
 * for known vulnerabilities. Nothing in the framework or the app reads it back,
 * so it is dropped. (The `X-Powered-By` header is already off in next.config.ts.)
 */
try {
  delete (window as unknown as { next?: { version?: string } }).next?.version;
} catch {
  // Never let this stop the app from starting.
}

export {};
