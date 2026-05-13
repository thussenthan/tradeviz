# TradeViz

TradeViz is a full-stack local-first investing dashboard for importing broker CSV exports, normalizing them into a single transaction ledger, and visualizing portfolio history, holdings, deposits, dividends, and profit/loss over time.

## What It Does

- Imports CSV transaction history from:
  - Robinhood
  - Charles Schwab
  - Fidelity
- Normalizes broker-specific activity into one ledger
- Deduplicates overlapping imports
- Excludes matched account-to-account cash transfers from deposited totals
- Calculates:
  - realized profit/loss
  - dividends and interest
  - invested cost
  - current holdings and unrealized profit/loss
  - symbol-level realized winners and losers
  - historical portfolio value, market value, cash, and total P/L
- Fetches:
  - live Yahoo quotes for current holdings
  - historical Yahoo prices for timeline reconstruction

## Dashboard Views

- Summary cards for current value, total P/L, realized P/L, dividends + interest, deposited cash, invested cost, and historical peak/low total P/L
- Daily timeline chart with toggleable series
- Zoomable date-range selection on the main chart
- Current holdings table
- Realized profit/loss by symbol
- Biggest realized gain/loss days by dollar and percent

## Privacy and Data Storage

TradeViz is designed to run locally (for security purposes).

- Imported transactions are stored in a local SQLite database at `data/tradeviz.sqlite`
- Historical price cache is also stored locally in that database
- The `data/` directory is git-ignored and should not be committed
- The app does not require brokerage credentials

Note: live and historical pricing uses Yahoo Finance market data endpoints from your local machine, which means ticker symbols are sent to Yahoo when quotes or historical prices are fetched.

## Supported CSV Headers

### Robinhood

```txt
Activity Date, Process Date, Settle Date, Instrument, Description, Trans Code, Quantity, Price, Amount
```

### Charles Schwab

```txt
Date, Action, Symbol, Description, Quantity, Price, Fees & Comm, Amount
```

### Fidelity

```txt
Run Date, Action, Symbol, Description, Type, Price ($), Quantity, Commission ($), Fees ($), Accrued Interest ($), Amount ($), Cash Balance ($), Settlement Date
```

## Local Development

Install dependencies:

```bash
npm install
```

Run the app in development:

```bash
npm run dev
```

This starts:

- the API server
- the Vite client

Open the Vite URL shown in the terminal, usually `http://localhost:5173`.

## Production Build

Build the client:

```bash
npm run build
```

Run the local server against the built client:

```bash
npm start
```

Then open `http://127.0.0.1:4141/`.

## Project Structure

```txt
client/        React + Vite frontend
server/        Express API, importers, analytics, Yahoo pricing
data/          Local SQLite database (ignored by git)
```

## Notes and Limitations

- Realized profit/loss is calculated with FIFO matching
- Historical portfolio value depends on historical price availability from Yahoo
- Transfers and security movements are handled heuristically and may need refinement for edge cases
- Broker CSV formats can change over time

## Git Safety

Before publishing, verify that sensitive local files are not tracked:

```bash
git ls-files
```

You should not see:

- `data/tradeviz.sqlite`
- `data/tradeviz.sqlite-wal`
- `data/tradeviz.sqlite-shm`
- raw broker CSV exports
