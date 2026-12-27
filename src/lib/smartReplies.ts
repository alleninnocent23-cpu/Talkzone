export interface SmartReplyInput {
  text?: string | null;
  type?: string | null;
  isE2ee?: boolean;
  isDeleted?: boolean;
  isSelf?: boolean;
}

const MAX_REPLIES = 3;

function dedupeAndTrim(items: string[]): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of items) {
    const clean = item.trim();
    if (!clean || clean.length > 32) continue;
    const key = clean.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(clean);
    if (out.length >= MAX_REPLIES) break;
  }
  return out;
}

/**
 * Generates instant, context-aware one-tap replies locally (0ms, works offline,
 * and never sends private/encrypted message text to external services).
 */
export function getSmartQuickReplies(input: SmartReplyInput): string[] {
  if (input.isSelf || input.isDeleted) return [];

  const msgType = (input.type || 'text').toLowerCase();

  if (msgType === 'image') {
    return ['Nice photo! 🔥', 'Looks great!', 'Love this!'];
  }
  if (msgType === 'video') {
    return ['Great video!', 'Love this! 🔥', 'Thanks for sharing!'];
  }
  if (msgType === 'audio') {
    return ['Listening now 🎧', 'Got it, thanks!', "I'll reply shortly"];
  }
  if (msgType === 'file') {
    return ['Got the file, thanks!', 'Checking it now', 'Thanks!'];
  }
  if (msgType === 'location') {
    return ['On my way!', 'Got your location', 'See you soon!'];
  }
  if (msgType === 'poll') {
    return ['Just voted!', 'Good poll 👍', "I'll check it"];
  }
  if (msgType === 'event') {
    return ["I'm in! 🙌", 'Sounds fun!', "I'll let you know"];
  }
  if (msgType === 'sticker') {
    return ['😄', 'Haha nice!', 'Love it!'];
  }

  if (input.isE2ee) {
    return ['Got it 👍', "I'll reply shortly", 'Okay!'];
  }

  const raw = (input.text || '').trim();
  if (!raw) return ['Got it 👍', 'Okay!', 'Thanks!'];
  const lower = raw.toLowerCase();

  if (/\b(how are you|how're you|how r u|how is it going|how's it going|what's up|wassup|wya|u good)\b/.test(lower)) {
    return ["I'm good, you?", 'Doing great! 😊', 'All good here!'];
  }
  if (/^(hi|hey|hello|yo|good morning|good afternoon|good evening|gm|ge|sup)\b/.test(lower)) {
    if (/good morning|\bgm\b/.test(lower)) {
      return ['Good morning! ☀️', 'Morning! How are you?', 'Hey there!'];
    }
    if (/good evening|\bge\b|good night|\bgn\b/.test(lower)) {
      return ['Good evening!', 'Hey! How was your day?', 'Good night! ✨'];
    }
    return ['Hey! 👋', "Hi! What's up?", 'Hello!'];
  }
  if (/\b(thank you|thanks|thx|ty|appreciate|grateful)\b/.test(lower)) {
    return ["You're welcome! 😊", 'Anytime!', 'No problem 👍'];
  }
  if (/\b(sorry|my bad|apologize|apologies|excuse me)\b/.test(lower)) {
    return ['No worries!', "It's all good 👍", "Don't worry about it"];
  }
  if (/\b(where are you|where r u|on your way|omw|when will you|eta|coming\?|ready\?)\b/.test(lower)) {
    return ['On my way!', 'Almost there!', 'Give me 10 min'];
  }
  if (/\b(call me|can we call|free to talk|hop on a call|ring me)\b/.test(lower)) {
    return ['Calling now 📞', 'Give me 5 min', 'Text me for now?'];
  }
  if (/\b(congrats|congratulations|happy birthday|hbd|well done|proud of you)\b/.test(lower)) {
    return ['Thank you so much! ❤️', 'Appreciate it! 🙌', 'Means a lot!'];
  }
  if (/\b(miss you|love you|goodnight|good night|sleep well)\b/.test(lower)) {
    return ['Love you too! ❤️', 'Sweet dreams ✨', 'Talk tomorrow!'];
  }
  if (/\b(see you|ttyl|talk later|bye|catch you later|take care)\b/.test(lower)) {
    return ['See you! 👋', 'Take care!', 'Talk soon!'];
  }
  if (/\b(when|what time|today|tomorrow|tonight|meet|schedule|free)\b/.test(lower) && raw.includes('?')) {
    return ['Sounds good!', 'Let me check', 'Works for me 👍'];
  }
  if (/\b(can you|could you|would you|please|pls|plz|help me|send me)\b/.test(lower)) {
    return ['Sure thing! 👍', 'On it!', "I'll check shortly"];
  }
  if (/\b(haha|hehe|lol|lmao|rofl|😂|🤣)\b/.test(lower)) {
    return ['Haha 😂', 'Too funny!', 'I know right!'];
  }
  if (raw.includes('?')) {
    if (/\b(or)\b/.test(lower)) {
      return ['Either works!', 'Let me think', "I'm good with either"];
    }
    return ['Yes! 👍', 'No, sorry', 'Let me check'];
  }
  if (/\b(ok|okay|alright|cool|great|awesome|perfect|nice|done|sent)\b/.test(lower)) {
    return ['Sounds good! 👍', 'Awesome!', 'Got it, thanks!'];
  }

  return dedupeAndTrim(['Got it 👍', 'Sounds good!', 'Thanks!']);
}
