# Department portal artwork

Generated with the built-in image_gen tool. Assets: src/renderer/src/assets/portal/*.png.

## Final background adjustment (background-v2.png)

Edit this corporate portal background. Preserve the 16:9 canvas, dark midnight navy field, blue network nodes at the far edges, and Bangkok skyline along the bottom exactly. Change ONLY the globe and infinity ribbon composition: reduce the entire globe, ribbons, orbit lines and their glow to 58% of their current size, keep their aspect ratio unchanged. Place the resized composition fully inside x=67% to 91% of the canvas and y=10% to 30% of the canvas. Clear the original larger globe and replace its original area with seamless empty dark navy matching the center. The globe must no longer occupy the center right of the image, all area below y=32% and above the skyline should be dark empty navy. Keep sharp premium metallic gold and electric blue 3D detail on the smaller globe. Do not add text, UI, cards, frames or buttons.

## background

Use case: stylized-concept. Asset type: background for an internal corporate department portal. Create a wide 16:9 premium very dark midnight navy (#020f20) background. Tiny delicate blue glowing network nodes and connecting lines along the far left and right edges, subtle photographic Bangkok skyline with a gold Thai temple and illuminated cable bridge along the bottom 18% only. In the upper RIGHT quadrant a detailed 3D blue Earth wrapped in intertwined glossy metallic gold and electric blue infinity ribbons with thin orbital rings. Globe occupies x=68%-92%, y=10%-30%. The entire center and upper left must remain EMPTY deep navy to overlay real HTML text and cards. Subtle luxurious restrained cyan illumination. No words, no letters, no text, no UI, no frames, no buttons, no watermark. 1792x1024 landscape.

## accounting

Use case: stylized-concept. Asset type: single isolated department icon for a corporate portal. Create a navy calculator, upright silver financial report with blue bar chart, and three small stacks of gold coins. Premium photorealistic 3D studio render, polished metallic gold, silver and sapphire blue, cyan rim lighting. Place on a low circular dark navy plinth with thin glowing electric blue and gold rim rings. Front three-quarter view. Entire object and circular base visible, centered, fills 85% of square canvas with 7% margins. Transparent background with real alpha. No background scene, no people, no robot, no labels or words, no watermark. Rich precise realistic materials. 1024x1024.

## hr

Use case: stylized-concept. Asset type: single isolated department icon for a corporate portal. Create three abstract human bust figurines, a larger polished gold person centered in front and two smaller polished silver-blue people behind. Premium photorealistic 3D studio render, polished metallic gold, silver and sapphire blue, cyan rim lighting. Place on a low circular dark navy plinth with thin glowing electric blue and gold rim rings. Front three-quarter view. Entire object and circular base visible, centered, fills 85% of square canvas with 7% margins. Transparent background with real alpha. No background scene, no people, no robot, no labels or words, no watermark. Rich precise realistic materials. 1024x1024.

## it

Use case: stylized-concept. Asset type: single isolated department icon for a corporate portal. Create a premium dark square microprocessor with the exact letters IT on its front, silver trim and delicate blue circuit pins with a few gold terminals. Premium photorealistic 3D studio render, polished metallic gold, silver and sapphire blue, cyan rim lighting. Place on a low circular dark navy plinth with thin glowing electric blue and gold rim rings. Front three-quarter view. Entire object and circular base visible, centered, fills 85% of square canvas with 7% margins. Transparent background with real alpha. No background scene, no people, no robot, no labels or words except IT, no watermark. Rich precise realistic materials. 1024x1024.

## legal

Use case: stylized-concept. Asset type: single isolated department icon for a corporate portal. Create a classical elegant gold balance scale with two suspended gold pans, no other props. Premium photorealistic 3D studio render, polished metallic gold, silver and sapphire blue, cyan rim lighting. Place on a low circular dark navy plinth with thin glowing electric blue and gold rim rings. Front three-quarter view. Entire object and circular base visible, centered, fills 85% of square canvas with 7% margins. Transparent background with real alpha. No background scene, no people, no robot, no labels or words, no watermark. Rich precise realistic materials. 1024x1024.

## ma

Use case: stylized-concept. Asset type: single isolated department icon for a corporate portal. Create three sleek blue glass skyscrapers, with curved gold and electric blue circular arrows around the buildings. Premium photorealistic 3D studio render, polished metallic gold, silver and sapphire blue, cyan rim lighting. Place on a low circular dark navy plinth with thin glowing electric blue and gold rim rings. Front three-quarter view. Entire object and circular base visible, centered, fills 85% of square canvas with 7% margins. Transparent background with real alpha. No background scene, no people, no robot, no labels or words, no watermark. Rich precise realistic materials. 1024x1024.

## program-reset-email-password

User-supplied artwork, 15 October 2026: `ChatGPT Image Oct 15, 2026, 04_31_19 PM.png`.
The original transparent PNG is preserved as `portal/program-reset-email-password.png`.
`make-portal-art.py` encodes it for the Reset email password card, shortcuts and page heading.
No generation prompt; replace the master only with a new user-supplied image.

## button-plate

Not generated here. It is the customer's own neon button set — the *blank* from
it, `TCF-Connect-NEXT-Blank.png`, the plate with no word rendered on it. There
is no prompt to re-run: replacing it means a new file from the customer.

Two things were done to it before it was saved here, and both matter:

  - **It was cropped to the plate.** The delivered PNG is 1013x250 with the
    plate floating inside it; this one is the 960x212 that the plate actually
    occupies. `BackButton.css` uses the file as a nine-slice, and border-image
    measures its slices inward from the file's edges — empty pixels around the
    artwork push every slice off the shape.
  - **The word was left off on purpose.** The set also ships labelled plates
    (BACK, NEXT, OK …), and the labels are baked in at one size. TCF Connect's
    back button says wherever it goes back to — "TCF Connect", "HR", "Reports" —
    so the app draws the label and the arrow itself, in the lettering of
    `TCF-Connect-BACK-Labeled.png`: Arial Bold, white, lit from behind.


## program-network-monitor — 3 November 2026

Built-in imagegen, transparent_background=true. Style references only: program-new-employee-computers.png and program-configuration-reminders.png. No CLI fallback.

Final asset: C:/Users/sakna/Desktop/autoEmail/app/src/renderer/src/assets/portal/program-network-monitor.png

Verified PNG: 1254 × 1254 RGBA, alpha range 0–255. Original generated image was copied without pixel editing.

Final prompt:

Use case: stylized-concept. Asset type: one square transparent PNG program entrance illustration for the TCF Connect Network Monitor module. The two supplied images are STYLE REFERENCES ONLY, not edit targets. Match their simple bold, friendly front-facing silhouette, thick rounded shapes, smooth very subtle dimensional blue shading, bright saturated royal/electric blue, pure white and warm yellow-gold accents. Create a desktop monitor with a thick rounded blue frame and stand, a white screen showing a bold gold network heartbeat line, with three simple connected blue/white rounded network nodes arranged just below the screen. The silhouette must read clearly at 100 pixels like the supplied program illustrations. Large clean central motif filling about 82% of the square canvas, balanced spacing, crisp edges and modest shading consistent with the references. Actual transparent background with alpha; no square tile or surrounding plaque. No text, letters, numerals, logos or watermark. No red, no green, no neon cyberpunk glow, no dark navy metal, no thin line-art or wireframe style. This must look like another member of the same blue/white/gold program icon family as the references.
