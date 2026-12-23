# ryanjvig.github.io

Personal site for Ryan Vig, served by GitHub Pages at <https://ryanjvig.github.io>. Plain HTML and CSS with no build step, apart from the Newton fractal visualizer (see below).

- `index.html`: home page and project list
- `assets/css/site.css`: shared styles for the site pages
- `medimorph.html`, `medimorphprivacypolicy.html`: MediMorph support page and privacy policy. **The App Store listing links to these URLs, so don't rename them.**
- `fractal.html`, `fractalusage.html`: Newton fractal visualizer and its guide
- `newtongraph.html`, `newtongraphgalois.html`, `newtonreport.pdf`: more Newton's method work
- `crossslash.html`: browser game, not linked from the site but still reachable directly

## Newton fractal visualizer

`fractal.html` loads one bundle, `newtonfractal/dist/app.js`, which runs both the page and its render workers. The TypeScript source is in `newtonfractal/src`:

- `core/`: expression parser, generated iteration kernels, root matching, view geometry
- `render/`: worker pool, coloring, fractal dimension
- `app/`: settings and validation, canvas, gestures, page wiring

GitHub Pages serves this branch as is, so the bundle is committed too: run `npm run build` after changing the source. CI fails if the two don't match.

```sh
npm ci
npm run typecheck
npm test                                    # unit tests
npx playwright install chromium webkit      # once
npm run test:e2e                            # browser tests
npm run build
```

## Adding a project

Copy one `<li class="project">` block in `index.html`. For a new solver on `*.solver.gg`, copy the Euchre entry, keep the `solver.gg` kind label, and point it at the new subdomain.
