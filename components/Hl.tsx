import { changedCopy } from "../lib/audit-changes";

/** Renders text, highlighted if it was registered with changed(). */
export default function Hl({ children }: { children: string }) {
  if (changedCopy.has(children)) {
    return <mark className="audit-change">{children}</mark>;
  }
  return <>{children}</>;
}
