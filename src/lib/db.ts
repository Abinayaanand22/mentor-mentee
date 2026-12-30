import pg from "pg";

pg.types.setTypeParser(1082, (v) => v); // date stays "YYYY-MM-DD"
pg.types.setTypeParser(1700, Number); // marks and grade points

const globalForPool = globalThis as unknown as { portalPool?: pg.Pool };
export const pool = (globalForPool.portalPool ??= new pg.Pool({ connectionString: process.env.DATABASE_URL }));

export type Db = pg.Pool | pg.PoolClient;

export async function all<T>(db: Db, sql: string, params: unknown[] = []): Promise<T[]> {
  return (await db.query(sql, params)).rows as T[];
}

export async function one<T>(db: Db, sql: string, params: unknown[] = []): Promise<T | undefined> {
  return (await all<T>(db, sql, params))[0];
}

export async function transaction<T>(work: (db: pg.PoolClient) => Promise<T>): Promise<T> {
  const client = await pool.connect();
  try {
    await client.query("begin");
    const result = await work(client);
    await client.query("commit");
    return result;
  } catch (error) {
    await client.query("rollback");
    throw error;
  } finally {
    client.release();
  }
}
