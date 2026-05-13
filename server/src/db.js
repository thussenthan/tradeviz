import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

const dataDir = path.resolve("data");
fs.mkdirSync(dataDir, { recursive: true });

export const db = new Database(path.join(dataDir, "tradeviz.sqlite"));
db.pragma("journal_mode = WAL");

db.exec(`
  create table if not exists imports (
    id integer primary key autoincrement,
    broker text not null,
    filename text not null,
    imported_at text not null default current_timestamp
  );

  create table if not exists transactions (
    id integer primary key autoincrement,
    import_id integer not null references imports(id) on delete cascade,
    broker text not null,
    trade_date text not null,
    symbol text,
    description text,
    action text not null,
    quantity real not null default 0,
    price real,
    fees real not null default 0,
    amount real not null default 0,
    raw_json text not null
  );

  create index if not exists idx_transactions_symbol on transactions(symbol);
  create index if not exists idx_transactions_date on transactions(trade_date);

  create table if not exists historical_prices (
    symbol text not null,
    price_date text not null,
    close real,
    adjusted_close real,
    fetched_at text not null default current_timestamp,
    primary key (symbol, price_date)
  );

  create index if not exists idx_historical_prices_date on historical_prices(price_date);
`);

export function createImport(broker, filename) {
  return db.prepare("insert into imports (broker, filename) values (?, ?)").run(broker, filename).lastInsertRowid;
}

export function insertTransactions(rows) {
  const exists = db.prepare(`
    select 1
    from transactions
    where broker = @broker
      and trade_date = @tradeDate
      and ifnull(symbol, '') = ifnull(@symbol, '')
      and ifnull(description, '') = ifnull(@description, '')
      and action = @action
      and quantity = @quantity
      and ifnull(price, -1) = ifnull(@price, -1)
      and fees = @fees
      and amount = @amount
    limit 1
  `);
  const stmt = db.prepare(`
    insert into transactions (
      import_id, broker, trade_date, symbol, description, action,
      quantity, price, fees, amount, raw_json
    ) values (
      @importId, @broker, @tradeDate, @symbol, @description, @action,
      @quantity, @price, @fees, @amount, @rawJson
    )
  `);

  const tx = db.transaction((records) => {
    let inserted = 0;
    for (const record of records) {
      if (exists.get(record)) continue;
      stmt.run(record);
      inserted += 1;
    }
    return inserted;
  });

  return tx(rows);
}

export function getTransactions() {
  return db.prepare(`
    select id, broker, trade_date as tradeDate, symbol, description, action,
           quantity, price, fees, amount
    from transactions
    order by trade_date asc, id asc
  `).all();
}

export function getImports() {
  return db.prepare(`
    select id, broker, filename, imported_at as importedAt
    from imports
    order by imported_at desc, id desc
  `).all();
}

export function getHistoricalPrices(symbols, startDate, endDate) {
  const unique = [...new Set(symbols.filter(Boolean))];
  if (!unique.length) return [];

  const placeholders = unique.map(() => "?").join(",");
  return db.prepare(`
    select symbol, price_date as date, close, adjusted_close as adjustedClose
    from historical_prices
    where symbol in (${placeholders})
      and price_date >= ?
      and price_date <= ?
    order by symbol asc, price_date asc
  `).all(...unique, startDate, endDate);
}

export function insertHistoricalPrices(rows) {
  if (!rows.length) return;

  const stmt = db.prepare(`
    insert into historical_prices (symbol, price_date, close, adjusted_close)
    values (@symbol, @date, @close, @adjustedClose)
    on conflict(symbol, price_date) do update set
      close = excluded.close,
      adjusted_close = excluded.adjusted_close,
      fetched_at = current_timestamp
  `);

  db.transaction((records) => {
    for (const record of records) stmt.run(record);
  })(rows);
}

export function clearAllData() {
  db.transaction(() => {
    db.prepare("delete from transactions").run();
    db.prepare("delete from imports").run();
    db.prepare("delete from historical_prices").run();
  })();
}
