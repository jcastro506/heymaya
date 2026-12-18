import artwork from "@/design/brand/folded-m.json";

const { mark, wordmark, colors } = artwork;
function Glyph({ reversed = false }: { reversed?: boolean }) {
  return (
    <>
      <path d={mark.body} fill={reversed ? colors.paper : colors.purple} />
      <path d={mark.corner} fill={reversed ? colors.peach : colors.coral} />
    </>
  );
}

/** A decorative mark. Put the accessible name on the enclosing link or heading. */
export function MayaMark({ reversed = false, size = 40 }: { reversed?: boolean; size?: number }) {
  return (
    <svg className="maya-mark" viewBox={mark.viewBox} width={size} height={size} aria-hidden="true">
      <Glyph reversed={reversed} />
    </svg>
  );
}

/** The folded m is the first letter of the name. All four letters are paths. */
export function MayaWordmark() {
  return (
    <svg className="maya-wordmark" viewBox={wordmark.viewBox} width="107" height="32" aria-hidden="true">
      <g transform={wordmark.mTransform}>
        <Glyph />
      </g>
      <g fill={colors.ink} fillRule="evenodd">
        {wordmark.letters.map(({ d, x }) => (
          <path key={x} d={d} transform={"translate(" + x + ")"} />
        ))}
      </g>
    </svg>
  );
}
