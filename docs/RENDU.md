# Rendu voxel (cube art)

Deux styles, choisis dans `PixelRenderer` : **`cube`** (par défaut, à la demande de Maitre) dessine des cubes nets en pleine résolution, avec un contour fin seulement autour des objets (silhouette, changement de couleur), jamais entre les cubes d'un même objet ; **`pixel`** rend en basse résolution puis agrandit sans lissage (pixel art).

Chaîne choisie (voir GDD §15-16) : tout est **généré par du code TypeScript**, aucun fichier image à dessiner.

1. `src/render/voxel.ts` : `VoxelGrid` (grille dense, couleurs 0xRRGGBB) et `buildGeometry`, qui ne garde que les faces visibles et cuit l'ombrage dans les couleurs de sommets (haut clair, gauche moyen, droite sombre).
2. `src/render/models/` : modèles procéduraux. Intérieur de magasin (`floor.ts`, mise en page par catégorie + décor par pays, montré dans les fiches), bâtiments et décors au sol (`city.ts`), avions à partir de `PlaneModel.shape` (`plane.ts`). Même graine, même modèle.
3. `src/render/palette.ts` : palettes des pays (`src/core/data/countries.ts`), mélanges, PRNG.
4. `src/render/pixelRenderer.ts` : caméra orthographique iso. Style `cube` : atlas de contours (16 masques) choisi face par face par `faceEdgeMask` (voxel.ts), `pixelsPerVoxel` = pixels CSS par cube (10 par défaut). Style `pixel` : basse résolution (`pixelScale`), caméra calée sur la grille de pixels pour éviter le scintillement au scroll.
5. `src/render/meshes.ts` : passe d'une grille à un objet three.js. `src/ui/cityView.ts` : la scène de l'aéroport (terrain, bâtiments, passagers, avions, caméra, toucher).

## Aperçu

`npm run dev` puis ouvrir `/?demo=1` : un aéroport avancé et décoré. `/preview.html?scene=vips` et `?scene=icon` montrent les VIP et l'icône.

## Ajouter du contenu

- Nouvelle catégorie de magasin : une entrée dans `CATEGORY_LAYOUTS` (`floor.ts`).
- Nouveau pays : une entrée dans `COUNTRY_DECOR` ; la palette vient des données.
- Une pièce faite à la main : MagicaVoxel (.vox) via `VOXLoader` de three.js, puis copie dans une `VoxelGrid`.
- Nouveau décor ou bâtiment : sa fiche dans `src/core/city.ts` (ou `data/decor.ts` pour un pays), son modèle dans `models/city.ts`.
- Nouvel avion : une ligne dans `src/core/data/planes.ts` ; `shape.form` choisit la silhouette (biplan, delta, ballon, hydravion).
- Vérifier visuellement : `npm run screens` (Chromium lancé avec `--use-angle=swiftshader`).

## VIP

`src/render/models/vip.ts` : figurines « chibi » (grosse tête, petit corps) décrites par un `VipLook` (peau, coiffure, chapeau, détails du visage, tenue, cape, accessoire). Chaque VIP de `src/core/data/vips.ts` est un **clin d'œil parodique** à une figure connue (champ `nod`) : nom détourné, silhouette et accessoire signature, jamais de nom réel ni de copie d'un personnage protégé. Aperçu : `/preview.html?scene=vips` (ou `&vips=rockeur,diva`).

Les couleurs sont écrites en sRGB et converties en linéaire à la cuisson (`srgbToLinear`), sinon le rendu paraît délavé.

## Aéroport vivant

- `models/scenery.ts` donne le thème de la végétation et du ciel ; les couleurs du sol, les obstacles et les alentours viennent du terrain choisi (`models/city.ts`).
- `CityView` ne reconstruit que ce qui a changé, anime les passagers dans les couloirs, et fait rouler, décoller et atterrir les avions quand un vol part ou revient dans `GameState`. La lumière suit l'heure du téléphone.
