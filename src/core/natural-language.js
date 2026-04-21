/**
 * Wildcard #1: Natural Language Chart Commands — parses plain English instructions
 * into sequences of chart API calls. No LLM needed; uses pattern matching.
 */
import * as chart from './chart.js';
import * as data from './data.js';
import * as replay from './replay.js';
import { captureScreenshot } from './capture.js';

const TIMEFRAME_ALIASES = {
  '1m': '1', '1min': '1', '1 min': '1', '1 minute': '1',
  '3m': '3', '3min': '3', '5m': '5', '5min': '5', '5 min': '5',
  '15m': '15', '15min': '15', '15 min': '15',
  '30m': '30', '30min': '30',
  '1h': '60', '1hr': '60', '1 hour': '60', 'hourly': '60',
  '4h': '240', '4hr': '240', '4 hour': '240',
  'daily': 'D', 'day': 'D', '1d': 'D',
  'weekly': 'W', 'week': 'W', '1w': 'W',
  'monthly': 'M', 'month': 'M', '1M': 'M',
};

const CHART_TYPE_ALIASES = {
  'candles': 'Candles', 'candlestick': 'Candles', 'candlesticks': 'Candles',
  'line': 'Line', 'area': 'Area',
  'heikin': 'HeikinAshi', 'heikinashi': 'HeikinAshi', 'heikin ashi': 'HeikinAshi', 'ha': 'HeikinAshi',
  'renko': 'Renko', 'hollow': 'HollowCandles', 'hollow candles': 'HollowCandles',
  'bars': 'Bars',
};

const INDICATOR_ALIASES = {
  'rsi': 'Relative Strength Index',
  'macd': 'MACD',
  'bb': 'Bollinger Bands', 'bollinger': 'Bollinger Bands', 'bollinger bands': 'Bollinger Bands',
  'ema': 'Moving Average Exponential', 'exponential ma': 'Moving Average Exponential',
  'sma': 'Moving Average', 'simple ma': 'Moving Average', 'ma': 'Moving Average',
  'vwap': 'VWAP', 'volume weighted': 'VWAP',
  'atr': 'Average True Range',
  'stoch': 'Stochastic', 'stochastic': 'Stochastic',
  'adx': 'Average Directional Index',
  'ichimoku': 'Ichimoku Cloud',
  'volume': 'Volume',
  'obv': 'On Balance Volume',
  'cci': 'Commodity Channel Index',
  'williams': 'Williams %R', 'williams r': 'Williams %R',
  'pivot': 'Pivot Points Standard', 'pivots': 'Pivot Points Standard',
};

function findMatch(text, aliases) {
  const lower = text.toLowerCase();
  for (const [alias, value] of Object.entries(aliases)) {
    if (lower.includes(alias)) return value;
  }
  return null;
}

function extractSymbol(text) {
  // Match common ticker patterns: ES1!, NQ1!, AAPL, NYMEX:CL1!, BTC/USD
  const match = text.match(/\b([A-Z]{1,5}(?::[A-Z0-9!.]+)?(?:1!)?)\b/i);
  if (match) {
    const candidate = match[1].toUpperCase();
    // Filter out common English words
    if (['THE', 'AND', 'FOR', 'ADD', 'RSI', 'WITH', 'SHOW', 'ZOOM', 'LAST', 'WEEK', 'GIVE'].includes(candidate)) return null;
    return candidate;
  }
  return null;
}

export async function execute({ command }) {
  const lower = command.toLowerCase().trim();
  const actions = [];
  const results = [];

  // Symbol change: "switch to ES1!", "show me AAPL", "change to NQ1!"
  const symbolPatterns = [
    /(?:switch|change|go|set|show)\s+(?:to|me)?\s*([A-Z]{1,10}(?::[A-Z0-9!.]+)?(?:1!)?)/i,
    /^([A-Z]{2,10}(?:1!)?)\s*$/i,
  ];
  for (const pat of symbolPatterns) {
    const m = command.match(pat);
    if (m) {
      const sym = m[1].toUpperCase();
      if (!['THE', 'ADD', 'RSI', 'SHOW', 'ZOOM'].includes(sym)) {
        actions.push(`set_symbol: ${sym}`);
        results.push(await chart.setSymbol({ symbol: sym }));
        break;
      }
    }
  }

  // Timeframe change: "switch to 5 minute", "go to daily", "15m chart"
  const tf = findMatch(lower, TIMEFRAME_ALIASES);
  if (tf && /(?:switch|change|go|set|minute|min|hour|daily|weekly|monthly|\dm|\dh)/i.test(lower)) {
    actions.push(`set_timeframe: ${tf}`);
    results.push(await chart.setTimeframe({ timeframe: tf }));
  }

  // Chart type: "heikin ashi", "switch to line chart", "candles"
  const ct = findMatch(lower, CHART_TYPE_ALIASES);
  if (ct && /(?:chart|switch|change|show|use|candle|line|area|renko|heikin|hollow|bars)/i.test(lower)) {
    actions.push(`set_type: ${ct}`);
    results.push(await chart.setType({ chart_type: ct }));
  }

  // Add indicators: "add RSI", "add RSI and MACD", "put on bollinger bands"
  if (/(?:add|put|show|overlay|apply)\b/i.test(lower)) {
    for (const [alias, fullName] of Object.entries(INDICATOR_ALIASES)) {
      if (lower.includes(alias)) {
        actions.push(`add_indicator: ${fullName}`);
        results.push(await chart.manageIndicator({ action: 'add', indicator: fullName }));
      }
    }
  }

  // Remove indicators: "remove RSI", "take off MACD", "clear indicators"
  if (/(?:remove|delete|take off|clear)\b/i.test(lower)) {
    if (/all indicators|clear indicators/i.test(lower)) {
      const state = await chart.getState();
      for (const study of (state.studies || [])) {
        actions.push(`remove_indicator: ${study.name}`);
        results.push(await chart.manageIndicator({ action: 'remove', entity_id: study.id }));
      }
    }
  }

  // Zoom/scroll: "zoom into last week", "go to January 15", "scroll to 2024-03-01"
  const dateMatch = lower.match(/(?:zoom|scroll|go|jump|navigate)\s+(?:to|into)\s+(.+)/i);
  if (dateMatch) {
    const dateStr = dateMatch[1].trim();
    const isoMatch = dateStr.match(/(\d{4}-\d{2}-\d{2})/);
    if (isoMatch) {
      actions.push(`scroll_to_date: ${isoMatch[1]}`);
      results.push(await chart.scrollToDate({ date: isoMatch[1] }));
    } else if (/last week/i.test(dateStr)) {
      const d = new Date(); d.setDate(d.getDate() - 7);
      const iso = d.toISOString().split('T')[0];
      actions.push(`scroll_to_date: ${iso}`);
      results.push(await chart.scrollToDate({ date: iso }));
    } else if (/yesterday/i.test(dateStr)) {
      const d = new Date(); d.setDate(d.getDate() - 1);
      const iso = d.toISOString().split('T')[0];
      actions.push(`scroll_to_date: ${iso}`);
      results.push(await chart.scrollToDate({ date: iso }));
    }
  }

  // Screenshot: "take a screenshot", "capture the chart", "screenshot"
  if (/screenshot|capture|snap|picture/i.test(lower)) {
    actions.push('capture_screenshot');
    results.push(await captureScreenshot({ region: 'chart' }));
  }

  // Price/quote: "what's the price", "current price", "quote"
  if (/(?:what'?s?\s+the\s+)?price|quote|how much/i.test(lower) && actions.length === 0) {
    actions.push('get_quote');
    results.push(await data.getQuote());
  }

  // Summary: "give me a summary", "summarize", "overview"
  if (/summary|summarize|overview/i.test(lower) && actions.length === 0) {
    actions.push('get_ohlcv_summary');
    results.push(await data.getOhlcv({ summary: true }));
  }

  if (actions.length === 0) {
    return { success: false, error: `Could not parse command: "${command}". Try: "switch to ES1! 5min heikinashi", "add RSI and MACD", "zoom to 2024-01-15", "take a screenshot"` };
  }

  return { success: true, command, actions_executed: actions, results };
}
