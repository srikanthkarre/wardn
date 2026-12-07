import { useState } from 'react';

import { TextField } from '@/components/ui/text-field';
import { formatDate, parseISODate, toISODate } from '@/lib/dates';

type Props = {
  label: string;
  /** Initial value, YYYY-MM-DD. The field keeps its own text after that. */
  initial?: string | null;
  /** Called on every keystroke: the date as YYYY-MM-DD, or null while empty / incomplete / invalid. */
  onChange: (iso: string | null, text: string) => void;
  /** Extra check on a complete date; return a message to show it as an error. */
  validate?: (iso: string) => string | null;
};

const toText = (iso: string | null | undefined) => {
  const d = iso ? parseISODate(iso) : null;
  if (!d) return '';
  return `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}/${d.getFullYear()}`;
};

/** Formats digits as DD/MM/YYYY while typing, e.g. 15081999 → 15/08/1999. */
function mask(input: string) {
  const digits = input.replace(/\D/g, '').slice(0, 8);
  return [digits.slice(0, 2), digits.slice(2, 4), digits.slice(4)].filter(Boolean).join('/');
}

function parse(text: string): string | null {
  const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(text);
  if (!m) return null;
  const d = new Date(Number(m[3]), Number(m[2]) - 1, Number(m[1]));
  // Rejects overflow like 31/02 (which Date would roll into March).
  const real = d.getDate() === Number(m[1]) && d.getMonth() === Number(m[2]) - 1 && d.getFullYear() === Number(m[3]);
  return real ? toISODate(d) : null;
}

/** A DD/MM/YYYY date input that formats itself and shows the date in words once complete. */
export function DateField({ label, initial, onChange, validate }: Props) {
  const [text, setText] = useState(() => toText(initial));
  const iso = parse(text);
  const complete = text.length === 10;
  const problem = complete && !iso ? 'Not a real date' : iso && validate ? validate(iso) : null;

  return (
    <TextField
      label={iso && !problem ? `${label} · ${formatDate(iso)}` : label}
      value={text}
      onChangeText={(value) => {
        // mask() never leaves a trailing slash, so backspace always removes a digit.
        const next = mask(value);
        setText(next);
        const parsed = parse(next);
        onChange(parsed && !(validate && validate(parsed)) ? parsed : null, next);
      }}
      placeholder="DD/MM/YYYY"
      keyboardType="number-pad"
      maxLength={10}
      error={problem}
    />
  );
}
