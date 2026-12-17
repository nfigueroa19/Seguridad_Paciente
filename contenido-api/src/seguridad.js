/* Cabeceras de seguridad. Única fuente: las usan el Worker (src/index.js) y la construcción (herramientas/build/construir.mjs → dist/_headers).
   Si se agrega un dominio externo (fuentes, CDN, video), se cambia aquí. */
const VIDEOS = 'https://videos-segpaciente.hosusana.com';
const CSP = [
  "default-src 'self'",
  "script-src 'self' https://static.cloudflareinsights.com",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  "font-src 'self' data: https://fonts.gstatic.com",
  `img-src 'self' data: blob: ${VIDEOS}`,
  `media-src 'self' blob: ${VIDEOS}`,
  `connect-src 'self' ${VIDEOS} https://cloudflareinsights.com`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join('; ');
export const CABECERAS_SEGURIDAD = {
  'content-security-policy': CSP,
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()',
  'cross-origin-opener-policy': 'same-origin',
  'cross-origin-resource-policy': 'same-origin',
};
