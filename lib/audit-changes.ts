// Temporary review aid: copy corrected after the app/website accuracy
// audit is wrapped in changed() (or <mark className="audit-change">) so it
// shows with a yellow highlight. To remove the highlight once reviewed,
// delete the .audit-change rule in app/globals.css.

export const changedCopy = new Set<string>();

/** Returns the text unchanged and remembers it as audit-corrected copy. */
export function changed(text: string): string {
  changedCopy.add(text);
  return text;
}
