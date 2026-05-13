import { parse } from "csv-parse/sync";

const ACTIONS = {
  BUY: "buy",
  SELL: "sell",
  DIVIDEND: "dividend",
  DEPOSIT: "deposit",
  INTEREST: "interest",
  SPLIT: "split",
  TRANSFER: "transfer",
  CANCEL: "cancel",
  OTHER: "other"
};

function clean(value) {
  return String(value ?? "").trim();
}

function number(value) {
  const normalized = clean(value)
    .replace(/\$/g, "")
    .replace(/,/g, "")
    .replace(/[()]/g, (match) => (match === "(" ? "-" : ""));
  const parsed = Number.parseFloat(normalized);
  return Number.isFinite(parsed) ? parsed : 0;
}

function nullableNumber(value) {
  const parsed = number(value);
  return clean(value) === "" ? null : parsed;
}

function symbol(value) {
  const out = clean(value).toUpperCase();
  return out || null;
}

function isoDate(value) {
  const text = clean(value);
  const parsed = new Date(text);
  if (Number.isNaN(parsed.getTime())) return text;
  return parsed.toISOString().slice(0, 10);
}

function parseCsv(buffer) {
  return parse(buffer, {
    columns: true,
    skip_empty_lines: true,
    trim: true,
    bom: true,
    relax_column_count_less: true,
    relax_column_count_more: true
  });
}

function hasAny(row, keys) {
  return keys.some((key) => clean(row[key]) !== "");
}

function isRobinhoodTransaction(row) {
  return hasAny(row, ["Activity Date", "Process Date", "Settle Date"]) && clean(row["Trans Code"]) !== "";
}

function isSchwabTransaction(row) {
  return clean(row.Date) !== "" && clean(row.Action) !== "";
}

function isFidelityTransaction(row) {
  return clean(row["Run Date"]) !== "" && clean(row.Action) !== "";
}

function normalizeRobinhoodAction(code) {
  const c = clean(code).toUpperCase();
  if (c === "BUY") return ACTIONS.BUY;
  if (c === "SELL") return ACTIONS.SELL;
  if (c === "ACH" || c === "REC") return ACTIONS.DEPOSIT;
  if (c === "SPR" || c === "SPL") return ACTIONS.SPLIT;
  return ACTIONS.OTHER;
}

function normalizeSchwabAction(action) {
  const a = clean(action).toLowerCase();
  if (a === "buy") return ACTIONS.BUY;
  if (a === "sell") return ACTIONS.SELL;
  if (a.includes("cancel")) return ACTIONS.CANCEL;
  if (a.includes("dividend") || a.includes("cap gain") || a.includes("qual div")) return ACTIONS.DIVIDEND;
  if (a.includes("reinvest")) return ACTIONS.BUY;
  if (a.includes("deposit") || a.includes("funds received") || a.includes("moneylink")) return ACTIONS.DEPOSIT;
  if (a.includes("interest")) return ACTIONS.INTEREST;
  if (a.includes("split")) return ACTIONS.SPLIT;
  if (a.includes("journal") || a.includes("transfer") || a.includes("withdrawal")) return ACTIONS.TRANSFER;
  return ACTIONS.OTHER;
}

function normalizeFidelityAction(action) {
  const a = clean(action).toLowerCase();
  if (a.includes("cancel")) return ACTIONS.CANCEL;
  if (a.includes("bought") || a === "buy") return ACTIONS.BUY;
  if (a.includes("sold") || a === "sell") return ACTIONS.SELL;
  if (a.includes("dividend") || a.includes("capital gain")) return ACTIONS.DIVIDEND;
  if (a.includes("reinvestment") || a.includes("reinvest")) return ACTIONS.BUY;
  if (a.includes("interest")) return ACTIONS.INTEREST;
  if (a.includes("deposit") || a.includes("contribution") || a.includes("funds received") || a.includes("electronic funds transfer received")) {
    return ACTIONS.DEPOSIT;
  }
  if (
    a.includes("transfer") ||
    a.includes("journal") ||
    a.includes("withdrawal") ||
    a.includes("delivered") ||
    a.includes("electronic funds transfer paid")
  ) {
    return ACTIONS.TRANSFER;
  }
  return ACTIONS.OTHER;
}

export function normalizeCsv({ broker, filename, buffer, importId }) {
  const rows = parseCsv(buffer);
  const normalizedBroker = clean(broker).toLowerCase();

  if (normalizedBroker === "robinhood") {
    return rows
      .filter(isRobinhoodTransaction)
      .map((row) => ({
        importId,
        broker: "Robinhood",
        tradeDate: isoDate(row["Activity Date"] || row["Process Date"] || row["Settle Date"]),
        symbol: symbol(row.Instrument),
        description: clean(row.Description),
        action: normalizeRobinhoodAction(row["Trans Code"]),
        quantity: Math.abs(number(row.Quantity)),
        price: nullableNumber(row.Price),
        fees: 0,
        amount: number(row.Amount),
        rawJson: JSON.stringify({ filename, ...row })
      }));
  }

  if (normalizedBroker === "schwab") {
    return rows
      .filter(isSchwabTransaction)
      .map((row) => ({
        importId,
        broker: "Charles Schwab",
        tradeDate: isoDate(row.Date),
        symbol: symbol(row.Symbol),
        description: clean(row.Description),
        action: normalizeSchwabAction(row.Action),
        quantity: Math.abs(number(row.Quantity)),
        price: nullableNumber(row.Price),
        fees: Math.abs(number(row["Fees & Comm"])),
        amount: number(row.Amount),
        rawJson: JSON.stringify({ filename, ...row })
      }));
  }

  if (normalizedBroker === "fidelity") {
    return rows
      .filter(isFidelityTransaction)
      .map((row) => ({
        importId,
        broker: "Fidelity",
        tradeDate: isoDate(row["Run Date"] || row["Settlement Date"]),
        symbol: symbol(row.Symbol),
        description: clean(row.Description || row.Type),
        action: normalizeFidelityAction(row.Action),
        quantity: Math.abs(number(row.Quantity)),
        price: nullableNumber(row["Price ($)"]),
        fees: Math.abs(number(row["Fees ($)"]) + number(row["Commission ($)"])),
        amount: number(row["Amount ($)"]),
        rawJson: JSON.stringify({ filename, ...row })
      }));
  }

  throw new Error(`Unsupported broker: ${broker}`);
}
