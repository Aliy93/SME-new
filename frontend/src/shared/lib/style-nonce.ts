/**
 * The root layout runs this first in <head>, with the request's CSP nonce:
 * every <style> element a script creates from then on (toasts, scroll locking,
 * the one-time-code input, Radix viewports) carries the nonce, which the CSP
 * requires in production.
 *
 * Markup injected into the page is parsed, not created by a script, so a
 * <style> smuggled in that way is still refused. The nonce is base64; JSON
 * quoting keeps it a plain string literal regardless.
 */
export function styleNonceScript(nonce: string): string {
  return (
    '(function(n){var c=document.createElement;document.createElement=function(){' +
    'var e=c.apply(document,arguments);' +
    "if(e.localName==='style'&&!e.getAttribute('nonce'))e.setAttribute('nonce',n);" +
    `return e}})(${JSON.stringify(nonce)})`
  );
}
