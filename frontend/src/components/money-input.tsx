'use client';

import { digits } from '@/lib/types';
import { useLayoutEffect, useRef, type ComponentPropsWithoutRef } from 'react';

type MoneyInputProps = Omit<ComponentPropsWithoutRef<'input'>,
  'type' | 'inputMode' | 'dir' | 'value' | 'defaultValue' | 'onChange' | 'onInputCapture' | 'min' | 'max' | 'maxLength' | 'pattern'
> & {
  value: string | number;
  onValueChange: (value: string) => void;
  min?: number;
  max?: number;
  maxDigits?: number;
};

const ungroup = (value: string) => digits(value).replace(/[.,٬،\s]/g, '');
const group = (value: string) => value.replace(/\B(?=(\d{3})+(?!\d))/g, '.');

export function MoneyInput({
  value, onValueChange, min = 0, max = Number.MAX_SAFE_INTEGER, maxDigits = 16, ...props
}: MoneyInputProps) {
  const inputRef = useRef<HTMLInputElement>(null);
  const amount = String(value);
  const formatted = group(amount);

  function readDigits(raw: string) {
    const ungrouped = ungroup(raw);
    return /^\d*$/.test(ungrouped) && ungrouped.length <= maxDigits ? ungrouped : null;
  }

  function validationMessage(draft: string) {
    const numeric = Number(draft);
    if (draft && (!Number.isSafeInteger(numeric) || numeric < min || numeric > max)) {
      return 'مبلغ خارج از بازهٔ مجاز است.';
    }
    return '';
  }

  const error = validationMessage(amount);
  useLayoutEffect(() => {
    inputRef.current?.setCustomValidity(error);
  }, [error]);

  return <input
    {...props}
    ref={inputRef}
    type="text"
    inputMode="numeric"
    dir="ltr"
    value={formatted}
    onInputCapture={(event) => {
      // The admin form clears its inline error during the same input event.
      const input = event.currentTarget;
      input.setCustomValidity(validationMessage(readDigits(input.value) ?? amount));
    }}
    onChange={(event) => {
      const input = event.currentTarget;
      const raw = input.value;
      const ungrouped = readDigits(raw);
      if (ungrouped === null) return;

      const next = ungrouped.replace(/^0+(?=\d)/, '');
      const display = group(next);
      if (raw !== display) {
        const digitsBeforeCaret = ungroup(raw.slice(0, input.selectionStart ?? raw.length)).length;
        const digitsToLeft = digitsBeforeCaret - (ungrouped.length - next.length);
        let caret = 0;
        for (let count = 0; caret < display.length && count < digitsToLeft; caret++) {
          if (display[caret] !== '.') count++;
        }
        // Skip the restored separator so a second Delete reaches the next digit.
        if (next === amount && display[caret] === '.' && (event.nativeEvent as InputEvent).inputType === 'deleteContentForward') {
          caret++;
        }
        input.value = display;
        input.setSelectionRange(caret, caret);
      }
      if (next !== amount) onValueChange(next);
    }}
  />;
}
