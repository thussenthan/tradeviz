import yahooFinance from "yahoo-finance2";
import { getHistoricalPrices, insertHistoricalPrices } from "./db.js";

const yahoo = new yahooFinance({
  suppressNotices: ["yahooSurvey", "ripHistorical"],
});

function isoDate(value) {
  const parsed = value instanceof Date ? value : new Date(value);
  return Number.isNaN(parsed.getTime())
    ? String(value).slice(0, 10)
    : parsed.toISOString().slice(0, 10);
}

function addDays(date, days) {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function toPriceMap(rows) {
  const map = {};
  for (const row of rows) {
    if (!map[row.symbol]) map[row.symbol] = {};
    map[row.symbol][row.date] = row.adjustedClose ?? row.close ?? null;
  }
  return map;
}

export async function getHistoricalPriceMap(symbols, startDate, endDate) {
  const unique = [...new Set(symbols.filter(Boolean))];
  if (!unique.length || !startDate || !endDate) return {};

  const cached = getHistoricalPrices(unique, startDate, endDate);
  const cachedKeys = new Set(cached.map((row) => `${row.symbol}:${row.date}`));
  const coverage = new Map();
  for (const row of cached) {
    const current = coverage.get(row.symbol) ?? {
      min: row.date,
      max: row.date,
    };
    if (row.date < current.min) current.min = row.date;
    if (row.date > current.max) current.max = row.date;
    coverage.set(row.symbol, current);
  }
  const missingSymbols = unique.filter((symbol) => {
    const range = coverage.get(symbol);
    return !range || range.min > startDate || range.max < endDate;
  });

  const fetchedRows = [];
  const responses = await Promise.allSettled(
    missingSymbols.map(async (symbol) => {
      const result = await yahoo.chart(symbol, {
        period1: startDate,
        period2: addDays(endDate, 1),
        interval: "1d",
        events: "history",
      });

      return (result.quotes ?? [])
        .map((row) => ({
          symbol,
          date: isoDate(row.date),
          close: Number.isFinite(row.close) ? row.close : null,
          adjustedClose: Number.isFinite(row.adjclose)
            ? row.adjclose
            : Number.isFinite(row.close)
              ? row.close
              : null,
        }))
        .filter(
          (row) =>
            row.date >= startDate &&
            row.date <= endDate &&
            row.adjustedClose != null,
        );
    }),
  );

  for (const response of responses) {
    if (response.status !== "fulfilled") continue;
    for (const row of response.value) {
      if (!cachedKeys.has(`${row.symbol}:${row.date}`)) fetchedRows.push(row);
    }
  }

  insertHistoricalPrices(fetchedRows);
  return toPriceMap([...cached, ...fetchedRows]);
}
