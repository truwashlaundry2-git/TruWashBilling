import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express from "express";
import { deleteBill, deleteRate, enabled, initDatabase, readState, replaceAll, replaceRates, saveBill, saveRate, saveShop } from "./db.js";
import { logoutWhatsApp, sendBill, startWhatsApp, whatsAppStatus } from "./whatsapp.js";

const app = express();
const distDir = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "dist");
const hasDist = fs.existsSync(path.join(distDir, "index.html"));

app.use(express.json({ limit: "8mb" }));

app.get("/health", (_req, res) => {
  res.type("text").send("ok");
});

function databaseOff(_req, res, next) {
  if (!enabled) {
    res.status(503).json({ error: "Database is not connected.", code: "NO_DATABASE" });
    return;
  }
  next();
}

app.get("/api/state", databaseOff, async (_req, res) => {
  try {
    res.json(await readState());
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not read the shop database." });
  }
});

app.put("/api/shop", databaseOff, async (req, res) => {
  try {
    res.json(await saveShop(req.body || {}));
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not save shop settings." });
  }
});

app.put("/api/bills/:id", databaseOff, async (req, res) => {
  try {
    res.json(await saveBill({ ...req.body, id: req.params.id }));
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not save the bill." });
  }
});

app.delete("/api/bills/:id", databaseOff, async (req, res) => {
  try {
    await deleteBill(req.params.id);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not delete the bill." });
  }
});

app.put("/api/rates/:id", databaseOff, async (req, res) => {
  try {
    res.json(await saveRate({ ...req.body, id: req.params.id }));
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not save the rate." });
  }
});

app.delete("/api/rates/:id", databaseOff, async (req, res) => {
  try {
    await deleteRate(req.params.id);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not delete the rate." });
  }
});

app.put("/api/rates", databaseOff, async (req, res) => {
  try {
    const rates = Array.isArray(req.body?.rates) ? req.body.rates : [];
    await replaceRates(rates, req.body?.ratesVersion);
    res.json({ ok: true });
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not replace rates." });
  }
});

app.put("/api/state", databaseOff, async (req, res) => {
  try {
    const body = req.body || {};
    await replaceAll({
      shop: body.shop,
      rates: Array.isArray(body.rates) ? body.rates : [],
      bills: Array.isArray(body.bills) ? body.bills : [],
      ratesVersion: body.ratesVersion,
    });
    res.json(await readState());
  } catch (error) {
    res.status(500).json({ error: error.message || "Could not replace the shop data." });
  }
});

app.get("/api/whatsapp/status", (_req, res) => {
  res.json(whatsAppStatus());
});

app.post("/api/whatsapp/logout", async (_req, res) => {
  await logoutWhatsApp();
  res.json(whatsAppStatus());
});

app.post("/api/whatsapp/send", async (req, res) => {
  try {
    const { bill, shop } = req.body || {};
    if (!bill || !shop) {
      res.status(400).json({ error: "Missing bill.", code: "BAD_REQUEST" });
      return;
    }
    const result = await sendBill(bill, shop);
    res.json(result);
  } catch (error) {
    const code = error.code || "SEND_FAILED";
    const status = code === "NOT_LINKED" || code === "BAD_PHONE" || code === "NOT_ON_WHATSAPP" ? 400 : 500;
    res.status(status).json({ error: error.message || "WhatsApp could not send this bill.", code });
  }
});

if (hasDist) {
  app.use(express.static(distDir, { index: false }));
  app.get(/^(?!\/api\/).*/, (_req, res) => {
    res.sendFile(path.join(distDir, "index.html"));
  });
}

const port = Number(process.env.PORT) || 8787;
const host = process.env.PORT ? "0.0.0.0" : "127.0.0.1";

app.listen(port, host, async () => {
  console.log(`TruWash server listening on http://${host}:${port}`);
  if (hasDist) console.log("Serving built billing app.");
  if (enabled) {
    try {
      await initDatabase();
      console.log("Shop database connected.");
    } catch (error) {
      console.error("Shop database failed:", error.message);
    }
  } else {
    console.log("DATABASE_URL is not set. Bills stay in the browser.");
  }
  if (process.env.DISABLE_WHATSAPP !== "1") startWhatsApp();
});
