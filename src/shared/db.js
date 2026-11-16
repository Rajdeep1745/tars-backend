const { Pool } = require("pg");

const connectionString = process.env.DATABASE_URL;
const pool = connectionString ? new Pool({ connectionString }) : null;

async function transaction(work) {
  if (!pool) throw new Error("DATABASE_URL is not configured.");
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const value = await work(client);
    await client.query("COMMIT");
    return value;
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function requireDatabase() {
  if (!pool) throw new Error("DATABASE_URL is not configured.");
  return pool;
}

module.exports = {
  requireDatabase,
  transaction,
};
