/**
 * File-name checks for upload pickers. They spare the user a round trip; the
 * server checks every upload again (name and content) and is the authority.
 */

/**
 * Extensions of files that run or render as active content somewhere (server
 * scripts, executables, markup). Kept in step with the backend
 * (core/domain/uploads.ts).
 */
const ACTIVE_EXTENSIONS = new Set(
  [
    'php php3 php4 php5 php7 php8 phtml pht phar phps asp aspx ascx ashx asmx axd cer asa',
    'jsp jspx jsw jsv jspf cfm cfml cgi pl py pyc rb sh bash zsh ksh csh ps1 psm1 psd1',
    'bat cmd exe dll msi msp scr pif vb vbs vbe js mjs cjs jse wsf wsh wsc hta jar war',
    'html htm xhtml shtml shtm stm svg svgz xml xsl xslt swf lnk reg cpl scf htaccess',
  ]
    .join(' ')
    .split(' '),
);

/** Whether a name carries such an extension in front of its last one ("invoice.php.jpg"). */
export function hasHiddenExtension(name: string): boolean {
  const base = name.split(/[\\/]/).pop() ?? '';
  return base
    .toLowerCase()
    .split('.')
    .slice(1, -1)
    .some((extension) => ACTIVE_EXTENSIONS.has(extension.trim()));
}
