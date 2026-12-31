import { isLegacyPackLine, variantLabel } from '@/lib/cart';
import { grams, money, type LegacyPackPart, type OrderLine } from '@/lib/types';

export function PackContents({ parts = [], pieceCount }: { parts?: LegacyPackPart[]; pieceCount?: number }) {
  if (!parts.length && pieceCount === undefined) return null;
  return <div className="pack-contents">
    {pieceCount !== undefined && <strong>{money(pieceCount)} قطعه در بسته</strong>}
    {parts.length > 0 && <ul aria-label="ترکیب بسته">
      {parts.map(({ color, size, quantity }, index) => <li key={`${color || ''}-${size || ''}-${index}`}>
        <span>{[color, size && <bdi key="size">{size}</bdi>].filter(Boolean).map((part, i) => <span key={i}>{i > 0 ? ' / ' : ''}{part}</span>)}</span>
        {quantity !== undefined && <span>{money(quantity)} عدد</span>}
      </li>)}
    </ul>}
  </div>;
}

export function LineContents({ line }: { line: OrderLine }) {
  if (isLegacyPackLine(line)) {
    if (line.pack_id) return <>
      <span>{money(line.quantity)} بسته{line.piece_count !== undefined ? `، مجموعاً ${money(line.quantity * line.piece_count)} قطعه` : ''}</span>
      <PackContents parts={line.parts} pieceCount={line.piece_count} />
    </>;
    const detail = [line.color, line.size, line.weight_mg ? `${grams(line.weight_mg)} گرم` : '', line.karat ? `${money(line.karat)} عیار` : ''].filter(Boolean).join(' · ');
    return <span>{detail || 'سفارش تاریخی'}{line.quantity ? ` · ${money(line.quantity)} عدد` : ''}</span>;
  }
  return <span>{variantLabel(line)} · {money(line.quantity)} عدد</span>;
}
