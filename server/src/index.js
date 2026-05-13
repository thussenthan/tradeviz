import express from "express";
import fs from "node:fs";
import multer from "multer";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { computeAnalytics } from "./analytics.js";
import { clearAllData, createImport, getImports, getTransactions, insertTransactions } from "./db.js";
import { normalizeCsv } from "./importers.js";
import { getHistoricalPriceMap } from "./historicalPrices.js";
import { getQuotes } from "./quotes.js";

const app = express();
const upload = multer({ storage: multer.memoryStorage() });
const port = Number(process.env.PORT || 4141);
const host = process.env.HOST || "127.0.0.1";
const __dirname = path.dirname(fileURLToPath(import.meta.url));
const dist = path.resolve(__dirname, "../../dist");
const distIndex = path.join(dist, "index.html");

app.use(express.json());

function normalizeDate(value) {
  const text = String(value ?? "").trim();
  const isoMatch = text.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (isoMatch) return `${isoMatch[1]}-${isoMatch[2]}-${isoMatch[3]}`;

  const slashMatch = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slashMatch) {
    const [, month, day, year] = slashMatch;
    return `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}`;
  }

  const parsed = new Date(text);
  return Number.isNaN(parsed.getTime()) ? text : parsed.toISOString().slice(0, 10);
}

app.get("/api/health", (_req, res) => {
  res.json({ ok: true });
});

app.get("/api/imports", (_req, res) => {
  res.json({ imports: getImports() });
});

app.get("/api/transactions", (_req, res) => {
  res.json({ transactions: getTransactions() });
});

app.post("/api/import", upload.single("file"), (req, res, next) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "Missing CSV file." });
      return;
    }

    const broker = req.body.broker;
    if (!["robinhood", "schwab", "fidelity"].includes(String(broker).toLowerCase())) {
      res.status(400).json({ error: "Broker must be robinhood, schwab, or fidelity." });
      return;
    }

    const importId = createImport(broker, req.file.originalname);
    const rows = normalizeCsv({
      broker,
      filename: req.file.originalname,
      buffer: req.file.buffer,
      importId
    });

    const rowsImported = insertTransactions(rows);
    res.json({ importId, rowsImported, rowsParsed: rows.length });
  } catch (error) {
    next(error);
  }
});

app.delete("/api/data", (_req, res) => {
  clearAllData();
  res.json({ ok: true });
});

app.get("/api/dashboard", async (req, res, next) => {
  try {
    const transactions = getTransactions();
    const symbols = transactions
      .filter((txn) => txn.symbol && ["buy", "sell"].includes(txn.action))
      .map((txn) => txn.symbol);
    const includeQuotes = req.query.quotes !== "false";
    const includeHistory = req.query.history !== "false";
    const dates = transactions.map((txn) => normalizeDate(txn.tradeDate)).filter(Boolean).sort();
    const startDate = dates[0];
    const endDate = new Date().toISOString().slice(0, 10);
    const quotes = includeQuotes ? await getQuotes(symbols) : {};
    const historicalPrices =
      includeHistory && startDate ? await getHistoricalPriceMap(symbols, startDate, endDate) : {};
    res.json({
      imports: getImports(),
      transactions,
      analytics: computeAnalytics(transactions, quotes, historicalPrices)
    });
  } catch (error) {
    next(error);
  }
});

if (fs.existsSync(distIndex)) {
  app.use(express.static(dist));
  app.get(/.*/, (_req, res) => res.sendFile(distIndex));
}

app.use((error, _req, res, _next) => {
  console.error(error);
  res.status(500).json({ error: error.message || "Unexpected server error." });
});

export const server = app.listen(port, host, () => {
  console.log(`TradeViz API running on http://${host}:${port}`);
});
