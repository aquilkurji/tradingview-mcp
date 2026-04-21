/**
 * Wildcard #4: Voice-to-Chart Pipeline — accepts transcribed speech (from any external
 * speech-to-text service like Whisper) and maps it to chart commands.
 * Designed for hands-free trading during market hours.
 *
 * External STT → this module → natural-language.js → chart API calls
 * The speech recognition itself is external; this handles the NLP → action mapping.
 */
import { execute as nlExecute } from './natural-language.js';

// Voice-specific corrections for common STT misrecognitions in trading context
const VOICE_CORRECTIONS = [
  [/\bes one\b/gi, 'ES1!'],
  [/\be s\b/gi, 'ES1!'],
  [/\ben cue\b/gi, 'NQ1!'],
  [/\bn q\b/gi, 'NQ1!'],
  [/\bnas deck\b/gi, 'NQ1!'],
  [/\bcrude\b/gi, 'CL1!'],
  [/\bsee el\b/gi, 'CL1!'],
  [/\bgold\b/gi, 'GC1!'],
  [/\bbonds?\b/gi, 'ZB1!'],
  [/\beuros?\b/gi, 'EURUSD'],
  [/\bcable\b/gi, 'GBPUSD'],
  [/\baussie\b/gi, 'AUDUSD'],
  [/\blooney\b/gi, 'USDCAD'],
  [/\bkiwi\b/gi, 'NZDUSD'],
  [/\bbitcoin\b/gi, 'BTCUSD'],
  [/\beth(?:ereum)?\b/gi, 'ETHUSD'],
  [/\bhike in ashi\b/gi, 'heikinashi'],
  [/\bhike and ashi\b/gi, 'heikinashi'],
  [/\bhi can ashi\b/gi, 'heikinashi'],
  [/\bheiken ashi\b/gi, 'heikinashi'],
  [/\bollinger\b/gi, 'bollinger'],
  [/\bvee wap\b/gi, 'vwap'],
  [/\bv wap\b/gi, 'vwap'],
  [/\bmaximum\b/gi, 'MACD'],
  [/\bmack dee\b/gi, 'MACD'],
  [/\bone minute\b/gi, '1 minute'],
  [/\bfive minute\b/gi, '5 minute'],
  [/\bfifteen minute\b/gi, '15 minute'],
  [/\bthirty minute\b/gi, '30 minute'],
  [/\bone hour\b/gi, '1 hour'],
  [/\bfour hour\b/gi, '4 hour'],
];

// Trading action phrases mapped to commands
const ACTION_PHRASES = [
  { pattern: /\b(?:long|buy|go long|enter long)\b/i, command: 'buy' },
  { pattern: /\b(?:short|sell|go short|enter short)\b/i, command: 'sell' },
  { pattern: /\b(?:flat|close|exit|close position|get out|flatten)\b/i, command: 'close' },
  { pattern: /\b(?:stop|stop loss|stop out|stop replay)\b/i, command: 'stop_replay' },
  { pattern: /\b(?:next bar|step|advance|next|forward)\b/i, command: 'step' },
  { pattern: /\b(?:play|autoplay|auto play|run|go)\b/i, command: 'autoplay' },
  { pattern: /\b(?:pause|stop|halt|wait)\b/i, command: 'pause' },
];

/** Process a voice transcription into chart commands. */
export async function processVoiceCommand({ transcript, context }) {
  if (!transcript || !transcript.trim()) {
    return { success: false, error: 'Empty transcript' };
  }

  let corrected = transcript.trim();

  // Apply voice corrections
  const corrections = [];
  for (const [pattern, replacement] of VOICE_CORRECTIONS) {
    if (pattern.test(corrected)) {
      corrections.push({ from: corrected.match(pattern)?.[0], to: replacement });
      corrected = corrected.replace(pattern, replacement);
    }
  }

  // Check for direct trading actions (replay mode)
  if (context?.replay_active) {
    for (const { pattern, command } of ACTION_PHRASES) {
      if (pattern.test(corrected)) {
        return {
          success: true,
          transcript,
          corrected,
          corrections,
          action_type: 'replay_action',
          replay_command: command,
          message: `Replay action detected: ${command}`,
        };
      }
    }
  }

  // Pass to natural language processor
  const result = await nlExecute({ command: corrected });

  return {
    success: result.success,
    transcript,
    corrected: corrections.length > 0 ? corrected : undefined,
    corrections: corrections.length > 0 ? corrections : undefined,
    ...result,
  };
}

/** Get the list of recognized voice commands for reference. */
export function getVoiceCommands() {
  return {
    success: true,
    categories: {
      symbols: [
        'ES / ES one → ES1!', 'NQ / Nasdaq → NQ1!', 'Crude / CL → CL1!',
        'Gold → GC1!', 'Bonds → ZB1!', 'Bitcoin → BTCUSD', 'Ethereum → ETHUSD',
        'Euro → EURUSD', 'Cable → GBPUSD', 'Aussie → AUDUSD',
      ],
      timeframes: [
        'one minute → 1m', 'five minute → 5m', 'fifteen minute → 15m',
        'thirty minute → 30m', 'one hour → 1h', 'four hour → 4h', 'daily, weekly, monthly',
      ],
      chart_types: ['candles', 'line', 'area', 'heikin ashi', 'renko', 'hollow candles'],
      indicators: ['RSI', 'MACD', 'bollinger bands', 'EMA', 'SMA', 'VWAP', 'ATR', 'volume'],
      actions: ['switch to [symbol]', 'add [indicator]', 'remove [indicator]', 'zoom to [date]', 'screenshot'],
      replay: ['long / buy', 'short / sell', 'close / flatten', 'next bar / step', 'play / autoplay', 'stop'],
    },
  };
}
