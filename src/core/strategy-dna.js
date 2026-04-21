/**
 * Wildcard #5: Strategy DNA Fingerprinting — generates compact identity strings
 * for trading strategies, enabling deduplication, lineage tracking, and quick comparison.
 * Format: TYPE-INDICATOR-PARAMS-SESSION-SYMBOL-TF-RISK (e.g., MR-VWAP-1σ-RTH-ES-5m-SL20)
 */

const TYPE_CODES = {
  mean_reversion: 'MR', momentum: 'MOM', breakout: 'BRK', trend_following: 'TF',
  scalping: 'SCA', swing: 'SWG', gap: 'GAP', range: 'RNG', hybrid: 'HYB',
};

const INDICATOR_CODES = {
  'vwap': 'VWAP', 'rsi': 'RSI', 'macd': 'MACD', 'ema': 'EMA', 'sma': 'SMA',
  'bollinger': 'BB', 'atr': 'ATR', 'stochastic': 'STCH', 'volume': 'VOL',
  'adx': 'ADX', 'ichimoku': 'ICH', 'pivot': 'PVT', 'fibonacci': 'FIB',
  'order block': 'OB', 'fair value gap': 'FVG', 'liquidity': 'LIQ',
  'market profile': 'MP', 'delta': 'DLT', 'poc': 'POC', 'vah': 'VAH', 'val': 'VAL',
};

const SESSION_CODES = {
  'rth': 'RTH', 'eth': 'ETH', 'globex': 'GLX', 'london': 'LDN',
  'asian': 'ASN', 'ny': 'NY', 'all': 'ALL',
};

/** Generate a DNA string from a strategy description or analysis. */
export function generateDNA({ type, indicators, session, symbol, timeframe, stop_loss, take_profit, params }) {
  const parts = [];

  // Strategy type
  const typeCode = TYPE_CODES[type?.toLowerCase()] || type?.toUpperCase()?.substring(0, 3) || 'UNK';
  parts.push(typeCode);

  // Primary indicators
  if (indicators && indicators.length > 0) {
    const codes = indicators.map(ind => {
      const lower = ind.toLowerCase();
      for (const [key, code] of Object.entries(INDICATOR_CODES)) {
        if (lower.includes(key)) return code;
      }
      return ind.toUpperCase().substring(0, 3);
    });
    parts.push(codes.join('+'));
  }

  // Key parameters
  if (params) {
    const paramStr = Object.entries(params)
      .map(([k, v]) => `${k}${v}`)
      .join(',');
    if (paramStr) parts.push(paramStr);
  }

  // Session
  if (session) {
    const sessCode = SESSION_CODES[session.toLowerCase()] || session.toUpperCase().substring(0, 3);
    parts.push(sessCode);
  }

  // Symbol
  if (symbol) parts.push(symbol.replace(/1!$/, '').toUpperCase());

  // Timeframe
  if (timeframe) parts.push(timeframe.toLowerCase());

  // Risk params
  const risk = [];
  if (stop_loss) risk.push(`SL${stop_loss}`);
  if (take_profit) risk.push(`TP${take_profit}`);
  if (risk.length > 0) parts.push(risk.join('-'));

  return parts.join('-');
}

/** Parse a DNA string back into components. */
export function parseDNA(dna) {
  const parts = dna.split('-');
  const result = { raw: dna, type: null, indicators: [], params: {}, session: null, symbol: null, timeframe: null, risk: {} };

  // Reverse lookup type
  for (const [name, code] of Object.entries(TYPE_CODES)) {
    if (parts[0] === code) { result.type = name; break; }
  }
  if (!result.type) result.type = parts[0];

  // Find indicators (parts with + or known codes)
  for (const part of parts.slice(1)) {
    if (part.includes('+')) {
      result.indicators = part.split('+');
    } else if (part.startsWith('SL')) {
      result.risk.stop_loss = parseFloat(part.substring(2));
    } else if (part.startsWith('TP')) {
      result.risk.take_profit = parseFloat(part.substring(2));
    } else if (/^\d+[mh]?$/i.test(part) || ['D', 'W', 'M'].includes(part)) {
      result.timeframe = part;
    } else if (SESSION_CODES[part.toLowerCase()] || Object.values(SESSION_CODES).includes(part)) {
      result.session = part;
    } else if (/^[A-Z]{1,5}$/.test(part)) {
      result.symbol = part;
    }
  }

  return result;
}

/** Calculate similarity between two DNA strings (0.0 = unrelated, 1.0 = identical). */
export function similarity(dna1, dna2) {
  const a = parseDNA(dna1);
  const b = parseDNA(dna2);
  let score = 0;
  let weights = 0;

  // Type match (weight: 3)
  weights += 3;
  if (a.type === b.type) score += 3;

  // Indicator overlap (weight: 3)
  weights += 3;
  const setA = new Set(a.indicators);
  const setB = new Set(b.indicators);
  const union = new Set([...setA, ...setB]);
  const intersection = [...setA].filter(x => setB.has(x));
  if (union.size > 0) score += 3 * (intersection.length / union.size);

  // Session match (weight: 1)
  weights += 1;
  if (a.session === b.session) score += 1;

  // Symbol match (weight: 1)
  weights += 1;
  if (a.symbol === b.symbol) score += 1;

  // Timeframe match (weight: 1)
  weights += 1;
  if (a.timeframe === b.timeframe) score += 1;

  return Math.round((score / weights) * 100) / 100;
}

/** Generate a lineage tree from a list of strategies with parent references. */
export function buildLineage(strategies) {
  const tree = {};
  for (const strat of strategies) {
    tree[strat.dna] = {
      dna: strat.dna,
      generation: strat.generation || 0,
      parent: strat.parent_dna || null,
      score: strat.score || null,
      children: [],
    };
  }
  // Wire children
  for (const node of Object.values(tree)) {
    if (node.parent && tree[node.parent]) {
      tree[node.parent].children.push(node.dna);
    }
  }
  return { success: true, strategy_count: strategies.length, tree };
}
