# Spatial Fly Metabolic Atlas (sFMA)

**Associated manuscript:** Moon, S.J., Huang, K., Blum, J.L.E., New, C., Park, Y., Chen, Y., Nishida, H., Pister, V., Nahid, M.A., Hu, Y., Tennessen, J., Fraenkel, E., Asara, J.M., Davidson, S.M., and Perrimon, N. (2026). Spatial isotope tracing maps compartmentalized nutrient use across the adult fruit fly. _bioRxiv_. https://doi.org/10.64898/2026.10.06.757091

**Portal:** https://sunjjmoon.github.io/spatial-fly-metabolic-atlas/ (under construction)

sFMA is the interactive web portal for the spatial metabolic atlas of the adult fruit fly. Fly-Iso-Imaging combines whole-animal MALDI mass-spectrometry imaging, stable-isotope tracing and flux modeling to map nutrient use and metabolic activity across the tissues of the adult fruit fly, preserving spatial context. This repository contains the files of the portal, which currently shows a selection of the flies, tracers and metabolites; additional data and views will be added.

## Contents of the portal
* **Spatial Metabolomics:** Enriched metabolites of each annotated tissue, and the distribution of individual metabolites across all flies.
* **Spatial Labeling:** Labeling of metabolites mapped onto spatial coordinates, and tissue-level comparisons of downstream metabolite labeling in flies fed with <sup>13</sup>C- and <sup>15</sup>N-labeled nutrients.
* **Spatial Flux:** Metabolic fluxes inferred pixel by pixel from glucose tracing: flux maps, comparisons between tissues, and model fit.
* **Single-Fly Explorer:** Relative metabolite abundances and distributions of individual flies.
* **Nutrient Contribution:** Nutrient contribution to TCA cycle metabolites and glutamate, with estimated direct fractional contribution and interconversion of nutrients in hemolymph.
* **Resources:** Related databases and tools.

## Repository structure
* `*.html`: the pages of the portal.
* `assets/`: JavaScript and style sheet (plots are drawn with Plotly).
* `data/`: the JSON files read by the pages, in one folder per tab (`analysis`, `explore`, `flux`, `labeling`, `nutrient`).

## Running the site locally
The site is static (HTML, JavaScript and JSON), with no build step. Because the pages load their data with `fetch`, serve the folder with a local web server instead of opening the files directly:
```bash
python3 -m http.server 8000
```
Then open http://localhost:8000. An internet connection is needed to load the Plotly library.

## Related code
Scripts for the spatial <sup>13</sup>C-metabolic flux analysis shown in the Spatial Flux tab: https://github.com/sunjjmoon/sr13CMFA_Fly

## Contact
For questions, bug reports and feedback, please contact sunjin_moon@hms.harvard.edu

## Contributors
* Sun Jin Moon ([@sunjjmoon](https://github.com/sunjjmoon))

## Acknowledgement
If you use this portal or its data, please cite the associated manuscript above.

## License
Released under the MIT License (see `LICENSE`).
