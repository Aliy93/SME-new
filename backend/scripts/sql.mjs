// Dev helper: run SQL against DATABASE_URL and print rows.  node scripts/sql.mjs "select 1 as one"
import 'dotenv/config';
import sql from 'mssql';
import { toMssqlConfig } from './sqlserver-url.mjs';

const pool = await new sql.ConnectionPool(toMssqlConfig(process.env.DATABASE_URL)).connect();
for (const statement of process.argv.slice(2)) {
  try {
    const res = await pool.request().query(statement);
    console.log(JSON.stringify(res.recordset ?? res.rowsAffected, (_k, v) => (typeof v === 'bigint' ? v.toString() : v)));
  } catch (error) {
    console.log(`ERROR: ${error.message}`);
  }
}
await pool.close();
