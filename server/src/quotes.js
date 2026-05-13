import yahooFinance from "yahoo-finance2";

const yahoo = new yahooFinance({ suppressNotices: ["yahooSurvey"] });
const cache = new Map();
const TTL_MS = 5 * 60 * 1000;

export async function getQuotes(symbols) {
  const unique = [...new Set(symbols.filter(Boolean))];
  const now = Date.now();
  const result = {};
  const missing = [];

  for (const symbol of unique) {
    const cached = cache.get(symbol);
    if (cached && now - cached.time < TTL_MS) {
      result[symbol] = cached.value;
    } else {
      missing.push(symbol);
    }
  }

  if (missing.length) {
    const responses = await Promise.allSettled(
      missing.map(async (symbol) => {
        const quote = await yahoo.quote(symbol);
        const regularMarketPrice =
          quote?.regularMarketPrice ??
          quote?.postMarketPrice ??
          quote?.preMarketPrice ??
          quote?.regularMarketPreviousClose ??
          null;
        return {
          symbol,
          value: {
            regularMarketPrice,
            regularMarketChangePercent: quote?.regularMarketChangePercent ?? null,
            shortName: quote?.shortName ?? quote?.displayName ?? symbol
          }
        };
      })
    );

    for (const response of responses) {
      if (response.status === "fulfilled") {
        cache.set(response.value.symbol, { time: now, value: response.value.value });
        result[response.value.symbol] = response.value.value;
      }
    }
  }

  return result;
}
