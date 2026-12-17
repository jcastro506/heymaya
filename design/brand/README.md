# Maya’s folded m

Open [the identity sheet](index.html) locally to inspect the actual app icons, contact portrait, 16px adaptive favicon and social card. Open [the comparison](concepts/index.html) to review the original folded m, splice and wren studies. The comparison preserves the design exploration separately from the production source.

The folded m is the opening letter of the wordmark. Use it alone for the phone contact, app icon, tab and small widget. Keep the diagonal open in monochrome. For a lockup, use the full wordmark without another symbol in front. All four letters and the coral corner are original vector paths. The symbol needs no font file.

## Source and outputs

[folded-m.json](folded-m.json) contains the editable geometry and colors. The React components in `app/landing/Identity.tsx` read it directly. Edit the JSON and regenerate rather than hand-editing individual PNGs, SVGs, the native path or the icon manifest.

```sh
npm ci
node design/brand/render.mjs --write
node design/brand/render.mjs
```

The renderer uses the lockfile’s existing Sharp package and no network. Running without arguments checks generated files byte for byte. Keep the two symbol paths in the absolute SVG commands supported by the native generator. The standalone masters are in [masters](masters/).

| Surface | Asset |
| --- | --- |
| Website | Original letter paths, light and dark wordmark SVGs, adaptive tab SVG, ICO containing 16, 32, 48 and 64px PNGs and a 180px touch icon |
| iPhone | Three opaque 1024px square images in the AppIcon asset set. iOS applies the final mask and color to the grayscale tint source. |
| App and widget | The generated `MayaMark` SwiftUI path. The existing shared `FlowerMark.swift` project reference and type alias keep both targets and legacy call sites working. |
| Messages | [Contact portrait](masters/contact.png) with room for a circular crop. Rendering this file does not change a live phone line or contact card. |
| Link previews | The real website layout and original coffee illustration in `app/opengraph-image.png`. Regenerate separately with [the website rehearsal](../../docs/beta/WEBSITE.md#assets-and-evidence). |

After any identity change, run the renderer check, `npx vitest run app/landing/__tests__/identity.test.ts`, and the website and iOS build checks. Review the identity sheet at small sizes against both system appearances. The sheet illustrates masks on local files. A real Home Screen, tinted widget and provider-managed profile still need device checks.
