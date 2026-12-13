# Third-party notices

## prism-holo-pack

Portions of CardLab's opening experience are adapted from
[Lone3m-tech/prism-holo-pack](https://github.com/Lone3m-tech/prism-holo-pack),
Copyright (c) 2026 SimpleMkt, under the MIT License.

The fixed upstream revision is
`5a94862acf3c9dda65fcb928b57d31867312484f`.
The original `src/main.js`, `src/styles.css`, `src/sound.js`, and `LICENSE`
were fetched from that revision. Exact source URLs and SHA-256 hashes are in
[SOURCE_PROVENANCE.json](LICENSES/prism-holo-pack/SOURCE_PROVENANCE.json).
The upstream license, including its separate brand-assets notice, is retained
verbatim in [LICENSE](LICENSES/prism-holo-pack/LICENSE).

Adapted code:

- `src/lib/experience/spring.ts`: damped springs and bounded substep integration.
- `src/lib/experience/tear.ts`: a 96-segment steerable jagged tear and 8/12-slice
  hinged foil-strip curl, clipped body and exposed metallic tear edge.
- `src/lib/experience/TearRibbons.svelte` adapts the light-jet geometry to the
  moving torn edge. `FoilBurst.svelte` draws a short particle burst when the seal separates.
- `src/lib/experience/PackExperience.svelte`: the pointer-driven tear/relax/open
  sequence, idle pointer response, per-card reveal impulse and in-stage inspection, adapted
  for committed parent results and component cleanup.
- `src/lib/experience/layout.ts`: responsive card formation and the 1.22-second
  card orbit, without upstream generation, rarity or persistence behavior.
- `src/lib/experience/HoloCard.svelte` uses the damped spring for a reversible flip.
  Its rainbow, glare and clearcoat layers follow the printed foil masks. The basketball
  court engraving in `static/textures/cardlab-court-emboss.svg` is original vector art.
- `src/lib/experience/audio.ts`: filtered foil crackle, speed-controlled tearing,
  release tones and card landings in a gesture-activated audio controller.

No SimpleMkt wordmarks, stage/backdrop images, character assets, or other
`assets/brand/` material are included. CardLab's demo wrapper, generic preview back
and `static/textures/cardlab-prism-facets.svg` are original code/vector art.
The upstream pack probabilities, pity system and god-pack behavior are not
included. The experience receives an already committed opening and does not
select cards or persist results.

## Topps Chrome Basketball artwork

The local NBA room includes 14 original promotional fronts from the Topps Blaster and Hobby/Jumbo sales materials. Anthony Edwards #151 is the standard Base card. Thirteen images show other editions, including the landscape Helix SuperFractor. The manifests preserve the original JPEG hashes, captions and checklist identities. [Blaster sell sheet](https://www.blowoutcards.net/images/ss/25tpchrBKbls.pdf) · [Hobby/Jumbo sell sheet](https://www.blowoutcards.net/images/ss/25tpchrBK.pdf) · [Topps checklist](https://cdn.shopify.com/s/files/1/0662/9749/5709/files/2025-26_Topps_Chrome_Basketball_Checklist.pdf?v=1763392799)

Locally imported photographs retain a source and a review record for each card. Rights to the photography and the depicted artwork remain with their respective holders. The public build includes only images with documented public display rights.

The local Hobby wrapper uses product photographs from The Stadium and National Product Sales. The cropped front and rectified back share the same tear geometry. The public build uses CardLab’s demo wrapper. [Single-pack front](https://the-stadium-bc.myshopify.com/products/2025-26-topps-chrome-basketball-hobby-pack) · [Photographed front and reverse](https://www.ebay.com/itm/336574313538) · [Local asset provenance](docs/nba-hobby-wrapper.json)

Interactive lighting simulates the card finish. The NBA Hobby opening model and its assumptions are described in the [project README](README.md).

## Local segmentation and review

The player bundles @mediapipe/selfie_segmentation 0.1.1675465747 (Apache-2.0) with its browser runtime and model assets. [MediaPipe project](https://github.com/google-ai-edge/mediapipe) · [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

The optional offline review script uses OpenCV and [U²-Net](https://github.com/xuebinqin/U-2-Net) with the [rembg U2NetP weights](https://github.com/danielgatis/rembg/releases/tag/v0.0.0). This separate model stays outside the player bundle. Generated subject masks are review candidates associated with the local scans. They do not grant display rights to those scans.
