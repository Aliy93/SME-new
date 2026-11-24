// DATABASE_URL (sqlserver://HOST:PORT;database=…;user=…;password={…};encrypt=true;…)
// as a node-mssql configuration. The application has the same parser in
// src/core/infrastructure/prisma/sqlserver-url.ts; scripts run without a build.
export function toMssqlConfig(url, overrides = {}) {
  if (!/^sqlserver:\/\//i.test(url)) throw new Error('DATABASE_URL must be a sqlserver:// connection string');
  const rest = url.slice('sqlserver://'.length);
  const parts = [];
  let current = '';
  let braced = false;
  for (let i = 0; i < rest.length; i += 1) {
    const ch = rest[i];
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
  const settings = new Map();
  for (const pair of pairs) {
    const at = pair.indexOf('=');
    if (at > 0) settings.set(pair.slice(0, at).trim().toLowerCase(), pair.slice(at + 1));
  }
  const [hostAndInstance, port] = host.split(':');
  const [server, instanceName] = hostAndInstance.split(String.fromCharCode(92));
  const flag = (name, fallback) =>
    settings.has(name) ? settings.get(name).toLowerCase() === 'true' : fallback;
  return {
    server,
    ...(port ? { port: Number(port) } : {}),
    database: settings.get('database'),
    user: settings.get('user'),
    password: settings.get('password'),
    options: {
      encrypt: flag('encrypt', true),
      trustServerCertificate: flag('trustservercertificate', false),
      ...(instanceName ? { instanceName } : {}),
    },
    ...overrides,
  };
}
