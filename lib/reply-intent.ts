// Reads a client's text reply to an appointment reminder and decides
// whether it confirms or cancels the appointment.
//
// "yes" is read loosely: "Yes!", "yes 👍", "Yep, see you then" and a
// thumbs-up on its own all confirm. "no" is read strictly: only a plain
// "no" or "cancel" cancels, because cancelling by mistake is far worse
// than missing a confirmation ("No problem, see you then" must not cancel).
// "reschedule" is left to the groomer as an ordinary message.
//
// `onlyThat` is true when the reply says nothing beyond the yes/no
// ("Yes thanks!"), so the groomer doesn't need to read it. When it's
// false ("Yes, can we do 3pm instead?") the groomer should see the words.

export type ReplyIntent = {
  kind: "confirm" | "cancel" | null;
  onlyThat: boolean;
};

const YES_STARTS = new Set([
  "yes", "y", "yep", "yeah", "yea", "ya", "yup", "yess", "yesss",
  "confirm", "confirmed", "confirming",
]);

// Words that can follow a yes without adding anything to read.
const YES_FILLER = new Set([
  ...YES_STARTS,
  "ok", "okay", "k", "sure", "please", "pls", "thanks", "thank", "you", "thx",
  "ty", "so", "much", "see", "then", "sounds", "good", "great", "perfect",
  "awesome", "will", "be", "there", "we", "well", "ill", "i", "im", "were", "it",
  "is", "s", "sir", "maam", "and", "u", "to", "all", "set",
]);

// A "yes" that also mentions any of these is a question or a change, not
// a confirmation: "Yes but I need to reschedule", "yeah can't make it".
const CHANGE_WORDS = new Set([
  "cancel", "reschedule", "change", "move", "cant", "cannot", "not", "dont",
  "wont", "later", "earlier", "instead", "different", "another",
]);

const NO_EXACT = new Set([
  "no", "n", "cancel", "cancel please", "please cancel", "cancel it",
  "cancel it please", "please cancel it", "no thanks", "no thank you",
  "cancel appointment", "cancel my appointment", "cancel the appointment",
  "please cancel my appointment",
]);

const THUMBS_UP = /\u{1F44D}/u;

// Reacting to a text on a phone sends one back that quotes it: Android
// writes 👍 to “See you then!”, iPhone Liked “…” or Reacted 👍 to “…”.
// Those quoted words are ours, not the client's, so a reaction is never an
// answer. The quote has to run to the end, so "👍 to 9am" isn't one.
const REACTION =
  /^[\s\u200B]*(?:(?:reacted\s+)?[^\p{L}\p{N}"“”]+?\s*to|(?:no )?le (?:encantó|gustó)|loved|liked|disliked|laughed at|emphasi[sz]ed|questioned|removed [^"“”]{1,30} from)\s*[“"][\s\S]*[”"]\s*$/iu;

export function readReplyIntent(body: string): ReplyIntent {
  const raw = body.trim();
  if (!raw || REACTION.test(raw)) return { kind: null, onlyThat: false };

  const hasQuestion = raw.includes("?");
  const words = raw
    .toLowerCase()
    .replace(/[’']/g, "")
    .replace(/[^a-z\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);
  const text = words.join(" ");

  if (NO_EXACT.has(text)) return { kind: "cancel", onlyThat: true };

  // A thumbs-up with nothing else (or only filler) confirms.
  if (THUMBS_UP.test(raw) && words.every((w) => YES_FILLER.has(w))) {
    return { kind: "confirm", onlyThat: !hasQuestion };
  }

  if (words.some((w) => CHANGE_WORDS.has(w))) {
    return { kind: null, onlyThat: false };
  }

  if (words.length > 0 && YES_STARTS.has(words[0])) {
    const onlyThat = !hasQuestion && words.every((w) => YES_FILLER.has(w));
    return { kind: "confirm", onlyThat };
  }

  return { kind: null, onlyThat: false };
}
