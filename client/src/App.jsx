import { useEffect, useMemo, useState } from "react";
import {
  Bar,
  BarChart,
  CartesianGrid,
  Line,
  LineChart,
  ReferenceArea,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis
} from "recharts";
import { Activity, ArrowDownToLine, CircleHelp, Database, RefreshCw, Trash2, Upload } from "lucide-react";

const currency = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const number = new Intl.NumberFormat("en-US", { maximumFractionDigits: 4 });
const percent = new Intl.NumberFormat("en-US", { style: "percent", minimumFractionDigits: 2, maximumFractionDigits: 2 });
const compactNumber = new Intl.NumberFormat("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function money(value) {
  if (value == null || Number.isNaN(value)) return "-";
  return currency.format(value);
}

function signedMoney(value) {
  if (value == null || Number.isNaN(value)) return "-";
  return `${value >= 0 ? "+" : ""}${currency.format(value)}`;
}

function zeroAsDash(value) {
  return !value ? "-" : money(value);
}

function signedPercent(value) {
  if (value == null || Number.isNaN(value)) return "-";
  return `${value >= 0 ? "+" : ""}${percent.format(value)}`;
}

function percentOf(value, base) {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base === 0) return null;
  return value / base;
}

function multipleOf(value, base) {
  if (!Number.isFinite(value) || !Number.isFinite(base) || base === 0) return null;
  return `${compactNumber.format(value / base)}x deposited`;
}

function shortDate(value) {
  if (!value) return "";
  const [, month, day] = String(value).split("-");
  return `${month}/${day}`;
}

function formatDate(value) {
  if (!value) return "-";
  return new Date(`${value}T00:00:00`).toLocaleDateString("en-US", {
    year: "numeric",
    month: "short",
    day: "numeric"
  });
}

function MetricCard({ label, value, tone, meta, info }) {
  return (
    <section className="metric-card">
      <div className="metric-label">
        <span>{label}</span>
        {info && (
          <span className="info-badge" title={info}>
            <CircleHelp size={14} />
          </span>
        )}
      </div>
      <div className={`metric-value ${tone || ""}`}>{value}</div>
      {meta && <div className="metric-meta">{meta}</div>}
    </section>
  );
}

function DayStatCard({ label, day, mode }) {
  const tone = day?.dailyReturn >= 0 ? "positive" : "negative";
  const primary = mode === "percent" ? signedPercent(day?.dailyReturnPercent) : signedMoney(day?.dailyReturn);
  const secondary = mode === "percent" ? signedMoney(day?.dailyReturn) : signedPercent(day?.dailyReturnPercent);

  return (
    <section className="day-card">
      <div className="metric-label">{label}</div>
      <div className={`day-value ${tone}`}>{primary}</div>
      <div className="day-meta">
        <span>{formatDate(day?.date)}</span>
        <span>{secondary}</span>
      </div>
    </section>
  );
}

function EmptyState() {
  return (
    <section className="empty-state">
      <Database size={34} />
      <h2>Import broker CSVs to build your all-time view.</h2>
      <p>
        TradeViz stores your Robinhood and Schwab activity locally, calculates FIFO realized
        profit/loss, and overlays live prices for current holdings.
      </p>
    </section>
  );
}

function UploadPanel({ onImported }) {
  const [broker, setBroker] = useState("robinhood");
  const [file, setFile] = useState(null);
  const [status, setStatus] = useState("");
  const [busy, setBusy] = useState(false);

  async function submit(event) {
    event.preventDefault();
    const formElement = event.currentTarget;
    if (!file) return;

    const form = new FormData();
    form.append("broker", broker);
    form.append("file", file);
    setBusy(true);
    setStatus("Importing...");

    try {
      const response = await fetch("/api/import", { method: "POST", body: form });
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Import failed.");
      setStatus(`Imported ${payload.rowsImported} new rows from ${payload.rowsParsed} parsed.`);
      setFile(null);
      formElement.reset();
      await onImported();
    } catch (error) {
      setStatus(error.message);
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="upload-panel" onSubmit={submit}>
      <label>
        Broker
        <select value={broker} onChange={(event) => setBroker(event.target.value)}>
          <option value="robinhood">Robinhood</option>
          <option value="schwab">Charles Schwab</option>
          <option value="fidelity">Fidelity</option>
        </select>
      </label>
      <label className="file-input">
        CSV file
        <input type="file" accept=".csv,text/csv" onChange={(event) => setFile(event.target.files?.[0] || null)} />
      </label>
      <button type="submit" disabled={!file || busy}>
        <Upload size={18} />
        Import CSV
      </button>
      {status && <span className="status">{status}</span>}
    </form>
  );
}

function Dashboard({ data }) {
  const { summary, timeline, symbols, winners, losers, dayStats } = data.analytics;
  const seriesGroups = [
    {
      title: "Returns",
      items: [
        ["cumulativeDividends", "Dividends", "#d97706"],
        ["cumulativeRealizedPnl", "Realized P/L", "#059669"],
        ["cumulativeTotalPnl", "Total P/L", "#7c3aed"]
      ]
    },
    {
      title: "Value",
      items: [
        ["cumulativeDeposits", "Deposited", "#2563eb"],
        ["portfolioValue", "Portfolio Value", "#111827"],
        ["marketValue", "Market Value", "#0891b2"],
        ["cash", "Cash", "#64748b"]
      ]
    }
  ];
  const [visibleSeries, setVisibleSeries] = useState({
    cumulativeDeposits: true,
    cumulativeDividends: true,
    cumulativeRealizedPnl: true,
    cumulativeTotalPnl: true,
    portfolioValue: true,
    marketValue: false,
    cash: true
  });
  const [zoomDraft, setZoomDraft] = useState(null);
  const [zoomRange, setZoomRange] = useState(null);
  const topPositions = useMemo(
    () => symbols.filter((row) => row.quantity > 0).sort((a, b) => (b.marketValue || 0) - (a.marketValue || 0)).slice(0, 12),
    [symbols]
  );
  const pnlMax = useMemo(() => {
    const values = [...winners, ...losers].map((row) => row.realizedPnl).filter(Number.isFinite);
    return Math.max(1, ...values.map((value) => Math.abs(value)));
  }, [winners, losers]);
  const profitChartData = useMemo(
    () => winners.map((row) => ({ ...row, chartValue: -Math.abs(row.realizedPnl) })),
    [winners]
  );
  const lossChartData = useMemo(
    () => losers.map((row) => ({ ...row, chartValue: Math.abs(row.realizedPnl) })),
    [losers]
  );
  const profitTicks = useMemo(() => [-pnlMax, -pnlMax / 2, 0], [pnlMax]);
  const lossTicks = useMemo(() => [0, pnlMax / 2, pnlMax], [pnlMax]);
  const displayedTimeline = useMemo(() => {
    if (!zoomRange) return timeline;
    return timeline.filter((row) => row.date >= zoomRange.start && row.date <= zoomRange.end);
  }, [timeline, zoomRange]);
  const profitChartHeight = Math.max(260, winners.length * 34 + 70);
  const lossChartHeight = Math.max(260, losers.length * 34 + 70);
  const quoteInfo =
    summary.openSymbols > 0
      ? `Live Yahoo quotes when available; ${summary.quotedOpenSymbols}/${summary.openSymbols} open symbols priced`
      : "No open holdings";
  const depositInfo =
    summary.internalTransfersExcluded > 0
      ? `${money(summary.internalTransfersExcluded)} matched internal transfers excluded`
      : "Matched account-to-account transfers excluded";
  const currentValuePercent = signedPercent(percentOf(summary.currentValue, summary.deposits));
  const totalPnlPercent = signedPercent(percentOf(summary.totalPnl, summary.deposits));
  const realizedPnlPercent = signedPercent(percentOf(summary.realizedPnl, summary.deposits));
  const incomePercent = signedPercent(percentOf(summary.dividends + summary.interest, summary.deposits));
  const investedCostMultiple = multipleOf(summary.investedCash, summary.deposits);

  function toggleSeries(key) {
    setVisibleSeries((current) => ({ ...current, [key]: !current[key] }));
  }

  function handleZoomStart(event) {
    if (!event?.activeLabel) return;
    setZoomDraft({ start: event.activeLabel, end: event.activeLabel });
  }

  function handleZoomMove(event) {
    if (!zoomDraft || !event?.activeLabel) return;
    setZoomDraft((current) => (current ? { ...current, end: event.activeLabel } : current));
  }

  function handleZoomEnd() {
    if (!zoomDraft?.start || !zoomDraft?.end) {
      setZoomDraft(null);
      return;
    }

    const start = zoomDraft.start <= zoomDraft.end ? zoomDraft.start : zoomDraft.end;
    const end = zoomDraft.start <= zoomDraft.end ? zoomDraft.end : zoomDraft.start;

    if (start !== end) setZoomRange({ start, end });
    setZoomDraft(null);
  }

  return (
    <>
      <div className="metric-grid">
        <MetricCard label="Current Value" value={money(summary.currentValue)} info={quoteInfo} />
        <MetricCard label="Total P/L" value={signedMoney(summary.totalPnl)} meta={totalPnlPercent} tone={summary.totalPnl >= 0 ? "positive" : "negative"} />
        <MetricCard label="Realized P/L" value={signedMoney(summary.realizedPnl)} meta={realizedPnlPercent} tone={summary.realizedPnl >= 0 ? "positive" : "negative"} />
        <MetricCard label="Dividends + Interest" value={money(summary.dividends + summary.interest)} meta={incomePercent} />
        <MetricCard label="Deposited" value={money(summary.deposits)} info={depositInfo} />
        <MetricCard label="Invested Cost" value={money(summary.investedCash)} meta={investedCostMultiple} />
        <MetricCard
          label="Peak Total P/L"
          value={signedMoney(summary.maxTotalPnl)}
          meta={formatDate(summary.maxTotalPnlDate)}
          tone={summary.maxTotalPnl >= 0 ? "positive" : "negative"}
        />
        <MetricCard
          label="Lowest Total P/L"
          value={signedMoney(summary.minTotalPnl)}
          meta={formatDate(summary.minTotalPnlDate)}
          tone={summary.minTotalPnl >= 0 ? "positive" : "negative"}
        />
      </div>

      <section className="chart-panel wide">
        <div className="panel-heading">
          <div>
            <h2>Portfolio Value and Returns Over Time</h2>
          </div>
          <div className="series-toggles">
            {seriesGroups.map((group) => (
              <div className="series-group" key={group.title}>
                <div className="series-group-title">{group.title}</div>
                <div className="series-group-options">
                  {group.items.map(([key, label, color]) => (
                    <label
                      className="series-toggle"
                      key={key}
                      title={key === "marketValue" ? "Holdings only, marked to historical prices." : key === "portfolioValue" ? "Market value plus cash." : undefined}
                    >
                      <input type="checkbox" checked={visibleSeries[key]} onChange={() => toggleSeries(key)} />
                      <span className="series-swatch" style={{ background: color }} />
                      {label}
                    </label>
                  ))}
                </div>
              </div>
            ))}
            {zoomRange && (
              <button className="secondary zoom-reset" onClick={() => setZoomRange(null)} type="button">
                Reset Zoom
              </button>
            )}
          </div>
        </div>
        <ResponsiveContainer width="100%" height={340}>
          <LineChart
            data={displayedTimeline}
            onMouseDown={handleZoomStart}
            onMouseMove={handleZoomMove}
            onMouseUp={handleZoomEnd}
          >
            <CartesianGrid strokeDasharray="3 3" stroke="#d6dde8" />
            <XAxis dataKey="date" tickFormatter={shortDate} tickMargin={10} minTickGap={24} />
            <YAxis tickFormatter={(value) => `$${Math.round(value / 1000)}k`} />
            <Tooltip formatter={(value) => money(value)} />
            {visibleSeries.portfolioValue && (
              <Line type="monotone" dataKey="portfolioValue" name="Portfolio Value" stroke="#111827" strokeWidth={2.5} dot={false} connectNulls />
            )}
            {visibleSeries.marketValue && (
              <Line type="monotone" dataKey="marketValue" name="Market Value" stroke="#0891b2" strokeWidth={2.5} dot={false} connectNulls />
            )}
            {visibleSeries.cash && (
              <Line type="monotone" dataKey="cash" name="Cash" stroke="#64748b" strokeWidth={2.5} dot={false} />
            )}
            {visibleSeries.cumulativeDeposits && (
              <Line type="monotone" dataKey="cumulativeDeposits" name="Deposited" stroke="#2563eb" strokeWidth={2.5} dot={false} />
            )}
            {visibleSeries.cumulativeDividends && (
              <Line type="monotone" dataKey="cumulativeDividends" name="Dividends" stroke="#d97706" strokeWidth={2.5} dot={false} />
            )}
            {visibleSeries.cumulativeRealizedPnl && (
              <Line type="monotone" dataKey="cumulativeRealizedPnl" name="Realized P/L" stroke="#059669" strokeWidth={2.5} dot={false} />
            )}
            {visibleSeries.cumulativeTotalPnl && (
              <Line type="monotone" dataKey="cumulativeTotalPnl" name="Total P/L" stroke="#7c3aed" strokeWidth={2.5} dot={false} />
            )}
            {zoomDraft?.start && zoomDraft?.end && (
              <ReferenceArea x1={zoomDraft.start} x2={zoomDraft.end} strokeOpacity={0.2} fill="#94a3b8" fillOpacity={0.14} />
            )}
          </LineChart>
        </ResponsiveContainer>
      </section>

      <section className="table-panel">
        <div className="panel-heading">
          <h2>Holdings</h2>
        </div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Symbol</th>
                <th>Qty</th>
                <th>Cost Basis</th>
                <th>Price</th>
                <th>Market Value</th>
                <th>Unrealized</th>
                <th>Unrealized %</th>
              </tr>
            </thead>
            <tbody>
              {topPositions.map((row) => (
                <tr key={row.symbol}>
                  <td className="symbol">{row.symbol}</td>
                  <td>{number.format(row.quantity)}</td>
                  <td>{money(row.costBasis)}</td>
                  <td>{money(row.marketPrice)}</td>
                  <td>{money(row.marketValue)}</td>
                  <td className={row.unrealizedPnl >= 0 ? "positive" : "negative"}>{signedMoney(row.unrealizedPnl)}</td>
                  <td className={row.unrealizedPnlPercent >= 0 ? "positive" : "negative"}>{signedPercent(row.unrealizedPnlPercent)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>

      <div className="split-grid">
        <section className="chart-panel">
          <div className="panel-heading align-right">
            <h2>Profit Symbols</h2>
          </div>
          <ResponsiveContainer width="100%" height={profitChartHeight}>
            <BarChart data={profitChartData} layout="vertical" margin={{ left: 24 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d6dde8" />
              <XAxis type="number" domain={[-pnlMax, 0]} ticks={profitTicks} tickFormatter={(value) => `$${Math.round(value)}`} />
              <YAxis type="category" dataKey="symbol" width={58} />
              <Tooltip formatter={(_value, _name, item) => money(item?.payload?.realizedPnl)} />
              <Bar dataKey="chartValue" name="Realized P/L" fill="#0f766e" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </section>
        <section className="chart-panel">
          <div className="panel-heading">
            <h2>Loss Symbols</h2>
          </div>
          <ResponsiveContainer width="100%" height={lossChartHeight}>
            <BarChart data={lossChartData} layout="vertical" margin={{ left: 24 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#d6dde8" />
              <XAxis type="number" domain={[0, pnlMax]} ticks={lossTicks} tickFormatter={(value) => `$${Math.round(value)}`} />
              <YAxis type="category" dataKey="symbol" width={58} orientation="right" />
              <Tooltip formatter={(_value, _name, item) => money(item?.payload?.realizedPnl)} />
              <Bar dataKey="chartValue" name="Realized P/L" fill="#dc2626" radius={[0, 4, 4, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </section>
      </div>

      <section className="day-panel">
        <div className="panel-heading">
          <h2>Biggest Realized Days</h2>
        </div>
        <div className="day-grid">
          <DayStatCard label="Largest $ Gain" day={dayStats?.dollarGain} mode="dollar" />
          <DayStatCard label="Largest $ Loss" day={dayStats?.dollarLoss} mode="dollar" />
          <DayStatCard label="Largest % Gain" day={dayStats?.percentGain} mode="percent" />
          <DayStatCard label="Largest % Loss" day={dayStats?.percentLoss} mode="percent" />
        </div>
      </section>
    </>
  );
}

export default function App() {
  const [data, setData] = useState(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  async function load() {
    setLoading(true);
    setError("");
    try {
      const response = await fetch("/api/dashboard");
      const payload = await response.json();
      if (!response.ok) throw new Error(payload.error || "Dashboard failed to load.");
      setData(payload);
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  async function clearData() {
    if (!window.confirm("Clear all imported TradeViz data?")) return;
    await fetch("/api/data", { method: "DELETE" });
    await load();
  }

  useEffect(() => {
    load();
  }, []);

  const transactionCount = data?.transactions?.length || 0;

  return (
    <main>
      <header className="app-header">
        <div>
          <div className="eyebrow"><Activity size={16} /> Local portfolio analytics</div>
          <h1>TradeViz</h1>
          <p>All-time broker activity, cash flows, FIFO profit/loss, and live holdings in one dashboard.</p>
        </div>
        <div className="header-actions">
          <button className="secondary" onClick={load} disabled={loading}>
            <RefreshCw size={18} />
            Refresh
          </button>
          <button className="danger" onClick={clearData} disabled={!transactionCount}>
            <Trash2 size={18} />
            Clear
          </button>
        </div>
      </header>

      <UploadPanel onImported={load} />

      {error && <div className="error">{error}</div>}
      {loading && <div className="loading">Loading dashboard...</div>}
      {!loading && !transactionCount && <EmptyState />}
      {!loading && transactionCount > 0 && data && <Dashboard data={data} />}

      {data?.imports?.length > 0 && (
        <section className="imports">
          <h2><ArrowDownToLine size={18} /> Imports</h2>
          <div className="import-list">
            {data.imports.map((item) => (
              <span key={item.id}>{item.broker} · {item.filename}</span>
            ))}
          </div>
        </section>
      )}
    </main>
  );
}
