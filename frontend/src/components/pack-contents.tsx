import { isPackLine, isUnitLine } from '@/lib/cart';
import { grams, money, type CartLine, type PackPart } from '@/lib/types';

export function PackContents({ parts, pieceCount }: { parts: PackPart[]; pieceCount?: number }) {
  if (!parts.length && pieceCount === undefined) return null;
  return (
    <div className="pack-contents">
      <strong>{pieceCount === undefined ? 'ترکیب پک' : `${money(pieceCount)} قطعه در هر پک`}</strong>
      {parts.length > 0 && (
        <ul aria-label="ترکیب پک">
          {parts.map(({ color, size, quantity }) => (
            <li key={JSON.stringify([color, size])}>
              <span>{color}{color && size && ' / '}{size && <bdi>{size}</bdi>}</span>
              {quantity !== undefined && <span>{money(quantity)} عدد</span>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function LineContents({ line }: { line: CartLine }) {
  if (isUnitLine(line)) {
    return <span>{money(line.quantity)} قطعه · {grams(line.weight_mg)} گرم هر قطعه · {money(line.karat)} عیار{line.size && ` · ${line.size}`}</span>;
  }
  if (!isPackLine(line)) {
    return <span>{line.color} / <bdi>{line.size}</bdi> / {money(line.quantity)} عدد</span>;
  }
  return (
    <>
      <span>
        {money(line.quantity)} پک
        {line.piece_count !== undefined && `، مجموعاً ${money(line.quantity * line.piece_count)} قطعه`}
      </span>
      <PackContents parts={line.parts} pieceCount={line.piece_count} />
    </>
  );
}
