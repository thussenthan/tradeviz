function money(value) {
  return Number.isFinite(value) ? value : 0;
}

function ensureSymbol(map, symbol) {
  if (!map.has(symbol)) {
    map.set(symbol, {
      symbol,
      buys: 0,
      sells: 0,
      dividends: 0,
      realizedPnl: 0,
      quantity: 0,
      costBasis: 0,
      openLots: []
    });
  }
  return map.get(symbol);
}

function cashOutflowForBuy(txn) {
  return Math.abs(txn.amount || txn.quantity * (txn.price || 0)) + Math.abs(txn.fees || 0);
}

function cashInflowForSell(txn) {
  return Math.abs(txn.amount || txn.quantity * (txn.price || 0)) - Math.abs(txn.fees || 0);
}

function dateValue(value) {
  const parsed = new Date(normalizeDate(value));
  return Number.isNaN(parsed.getTime()) ? 0 : parsed.getTime();
}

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

function addDays(date, days) {
  const parsed = new Date(`${date}T00:00:00.000Z`);
  parsed.setUTCDate(parsed.getUTCDate() + days);
  return parsed.toISOString().slice(0, 10);
}

function eachDate(startDate, endDate) {
  const dates = [];
  if (!startDate || !endDate) return dates;
  for (let date = startDate; date <= endDate; date = addDays(date, 1)) {
    dates.push(date);
  }
  return dates;
}

function nicePercentBase(row) {
  return Math.max(
    0,
    money(row?.portfolioValue),
    money(row?.marketValue),
    money(row?.cash) > 0 ? money(row?.cash) : 0,
    money(row?.cumulativeDeposits)
  );
}

function cents(value) {
  return Math.round(Math.abs(value || 0) * 100);
}

function findInternalDepositIds(transactions) {
  const transferOutflows = transactions
    .filter((txn) => ["transfer", "deposit"].includes(txn.action) && txn.amount < 0)
    .map((txn) => ({ ...txn, amountCents: cents(txn.amount), time: dateValue(txn.tradeDate) }))
    .sort((a, b) => a.time - b.time);
  const usedOutflows = new Set();
  const internalDeposits = new Set();
  const transferWindowMs = 14 * 24 * 60 * 60 * 1000;

  for (const deposit of transactions.filter((txn) => txn.action === "deposit" && txn.amount > 0)) {
    const depositCents = cents(deposit.amount);
    const depositTime = dateValue(deposit.tradeDate);
    const match = transferOutflows.find((outflow) => {
      if (usedOutflows.has(outflow.id)) return false;
      if (outflow.amountCents !== depositCents) return false;
      if (outflow.broker === deposit.broker) return false;
      return Math.abs(outflow.time - depositTime) <= transferWindowMs;
    });

    if (match) {
      usedOutflows.add(match.id);
      internalDeposits.add(deposit.id);
    }
  }

  return internalDeposits;
}

export function computeAnalytics(transactions, quotes = {}, historicalPrices = {}) {
  const symbols = new Map();
  const daily = new Map();
  const internalDepositIds = findInternalDepositIds(transactions);
  let deposits = 0;
  let internalTransfersExcluded = 0;
  let dividends = 0;
  let interest = 0;
  let realizedPnl = 0;
  let investedCash = 0;
  let realizedValue = 0;

  for (const txn of transactions) {
    const date = normalizeDate(txn.tradeDate);
    if (!daily.has(date)) {
      daily.set(date, { date, deposits: 0, dividends: 0, interest: 0, realizedPnl: 0, realizedValue: 0, netCash: 0 });
    }
    const bucket = daily.get(date);

    if (txn.action === "deposit") {
      const value = Math.max(0, txn.amount);
      if (internalDepositIds.has(txn.id)) {
        internalTransfersExcluded += value;
        continue;
      }
      deposits += value;
      bucket.deposits += value;
      bucket.netCash += value;
      continue;
    }

    if (txn.action === "dividend") {
      const value = Math.abs(txn.amount);
      dividends += value;
      bucket.dividends += value;
      if (txn.symbol) ensureSymbol(symbols, txn.symbol).dividends += value;
      continue;
    }

    if (txn.action === "interest") {
      const value = Math.abs(txn.amount);
      interest += value;
      bucket.interest += value;
      continue;
    }

    if (!txn.symbol) continue;
    const position = ensureSymbol(symbols, txn.symbol);

    if (txn.action === "buy") {
      const cost = cashOutflowForBuy(txn);
      const quantity = Math.abs(txn.quantity);
      if (quantity > 0 && cost > 0) {
        position.buys += cost;
        position.quantity += quantity;
        position.costBasis += cost;
        position.openLots.push({ quantity, remaining: quantity, unitCost: cost / quantity, date: txn.tradeDate });
        investedCash += cost;
        bucket.netCash -= cost;
      }
    }

    if (txn.action === "sell") {
      let remaining = Math.abs(txn.quantity);
      const proceeds = cashInflowForSell(txn);
      const unitProceeds = remaining > 0 ? proceeds / remaining : 0;
      let realized = 0;
      let releasedCost = 0;

      for (const lot of position.openLots) {
        if (remaining <= 0) break;
        const matched = Math.min(remaining, lot.remaining);
        realized += matched * (unitProceeds - lot.unitCost);
        releasedCost += matched * lot.unitCost;
        lot.remaining -= matched;
        remaining -= matched;
      }

      position.openLots = position.openLots.filter((lot) => lot.remaining > 0.0000001);
      position.quantity = Math.max(0, position.quantity - Math.abs(txn.quantity));
      position.costBasis = Math.max(0, position.costBasis - releasedCost);
      position.sells += proceeds;
      position.realizedPnl += realized;
      realizedPnl += realized;
      realizedValue += proceeds;
      bucket.realizedPnl += realized;
      bucket.realizedValue += proceeds;
      bucket.netCash += proceeds;
    }
  }

  const symbolRows = [...symbols.values()].map((row) => {
    const quote = quotes[row.symbol];
    const price = quote?.regularMarketPrice ?? null;
    const marketValue = price == null ? null : row.quantity * price;
    const unrealizedPnl = marketValue == null ? null : marketValue - row.costBasis;
    return {
      symbol: row.symbol,
      quantity: row.quantity,
      costBasis: row.costBasis,
      marketPrice: price,
      marketValue,
      realizedPnl: row.realizedPnl,
      unrealizedPnl,
      unrealizedPnlPercent: row.costBasis > 0 && unrealizedPnl != null ? unrealizedPnl / row.costBasis : null,
      dividends: row.dividends,
      totalPnl: row.realizedPnl + row.dividends + money(unrealizedPnl),
      buys: row.buys,
      sells: row.sells
    };
  }).sort((a, b) => b.totalPnl - a.totalPnl);

  const firstTransactionDate = transactions.length ? normalizeDate(transactions[0].tradeDate) : null;
  const lastTransactionDate = transactions.length ? normalizeDate(transactions.at(-1).tradeDate) : null;
  const historicalDates = Object.values(historicalPrices).flatMap((prices) => Object.keys(prices));
  const startDate = [firstTransactionDate, ...historicalDates].filter(Boolean).sort()[0] ?? null;
  const endDate = [lastTransactionDate, ...historicalDates].filter(Boolean).sort().at(-1) ?? null;
  const dailyTransactions = new Map();

  for (const txn of transactions) {
    const date = normalizeDate(txn.tradeDate);
    if (!dailyTransactions.has(date)) dailyTransactions.set(date, []);
    dailyTransactions.get(date).push(txn);
  }

  const replayQuantities = new Map();
  const lastPrices = new Map();
  let cashBalance = 0;

  const timeline = eachDate(startDate, endDate).reduce((rows, date) => {
      const row = daily.get(date) ?? { date, deposits: 0, dividends: 0, interest: 0, realizedPnl: 0, realizedValue: 0, netCash: 0 };
      for (const txn of dailyTransactions.get(date) ?? []) {
        if (txn.action === "deposit") {
          if (!internalDepositIds.has(txn.id)) cashBalance += txn.amount;
          continue;
        }

        if (txn.action === "dividend" || txn.action === "interest") {
          cashBalance += Math.abs(txn.amount);
          continue;
        }

        if (!txn.symbol) continue;

        if (txn.action === "buy") {
          cashBalance -= cashOutflowForBuy(txn);
          replayQuantities.set(txn.symbol, money(replayQuantities.get(txn.symbol)) + Math.abs(txn.quantity));
          continue;
        }

        if (txn.action === "sell") {
          cashBalance += cashInflowForSell(txn);
          replayQuantities.set(txn.symbol, Math.max(0, money(replayQuantities.get(txn.symbol)) - Math.abs(txn.quantity)));
        }
      }

      for (const [symbol, prices] of Object.entries(historicalPrices)) {
        if (prices[date] != null) lastPrices.set(symbol, prices[date]);
      }

      let pricedMarketValue = 0;
      let pricedOpenSymbols = 0;
      let openSymbolsForDate = 0;
      for (const [symbol, quantity] of replayQuantities) {
        if (quantity <= 0.0000001) continue;
        openSymbolsForDate += 1;
        const price = lastPrices.get(symbol);
        if (price == null) continue;
        pricedOpenSymbols += 1;
        pricedMarketValue += quantity * price;
      }

      const marketValue = pricedOpenSymbols > 0 ? pricedMarketValue : null;
      const portfolioValue = marketValue == null ? null : cashBalance + marketValue;
      const prev = rows.at(-1) ?? {
        cumulativeDeposits: 0,
        cumulativeDividends: 0,
        cumulativeInterest: 0,
        cumulativeRealizedPnl: 0,
        cumulativeRealizedValue: 0,
        cumulativeTotalPnl: 0,
        portfolioValue: null
      };
      const cumulativeDividends = prev.cumulativeDividends + row.dividends;
      const cumulativeInterest = prev.cumulativeInterest + row.interest;
      const cumulativeRealizedPnl = prev.cumulativeRealizedPnl + row.realizedPnl;
      const cumulativeRealizedValue = prev.cumulativeRealizedValue + money(row.realizedValue);
      const cumulativeDeposits = prev.cumulativeDeposits + row.deposits;
      const realizedTotalPnl = cumulativeRealizedPnl + cumulativeDividends + cumulativeInterest;
      const cumulativeTotalPnl = portfolioValue == null ? realizedTotalPnl : portfolioValue - cumulativeDeposits;
      const dailyReturn =
        portfolioValue != null && prev.portfolioValue != null
          ? portfolioValue - prev.portfolioValue - row.deposits
          : row.realizedPnl + row.dividends + row.interest;
      const dailyReturnBase = nicePercentBase(prev);
      rows.push({
        ...row,
        dailyReturn,
        dailyReturnPercent: dailyReturnBase > 0 ? dailyReturn / dailyReturnBase : null,
        cash: cashBalance,
        marketValue,
        portfolioValue,
        pricedOpenSymbols,
        openSymbols: openSymbolsForDate,
        cumulativeDeposits,
        cumulativeDividends,
        cumulativeInterest,
        cumulativeRealizedPnl,
        cumulativeRealizedValue,
        cumulativeTotalPnl
      });
      return rows;
    }, []);

  const openSymbols = symbolRows.filter((row) => row.quantity > 0);
  const quotedOpenSymbols = openSymbols.filter((row) => row.marketValue != null);
  const currentValue = quotedOpenSymbols.length
    ? quotedOpenSymbols.reduce((sum, row) => sum + money(row.marketValue), 0)
    : null;
  const unrealizedPnl = quotedOpenSymbols.length
    ? quotedOpenSymbols.reduce((sum, row) => sum + money(row.unrealizedPnl), 0)
    : null;
  const dollarDays = timeline.filter((row) => row.dailyReturn !== 0);
  const percentDays = timeline.filter((row) => Number.isFinite(row.dailyReturnPercent) && row.dailyReturnPercent !== 0);
  const peakTotalPnlDay = timeline.length
    ? [...timeline].sort((a, b) => money(b.cumulativeTotalPnl) - money(a.cumulativeTotalPnl))[0]
    : null;
  const troughTotalPnlDay = timeline.length
    ? [...timeline].sort((a, b) => money(a.cumulativeTotalPnl) - money(b.cumulativeTotalPnl))[0]
    : null;
  const dayStats = {
    dollarGain: dollarDays.length ? [...dollarDays].sort((a, b) => b.dailyReturn - a.dailyReturn)[0] : null,
    dollarLoss: dollarDays.length ? [...dollarDays].sort((a, b) => a.dailyReturn - b.dailyReturn)[0] : null,
    percentGain: percentDays.length ? [...percentDays].sort((a, b) => b.dailyReturnPercent - a.dailyReturnPercent)[0] : null,
    percentLoss: percentDays.length ? [...percentDays].sort((a, b) => a.dailyReturnPercent - b.dailyReturnPercent)[0] : null
  };

  return {
    summary: {
      deposits,
      internalTransfersExcluded,
      dividends,
      interest,
      investedCash,
      realizedValue,
      realizedPnl,
      unrealizedPnl,
      currentValue,
      totalPnl: realizedPnl + dividends + interest + money(unrealizedPnl),
      maxTotalPnl: peakTotalPnlDay?.cumulativeTotalPnl ?? null,
      maxTotalPnlDate: peakTotalPnlDay?.date ?? null,
      minTotalPnl: troughTotalPnlDay?.cumulativeTotalPnl ?? null,
      minTotalPnlDate: troughTotalPnlDay?.date ?? null,
      quotedOpenSymbols: quotedOpenSymbols.length,
      openSymbols: openSymbols.length
    },
    timeline,
    dayStats,
    symbols: symbolRows,
    winners: symbolRows.filter((row) => row.realizedPnl > 0).sort((a, b) => b.realizedPnl - a.realizedPnl),
    losers: symbolRows.filter((row) => row.realizedPnl < 0).sort((a, b) => a.realizedPnl - b.realizedPnl)
  };
}
