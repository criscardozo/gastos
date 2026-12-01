// What a screen draws where a read FAILED, instead of what it draws when the
// read came back empty.
//
// The two looked the same on every screen but /gastos: a refused read (offline,
// a missing index, the free tier's daily quota) showed a period with its whole
// budget left, a register with nothing in it, and on Tarjetas a button that
// creates a statement on the strength of a read that never happened (review
// 2026-12-01, WEB-3). Same look as /gastos' line: the error icon and the
// over-budget text colour, which is the app's colour for "this is wrong".

import { Icon } from "@/components/ui/icon";

/** One line inside a card that already has its own heading. */
export function ReadFailedLine({ message }: { message: string }) {
  return (
    <div className="flex items-start gap-2 py-1">
      <Icon name="error" size={18} className="mt-px flex-none text-over-text" />
      <span className="text-[12.5px] font-semibold text-over-text">{message}</span>
    </div>
  );
}

/** A card of its own, standing where the list or the empty state would be. */
export function ReadFailedCard({ title, body }: { title: string; body: string }) {
  return (
    <div className="flex items-center gap-3 rounded-[18px] border border-line bg-surface px-4 py-3.5">
      <Icon name="error" size={24} className="flex-none text-over-text" />
      <div className="flex flex-col gap-px">
        <span className="text-[13.5px] font-bold text-over-text">{title}</span>
        <span className="text-xs text-ink-3">{body}</span>
      </div>
    </div>
  );
}
