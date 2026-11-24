/**
 * DATABASE_URL for SQL Server, in the form the Prisma CLI reads:
 *
 *   sqlserver://HOST[:PORT];database=NAME;user=LOGIN;password={SECRET};encrypt=true;trustServerCertificate=true
 *
 * A value containing `;` or `}` is wrapped in braces (`password={p;ss}`, a
 * closing brace doubled). The runtime driver takes the same settings as an
 * object, built here so there is one connection string to configure.
 */
export interface SqlServerConnection {
  server: string;
  port?: number;
  instanceName?: string;
  database: string;
  user?: string;
  password?: string;
  encrypt: boolean;
  trustServerCertificate: boolean;
}

export function isSqlServerUrl(value: string): boolean {
  return /^sqlserver:\/\/[^;]+;/i.test(value);
}

export function parseSqlServerUrl(url: string): SqlServerConnection {
  if (!isSqlServerUrl(url))
    throw new Error('DATABASE_URL must be a sqlserver:// connection string');
  const rest = url.slice('sqlserver://'.length);
  const parts: string[] = [];
  let current = '';
  let braced = false;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i]!;
    if (braced) {
      if (ch === '}' && rest[i + 1] === '}') {
        current += '}';
        i += 1;
      } else if (ch === '}') braced = false;
      else current += ch;
    } else if (ch === '{') braced = true;
    else if (ch === ';') {
      parts.push(current);
      current = '';
    } else current += ch;
  }
  if (current) parts.push(current);

  const [host = '', ...pairs] = parts;
  const settings = new Map<string, string>();
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at > 0) settings.set(pair.slice(0, at).trim().toLowerCase(), pair.slice(at + 1));
  }
  const [hostAndInstance = '', portText] = host.split(':');
  const [server = '', instanceName] = hostAndInstance.split(String.fromCharCode(92));
  const flag = (name: string, fallback: boolean) =>
    settings.has(name) ? settings.get(name)!.toLowerCase() === 'true' : fallback;
  const database = settings.get('database') ?? settings.get('initial catalog') ?? '';
  if (!server || !database) throw new Error('DATABASE_URL needs a host and a database');
  return {
    server,
    ...(portText ? { port: Number(portText) } : {}),
    ...(instanceName ? { instanceName } : {}),
    database,
    user: settings.get('user') ?? settings.get('username') ?? settings.get('uid'),
    password: settings.get('password') ?? settings.get('pwd'),
    encrypt: flag('encrypt', true),
    trustServerCertificate: flag('trustservercertificate', false),
  };
}

/** Driver configuration (node-mssql) for a connection, with the pool size. */
export function toMssqlConfig(url: string, poolMax: number) {
  const c = parseSqlServerUrl(url);
  return {
    server: c.server,
    ...(c.port ? { port: c.port } : {}),
    database: c.database,
    user: c.user,
    password: c.password,
    pool: { max: poolMax, min: 0 },
    options: {
      encrypt: c.encrypt,
      trustServerCertificate: c.trustServerCertificate,
      ...(c.instanceName ? { instanceName: c.instanceName } : {}),
    },
  };
}

/** The connection string with the password masked, for logs and diagnostics. */
export function redactSqlServerUrl(url: string): string {
  return url.replace(/(password|pwd)=(\{(?:[^}]|\}\})*\}|[^;]*)/gi, '$1=****');
}
