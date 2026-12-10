"use client";

// A date field that reads day first — "30/12/2026" — in every browser.
//
// The native `<input type="date">` formats its text by the BROWSER's language,
// not the page's `lang="es"`, so on an English (US) browser every date field
// here read "12/30/2026" (Cristian, 1/12/2026). This is a text field for the
// day-first digits with the native calendar one tap away: the picker is the
// same browser control as before, only the text it is shown through changed.
//
// Same contract as the native one, so call sites only swap the tag: `value`
// and `onChange` speak "YYYY-MM-DD", or "" when cleared.
//
// One addition, `onValidityChange`, for a form that saves: it hears false while
// the text is not a whole, allowed date. Without it a half-typed date was
// invisible to the form — blur put the old date back on screen, Guardar saved
// that old date, and a fortnightly service went in anchored on today instead
// of the day typed (2026-12-10 review, WEB-21).

import { useRef, useState } from "react";
import { useTranslations } from "next-intl";

import { Icon } from "@/components/ui/icon";
import { formatDayMonthYear, parseDayMonthYear } from "@/lib/dates";

export function DateInput({
  value,
  onChange,
  min,
  max,
  className = "",
  "aria-label": ariaLabel,
  onValidityChange,
}: {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  className?: string;
  "aria-label"?: string;
  /** False while the text is not a whole, allowed date. See the header. */
  onValidityChange?: (valid: boolean) => void;
}) {
  const t = useTranslations("a11y");
  const picker = useRef<HTMLInputElement | null>(null);
  // What is typed, while it is being typed. Null = show the value as stored.
  const [draft, setDraft] = useState<string | null>(null);

  const inRange = (iso: string) =>
    (min === undefined || iso >= min) && (max === undefined || iso <= max);

  // The text is left exactly as typed while the field has focus. It used to be
  // re-masked on every keystroke, which rebuilt the whole string from its
  // digits: fixing one digit in the middle shifted every digit after it
  // ("30/12/2026" with a 1 slipped in read "31/01/2202"), a one-digit day
  // could not be typed, and backspace over a slash did nothing. The tidy
  // DD/MM/YYYY comes back on blur.
  const parsed = (typed: string) => {
    const iso = parseDayMonthYear(typed);
    return iso !== null && inRange(iso) ? iso : null;
  };
  // Empty counts as valid here: whether a date is required is the form's call.
  const invalid = draft !== null && draft.trim() !== "" && parsed(draft) === null;

  const type = (typed: string) => {
    setDraft(typed);
    if (typed.trim() === "") {
      onChange("");
      onValidityChange?.(true);
      return;
    }
    // Only a whole, real, allowed day reaches the caller: half a date would
    // otherwise move a range or a form under the person still typing it.
    const iso = parsed(typed);
    if (iso !== null) onChange(iso);
    onValidityChange?.(iso !== null);
  };

  // A valid date is shown tidy on leaving the field. An invalid one goes back
  // to the stored date — except in a form that saves (one that listens with
  // `onValidityChange`), where it STAYS, in the error colour: put back, it
  // looked accepted, and the next click saved the stored date instead. A
  // filter has no such click, and reverting it is the friendlier answer.
  const settle = () => {
    if (!invalid || onValidityChange === undefined) setDraft(null);
  };

  const openPicker = () => {
    const input = picker.current;
    if (input === null) return;
    try {
      input.showPicker();
    } catch {
      // Older Safari has no showPicker: focusing the field is the next best.
      input.focus();
    }
  };

  return (
    <span className={`relative inline-flex items-center gap-2 ${className}`}>
      <input
        type="text"
        // Plain text, not inputMode="numeric": that keyboard has no "/".
        inputMode="text"
        autoComplete="off"
        placeholder={t("datePlaceholder")}
        aria-label={ariaLabel}
        aria-invalid={invalid || undefined}
        value={draft ?? formatDayMonthYear(value)}
        onChange={(event) => type(event.target.value)}
        onBlur={settle}
        onKeyDown={(event) => {
          if (event.key === "Enter") settle();
        }}
        className={`tnum w-[10.5ch] min-w-0 flex-1 border-none bg-transparent p-0 outline-none placeholder:text-ink-3 ${
          invalid ? "text-over-text" : "text-inherit"
        }`}
      />
      {/* Reachable from the keyboard: typing works, but the calendar was a
          mouse-only control (2026-12-10 review, W-UI-30). */}
      <button
        type="button"
        onClick={openPicker}
        aria-label={t("openCalendar")}
        className="flex-none cursor-pointer text-ink-3 hover:text-ink"
      >
        <Icon name="calendar_today" size={16} />
      </button>
      {/* The browser's own calendar, behind the button. Rendered (not
          display:none) because showPicker refuses an element that is not. */}
      <input
        ref={picker}
        type="date"
        tabIndex={-1}
        aria-hidden="true"
        value={value}
        min={min}
        max={max}
        onChange={(event) => {
          setDraft(null);
          onChange(event.target.value);
          onValidityChange?.(true);
        }}
        className="pointer-events-none absolute bottom-0 right-0 h-0 w-0 opacity-0"
      />
    </span>
  );
}
