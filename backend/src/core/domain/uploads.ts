/**
 * Checks for files people upload, shared by every place that takes one:
 *
 *  - what a file is comes from its first bytes (its signature), never from
 *    its name or the type the browser claims;
 *  - base64 content must be well-formed, not merely decodable;
 *  - a name carrying a script, executable or markup extension anywhere
 *    ("invoice.php.jpg", "page.html") is refused;
 *  - the name kept is the client's base name, made safe, with the extension
 *    of what the file really is ("photo.v2.jpeg" → "photo_v2.jpg").
 *
 * Uploads are kept outside any web root and served with their checked type and
 * `nosniff`, so nothing uploaded is ever executed.
 */

export const UPLOAD_KINDS = {
  pdf: { mime: 'application/pdf', extension: 'pdf', label: 'PDF' },
  jpeg: { mime: 'image/jpeg', extension: 'jpg', label: 'JPEG' },
  png: { mime: 'image/png', extension: 'png', label: 'PNG' },
  webp: { mime: 'image/webp', extension: 'webp', label: 'WEBP' },
} as const;

export type UploadKind = keyof typeof UPLOAD_KINDS;

const startsWith = (bytes: Uint8Array, prefix: readonly number[], offset = 0): boolean =>
  bytes.length >= offset + prefix.length && prefix.every((b, i) => bytes[offset + i] === b);

/** What a file is, read from its first bytes; null when it is none of UPLOAD_KINDS. */
export function sniffUpload(bytes: Uint8Array): UploadKind | null {
  if (startsWith(bytes, [0x25, 0x50, 0x44, 0x46, 0x2d])) return 'pdf'; // %PDF-
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  // RIFF....WEBP
  if (startsWith(bytes, [0x52, 0x49, 0x46, 0x46]) && startsWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)) {
    return 'webp';
  }
  return null;
}

/**
 * Extensions of files that run or render as active content somewhere (server
 * scripts, executables, markup). Kept in step with the web app's pickers
 * (frontend shared/lib/file-names.ts).
 */
export const ACTIVE_EXTENSIONS: ReadonlySet<string> = new Set(
  [
    'php php3 php4 php5 php7 php8 phtml pht phar phps asp aspx ascx ashx asmx axd cer asa',
    'jsp jspx jsw jsv jspf cfm cfml cgi pl py pyc rb sh bash zsh ksh csh ps1 psm1 psd1',
    'bat cmd exe dll msi msp scr pif vb vbs vbe js mjs cjs jse wsf wsh wsc hta jar war',
    'html htm xhtml shtml shtm stm svg svgz xml xsl xslt swf lnk reg cpl scf htaccess',
  ]
    .join(' ')
    .split(' '),
);

/** The last path segment of a client's file name. */
const baseNameOf = (name: string): string => name.split(/[\\/]/).pop() ?? '';

/**
 * Whether a script, executable or markup extension is anywhere in the name. A
 * name without an extension passes: phones hand over files named "1000012345".
 */
export function hasActiveExtension(name: string): boolean {
  return baseNameOf(name)
    .toLowerCase()
    .split('.')
    .slice(1)
    .some((extension) => ACTIVE_EXTENSIONS.has(extension.trim()));
}

/** What staff and borrowers are told about such a name. */
export const ACTIVE_NAME_MESSAGE =
  'The file name contains an extension that is not allowed. Rename the file so it ends in a single extension, such as .pdf or .jpg.';

/**
 * The client's base name made safe to show and to put in a header: letters,
 * digits, dashes and spaces; the dots before the last extension become "_".
 */
export function cleanBaseName(name: string | null | undefined, fallback = 'document'): string {
  const parts = baseNameOf(name ?? '')
    .replace(/[^\w.\- ]+/g, '_')
    .split('.')
    .map((part) => part.trim())
    .filter(Boolean);
  if (parts.length === 0) return fallback;
  if (parts.length === 1) return parts[0]!.slice(0, 120);
  const extension = parts.pop()!.slice(0, 10);
  return `${parts.join('_').slice(0, 109)}.${extension}`;
}

/** The name to keep for an upload whose content is `kind`: "test.v2.jpeg" → "test_v2.jpg". */
export function safeUploadName(
  name: string | null | undefined,
  kind: UploadKind,
  fallback = 'document',
): string {
  const cleaned = cleanBaseName(name, fallback);
  const dot = cleaned.lastIndexOf('.');
  const stem = dot > 0 ? cleaned.slice(0, dot) : cleaned.slice(0, 109);
  return `${stem}.${UPLOAD_KINDS[kind].extension}`;
}

/** Strict base64 (as browsers' FileReader writes it); null for anything else. */
export function decodeBase64(text: string): Buffer | null {
  if (!text || text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) return null;
  return Buffer.from(text, 'base64');
}

/** A `data:<type>;base64,<content>` URI, decoded; null when it is not one. */
export function parseDataUri(value: string): { mime: string; bytes: Buffer } | null {
  const match = /^data:([a-z0-9.+-]+\/[a-z0-9.+-]+);base64,(.*)$/i.exec(value);
  const bytes = match ? decodeBase64(match[2]!) : null;
  return match && bytes ? { mime: match[1]!.toLowerCase(), bytes } : null;
}

/** What could make an SVG do more than draw. */
const ACTIVE_SVG = [
  /<\s*(?:[\w-]+:)?(?:script|foreignobject|iframe|embed|object|handler|set|animate\w*)\b/i,
  /<!(?:doctype|entity)|<\?xml-stylesheet|@import/i,
  /\bon[a-z]+\s*=/i,
  /javascript:|data:/i,
  // A reference may only point inside the file: quoted or not, it must start with "#".
  /href\s*=\s*(?:["'](?!#)|[^"'#\s>])/i,
  /url\(\s*(?!["']?#)/i,
];

/**
 * An SVG that can only draw: no scripts, event handlers, animation, embedded
 * documents, entity declarations or references outside the file. (Icons are
 * shown through <img>, which runs nothing; this keeps them inert anywhere.)
 */
export function isInertSvg(bytes: Uint8Array): boolean {
  let markup: string;
  try {
    markup = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return false;
  }
  return /<svg[\s>/]/i.test(markup) && !ACTIVE_SVG.some((pattern) => pattern.test(markup));
}

const kilobytes = (bytes: number) => Math.round(bytes / 1024);

/**
 * Why an image sent as a `data:` URI cannot be kept, or null when it can: one of
 * the allowed types, within the size, and content that is what it claims to be.
 */
export function inlineImageProblem(
  value: string,
  allowed: { kinds: readonly UploadKind[]; svg?: boolean; maxBytes: number },
): string | null {
  const labels = allowed.kinds.map((kind): string => UPLOAD_KINDS[kind].label);
  if (allowed.svg) labels.push('SVG');
  const last = labels.pop()!;
  const list = labels.length ? `${labels.join(', ')} or ${last}` : last;
  const wanted = `Upload a ${list} image under ${kilobytes(allowed.maxBytes)} KB.`;
  const image = parseDataUri(value);
  if (!image || image.bytes.length === 0 || image.bytes.length > allowed.maxBytes) return wanted;
  if (allowed.svg && image.mime === 'image/svg+xml') {
    return isInertSvg(image.bytes)
      ? null
      : 'This SVG contains scripts, links or other active content. Export it as a plain drawing, or upload a PNG.';
  }
  const claimed = allowed.kinds.find((kind) => UPLOAD_KINDS[kind].mime === image.mime);
  if (!claimed) return wanted;
  return sniffUpload(image.bytes) === claimed
    ? null
    : 'The content of the file does not match its type. Save the picture again and upload that file.';
}
