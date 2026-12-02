import field from '@renderer/assets/portal/background-v3.webp'
import './GlobeBackdrop.css'

/**
 * The field behind every screen after sign-in.
 *
 * It is the customer's own artwork, drawn full-bleed: neon blue light and a
 * particle web down the left, gold streaks and a wireframe globe on the right.
 * The sign-in screen is not one of these screens — it stands on its own
 * photograph, and `App.tsx` returns it before this is ever rendered.
 *
 * What used to be here was `CircuitField`, an SVG of sparse perimeter traces.
 * Its viewBox was `0 0 1672 941` — this picture's own pixel size, because the
 * traces had been hand-copied off it while the picture itself was not in the
 * bundle. The picture is now, so the copy of it is gone.
 *
 * The artwork is translucent throughout (see `make-portal-art.py`), which is
 * why `--portal-backdrop` beneath it is not redundant: the navy is what shows
 * through the dark of the picture, and what fills the window for the frame
 * before the image has decoded.
 */
export function GlobeBackdrop(): React.JSX.Element {
  return <div className="globe-backdrop" aria-hidden="true">
    <img className="globe-backdrop__field" src={field} alt="" draggable={false} />
  </div>
}
