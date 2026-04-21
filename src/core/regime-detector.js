/**
 * Wildcard #6: Market Regime Detector — analyzes OHLCV data and indicator values
 * to classify the current market as trending, ranging, volatile, or quiet.
 * Returns regime classification with confidence and supporting evidence.
 */
import * as data from './data.js';

/** Classify market regime from recent price action. */
export async function detectRegime({ lookback } = {}) {
  const count = lookback || 50;
  const bars = await data.getOhlcv({ count });
  if (!bars.success || !bars.bars || bars.bars.length < 10) {
    throw new Error('Need at least 10 bars for regime detection');
  }

  const closes = bars.bars.map(b => b.close);
  const highs = bars.bars.map(b => b.high);
  const lows = bars.bars.map(b => b.low);
  const volumes = bars.bars.map(b => b.volume);

  // Trend detection via linear regression slope
  const slope = linearRegressionSlope(closes);
  const normalizedSlope = slope / avg(closes) * closes.length;

  // Volatility via ATR-like measure
  const ranges = bars.bars.map(b => b.high - b.low);
  const avgRange = avg(ranges);
  const recentRange = avg(ranges.slice(-10));
  const rangeExpansion = recentRange / avgRange;

  // Directional consistency: what % of bars close in the dominant direction
  let upBars = 0, downBars = 0;
  for (let i = 1; i < closes.length; i++) {
    if (closes[i] > closes[i - 1]) upBars++;
    else if (closes[i] < closes[i - 1]) downBars++;
  }
  const directionality = Math.abs(upBars - downBars) / (closes.length - 1);

  // Price position relative to its range
  const highest = Math.max(...highs);
  const lowest = Math.min(...lows);
  const totalRange = highest - lowest;
  const pricePosition = totalRange > 0 ? (closes[closes.length - 1] - lowest) / totalRange : 0.5;

  // Volume trend
  const earlyVol = avg(volumes.slice(0, Math.floor(volumes.length / 2)));
  const lateVol = avg(volumes.slice(Math.floor(volumes.length / 2)));
  const volumeTrend = earlyVol > 0 ? lateVol / earlyVol : 1;

  // Higher highs / higher lows detection
  const swingPoints = detectSwings(highs, lows, 5);

  // Classify regime
  const regime = classifyRegime({
    normalizedSlope, directionality, rangeExpansion, pricePosition, volumeTrend, swingPoints,
  });

  // Get indicator context if available
  let indicatorContext = {};
  try {
    const values = await data.getStudyValues();
    for (const study of (values.studies || [])) {
      const name = study.name.toLowerCase();
      if (name.includes('rsi')) indicatorContext.rsi = Object.values(study.values)[0];
      if (name.includes('atr')) indicatorContext.atr = Object.values(study.values)[0];
      if (name.includes('adx')) indicatorContext.adx = Object.values(study.values)[0];
      if (name.includes('macd')) indicatorContext.macd = study.values;
    }
  } catch {}

  // ADX confirmation
  if (indicatorContext.adx) {
    if (indicatorContext.adx > 25 && regime.classification.includes('range')) {
      regime.confidence = Math.max(0.3, regime.confidence - 0.2);
      regime.notes.push(`ADX at ${indicatorContext.adx.toFixed(1)} suggests trend despite range-like price action`);
    }
    if (indicatorContext.adx < 20 && regime.classification.includes('trend')) {
      regime.confidence = Math.max(0.3, regime.confidence - 0.15);
      regime.notes.push(`ADX at ${indicatorContext.adx.toFixed(1)} is weak for a trending market`);
    }
  }

  return {
    success: true,
    ...regime,
    evidence: {
      slope: Math.round(normalizedSlope * 10000) / 10000,
      directionality: Math.round(directionality * 100) / 100,
      range_expansion: Math.round(rangeExpansion * 100) / 100,
      price_position: Math.round(pricePosition * 100) / 100,
      volume_trend: Math.round(volumeTrend * 100) / 100,
      swing_structure: swingPoints,
      bars_analyzed: closes.length,
    },
    indicators: indicatorContext,
  };
}

function classifyRegime({ normalizedSlope, directionality, rangeExpansion, pricePosition, volumeTrend, swingPoints }) {
  const notes = [];
  let classification, confidence, trend_direction, volatility;

  // Strong trend
  if (Math.abs(normalizedSlope) > 0.02 && directionality > 0.3) {
    trend_direction = normalizedSlope > 0 ? 'bullish' : 'bearish';
    classification = `trending_${normalizedSlope > 0 ? 'up' : 'down'}`;
    confidence = Math.min(0.95, 0.5 + directionality + Math.abs(normalizedSlope) * 10);

    if (swingPoints.higher_highs && swingPoints.higher_lows && normalizedSlope > 0) {
      confidence = Math.min(0.95, confidence + 0.15);
      notes.push('Confirmed by HH/HL swing structure');
    }
    if (swingPoints.lower_highs && swingPoints.lower_lows && normalizedSlope < 0) {
      confidence = Math.min(0.95, confidence + 0.15);
      notes.push('Confirmed by LH/LL swing structure');
    }
    if (volumeTrend > 1.2) notes.push('Volume expanding with trend — healthy');
    if (volumeTrend < 0.8) notes.push('Volume declining — trend may be exhausting');
  }
  // Range-bound
  else if (Math.abs(normalizedSlope) < 0.008 && directionality < 0.2) {
    classification = 'range_bound';
    trend_direction = 'neutral';
    confidence = Math.min(0.9, 0.4 + (1 - directionality) * 0.5);
    notes.push(`Price oscillating between ${pricePosition < 0.3 ? 'lower' : pricePosition > 0.7 ? 'upper' : 'middle'} range`);
  }
  // Volatile/choppy
  else if (rangeExpansion > 1.5) {
    classification = 'volatile';
    trend_direction = normalizedSlope > 0.005 ? 'bullish' : normalizedSlope < -0.005 ? 'bearish' : 'neutral';
    confidence = Math.min(0.85, 0.4 + (rangeExpansion - 1) * 0.3);
    notes.push(`Range expansion ${(rangeExpansion * 100).toFixed(0)}% above average`);
  }
  // Quiet/low volatility
  else if (rangeExpansion < 0.6) {
    classification = 'quiet';
    trend_direction = 'neutral';
    confidence = Math.min(0.85, 0.4 + (1 - rangeExpansion) * 0.4);
    notes.push('Low volatility — potential breakout building');
  }
  // Transitional
  else {
    classification = 'transitional';
    trend_direction = normalizedSlope > 0 ? 'leaning_bullish' : 'leaning_bearish';
    confidence = 0.4;
    notes.push('Mixed signals — market may be transitioning between regimes');
  }

  // Volatility sub-classification
  if (rangeExpansion > 1.3) volatility = 'expanding';
  else if (rangeExpansion < 0.7) volatility = 'contracting';
  else volatility = 'stable';

  return { classification, trend_direction, volatility, confidence: Math.round(confidence * 100) / 100, notes };
}

function detectSwings(highs, lows, lookback) {
  const swingHighs = [];
  const swingLows = [];

  for (let i = lookback; i < highs.length - lookback; i++) {
    let isSwingHigh = true, isSwingLow = true;
    for (let j = 1; j <= lookback; j++) {
      if (highs[i] <= highs[i - j] || highs[i] <= highs[i + j]) isSwingHigh = false;
      if (lows[i] >= lows[i - j] || lows[i] >= lows[i + j]) isSwingLow = false;
    }
    if (isSwingHigh) swingHighs.push(highs[i]);
    if (isSwingLow) swingLows.push(lows[i]);
  }

  const higher_highs = swingHighs.length >= 2 && swingHighs[swingHighs.length - 1] > swingHighs[swingHighs.length - 2];
  const lower_highs = swingHighs.length >= 2 && swingHighs[swingHighs.length - 1] < swingHighs[swingHighs.length - 2];
  const higher_lows = swingLows.length >= 2 && swingLows[swingLows.length - 1] > swingLows[swingLows.length - 2];
  const lower_lows = swingLows.length >= 2 && swingLows[swingLows.length - 1] < swingLows[swingLows.length - 2];

  return { higher_highs, lower_highs, higher_lows, lower_lows, swing_highs: swingHighs, swing_lows: swingLows };
}

function avg(arr) { return arr.length > 0 ? arr.reduce((a, b) => a + b, 0) / arr.length : 0; }

function linearRegressionSlope(values) {
  const n = values.length;
  if (n < 2) return 0;
  let sumX = 0, sumY = 0, sumXY = 0, sumX2 = 0;
  for (let i = 0; i < n; i++) {
    sumX += i;
    sumY += values[i];
    sumXY += i * values[i];
    sumX2 += i * i;
  }
  return (n * sumXY - sumX * sumY) / (n * sumX2 - sumX * sumX);
}
