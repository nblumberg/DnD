# The Astronomer's Throne

A client-side-only page for the Astronomer's Throne puzzle in *Hearts and Minds*. The players move a
telescope across a clouded starfield and have to aim it at the constellations in the order the riddle
gives (Crown, Heart, Chalice, Hunter, Harp, Bear, Heart). Each correct aim lights a carving and a glowing
line on the throne display under the sky. A wrong constellation clears it. The page has no server and no
build step.

## Handing out links (knowledge level)

How well a character knows the stars is chosen by a `?sky=` code in the link. Roll the skill check
outside the app, then give the player the link that matches the result. The page itself has no switch.

| Knowledge level | Add to the page address |
|---|---|
| Just stars | nothing (the default) |
| Stars and constellation lines | `?sky=Arr67mZErDvW` |
| Lines and pictures (carved engravings) | `?sky=cbFjL2_IsmPN` |

For example, on GitHub Pages: `https://nblumberg.github.io/DnD/astronomers_throne/?sky=Arr67mZErDvW`
(use your own Pages address). The plain address, with no code, or an unrecognised code, gives "Just stars".

The page source holds only the SHA-256 hashes of these codes (`LEVEL_HASHES` in `script.js`), so someone
who opens the page directly can't read a code out of it. This keeps players out of each other's levels.
It is not real security: the codes are in this file, and anyone with a link can share it.

### Changing the codes

Generate a new code and its hash, then replace the matching entry (`lines` or `art`) in `LEVEL_HASHES` in
`script.js` and the table above:

```sh
code=$(python3 -c "import secrets; print(secrets.token_urlsafe(9))")
echo "$code"
printf %s "$code" | shasum -a 256
```

## Running it

Open `index.html` through any static web server, for example `python3 -m http.server` from the repo root
and then `http://localhost:8000/astronomers_throne/`. It is published with the rest of the `gh-pages`
branch.

## Artwork

All in `images/`:

- `scene.webp`: page background.
- `sky-nebula.webp`: the nebula behind the stars.
- `starfield-stars.svg`, `starfield-lines.svg`, `starfield-art.svg`: transparent overlays traced from the
  constellation artwork (stars only; plus the bright lines; plus the engravings from the carvings).
- `carvings.webp`: the carved throne face. It fills the telescope's blackness and is the throne display.
- `rune-*.webp`: a glowing copy of each engraving, shown when its rune is lit.

The artwork is 1700 x 2200. The constellation centres, the bright star each line runs to, and the glow
image positions are in `script.js` (`CONSTELLATIONS`, `NODES`, `RUNE_BOXES`). Replacing the pictures with
new art of the same size and layout means only those numbers might need adjusting. The full-size originals
are in `campaign/Hearts and Minds/images/`.
