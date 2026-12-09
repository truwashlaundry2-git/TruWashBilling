import pg from "pg";
import { defaultRates, defaultShop, RATES_VERSION } from "../src/lib/defaults.js";

const { Pool } = pg;

export const enabled = Boolean(process.env.DATABASE_URL);

let pool;

function sslFor(url) {
  if (/localhost|127\.0\.0\.1/.test(url)) return false;
  return { rejectUnauthorized: false };
}

function getPool() {
  if (!enabled) return null;
  if (!pool) {
    pool = new Pool({
      connectionString: process.env.DATABASE_URL,
      ssl: sslFor(process.env.DATABASE_URL),
    });
  }
  return pool;
}

export async function initDatabase() {
  const db = getPool();
  if (!db) return;
  await db.query(`
    CREATE TABLE IF NOT EXISTS shop (
      id int PRIMARY KEY CHECK (id = 1),
      data jsonb NOT NULL,
      rates_version int NOT NULL
    );
    CREATE TABLE IF NOT EXISTS rates (
      id text PRIMARY KEY,
      data jsonb NOT NULL,
      sort int NOT NULL
    );
    CREATE TABLE IF NOT EXISTS bills (
      id text PRIMARY KEY,
      data jsonb NOT NULL,
      created_at timestamptz NOT NULL
    );
  `);
  const existing = await db.query("SELECT id FROM shop WHERE id = 1");
  if (!existing.rowCount) {
    await replaceAll({ shop: defaultShop(), rates: defaultRates(), bills: [], ratesVersion: RATES_VERSION });
  }
}

export async function readState() {
  const db = getPool();
  const shop = await db.query("SELECT data, rates_version FROM shop WHERE id = 1");
  const rates = await db.query("SELECT data FROM rates ORDER BY sort ASC, id ASC");
  const bills = await db.query("SELECT data FROM bills ORDER BY created_at DESC");
  return {
    shop: shop.rows[0]?.data || defaultShop(),
    rates: rates.rows.map((row) => row.data),
    bills: bills.rows.map((row) => row.data),
    ratesVersion: shop.rows[0]?.rates_version ?? RATES_VERSION,
  };
}

export async function saveShop(shop) {
  const db = getPool();
  await db.query("UPDATE shop SET data = $1::jsonb WHERE id = 1", [JSON.stringify(shop)]);
  return shop;
}

export async function saveBill(bill) {
  const db = getPool();
  await db.query(
    `INSERT INTO bills (id, data, created_at)
     VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
    [bill.id, JSON.stringify(bill), bill.createdAt || new Date().toISOString()],
  );
  return bill;
}

export async function deleteBill(id) {
  await getPool().query("DELETE FROM bills WHERE id = $1", [id]);
}

export async function saveRate(rate) {
  const db = getPool();
  const found = await db.query("SELECT sort FROM rates WHERE id = $1", [rate.id]);
  const sort = found.rowCount ? found.rows[0].sort : ((await db.query("SELECT COALESCE(MAX(sort), 0) + 1 AS next FROM rates")).rows[0].next);
  await db.query(
    `INSERT INTO rates (id, data, sort) VALUES ($1, $2::jsonb, $3)
     ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data`,
    [rate.id, JSON.stringify(rate), sort],
  );
  return rate;
}

export async function deleteRate(id) {
  await getPool().query("DELETE FROM rates WHERE id = $1", [id]);
}

export async function replaceRates(rates, ratesVersion = RATES_VERSION) {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query("DELETE FROM rates");
    for (let index = 0; index < rates.length; index += 1) {
      const rate = rates[index];
      await client.query("INSERT INTO rates (id, data, sort) VALUES ($1, $2::jsonb, $3)", [rate.id, JSON.stringify(rate), index + 1]);
    }
    await client.query("UPDATE shop SET rates_version = $1 WHERE id = 1", [ratesVersion]);
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

export async function replaceAll({ shop, rates, bills, ratesVersion = RATES_VERSION }) {
  const db = getPool();
  const client = await db.connect();
  try {
    await client.query("BEGIN");
    await client.query(
      `INSERT INTO shop (id, data, rates_version) VALUES (1, $1::jsonb, $2)
       ON CONFLICT (id) DO UPDATE SET data = EXCLUDED.data, rates_version = EXCLUDED.rates_version`,
      [JSON.stringify(shop), ratesVersion],
    );
    await client.query("DELETE FROM rates");
    for (let index = 0; index < rates.length; index += 1) {
      const rate = rates[index];
      await client.query("INSERT INTO rates (id, data, sort) VALUES ($1, $2::jsonb, $3)", [rate.id, JSON.stringify(rate), index + 1]);
    }
    await client.query("DELETE FROM bills");
    for (const bill of bills) {
      await client.query(
        "INSERT INTO bills (id, data, created_at) VALUES ($1, $2::jsonb, $3)",
        [bill.id, JSON.stringify(bill), bill.createdAt || new Date().toISOString()],
      );
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}
