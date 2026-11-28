# MIDI List Editor

**English** · [Français](#français) · [github.com/denisb3142/midi-list-editor](https://github.com/denisb3142/midi-list-editor)

A LUNA Add On that lists and edits the MIDI events of the selected region, in the style of
the Event List in Logic Pro 9: notes, Control (CC), Pitch Bend, Aftertouch, Poly Aftertouch
and Program changes, sorted by position, edited in place. Every edit, of one row or many, is
one undo step in LUNA (Cmd+Z).

Requires LUNA 3.1.2 or later. Opens in the browser panel beside the Timeline, or in its own
window.

## Features

- **The list follows LUNA.** Click a MIDI region in the Timeline and its events appear. Edits
  made in LUNA show up at once.
- **Edit in place.** Double-click or press Enter to type a value. Or drag a value up or down,
  or use the ↑/↓ arrows. Shift moves in larger steps, Option in finer ones. With several rows
  selected, the edit applies to all of them.
- **Columns**
  - Position.
  - Status.
  - Ch.
  - Num: the note, or the CC by its standard name (Modulation, Volume, Sustain…).
  - Val: velocity or value. Pitch Bend shows as one value from -8192 to +8191, 0 being the
    centre.
  - Length, or End (the note's end position, as in Logic).
- **Display**: "Bar Beat 1/16 Tick" (`2 1 2 228`) or "Bar Beat Tick" (`2 1 468`).
- **Division and Snap**
  - The step for arrows and drags uses exactly LUNA's GRID values (Bar, Beat, 1/2 … 1/64),
    with Dotted and Triplet.
  - "Follow LUNA" uses LUNA's own GRID and SNAP.
  - Snap off moves values one tick at a time.
- **Create events** with the **+** button, at the playhead position:
  - **Note**: C3, velocity 100, 1/16 long.
  - **Control**: choose the CC in a submenu (the region's CCs first) or type any number.
    Sustain, Sostenuto and Soft Pedal start at 127, Pan at 64, Volume at 100, any other CC
    at 0.
  - **Pitch Bend**: 0.
  - **Aftertouch**: 64.
  - **Program**: 0.
- **Copy, paste, duplicate**: Cmd+C, Cmd+V (pastes at the playhead, keeping the spacing),
  Cmd+D (duplicates just after the selection).
- **Filters**
  - One button per event type.
  - **More filters**: CC number, MIDI channel, note range, Val range, and "Locators only".
    The filters combine.
  - "Select filtered" selects every row shown. "Reset" clears More filters.
- **Selection synced with LUNA's piano roll**, both ways (it can be turned off).
- **Playhead line** between the rows. **Catch** scrolls the list to keep the line in view.
  Scrolling or editing pauses it until you click Catch again.
- A faint **velocity bar** behind each note's velocity.
- **Columns** can be resized from the header edge; double-click the edge to fit.
- Your choices (display, filters, column widths…) are remembered.
- **Light on memory**: closing the panel or the window unloads the Add On completely, so it
  frees all its memory. While its page is hidden without being closed, it pauses: it
  disconnects from LUNA and comes back with the same selection when shown again.

## Keyboard and mouse

| Key | Action |
|---|---|
| Click · Shift+click · Cmd+click | Select a row · a range · add or remove a row |
| Cmd+A | Select every row shown |
| Double-click, Enter | Edit the cell (every selected row) |
| Tab · Shift+Tab | While typing: confirm and go to the next · previous value |
| Esc | Cancel typing · clear the selection |
| ↑ ↓ | Change the value (Shift: larger step, Option: one tick or one unit) |
| ← → | Previous · next column |
| Page Up · Page Down | Previous · next row (Shift extends the selection) |
| Drag a value up or down | Change it (Shift: larger, Option: finer) |
| Cmd+C · Cmd+V · Cmd+D | Copy · paste at the playhead · duplicate |
| Delete, Backspace | Delete the selected rows |
| Cmd+Z · Cmd+Shift+Z | Undo · redo in LUNA |

## Known limits

These come from what LUNA and its SDK let an Add On do (LUNA 3.1.2, SDK 3.1.2):

- **The number and channel of a CC, and the channel of other events, cannot be changed after
  creation.** For events, only Position and Val can be edited. To change a CC's number,
  create a new event with the right number and delete the old one.
- An **Aftertouch, Program or Pitch Bend** that shares its exact position with another of the
  same type cannot have its value changed, and cannot be deleted. LUNA can only reach one of
  them, without saying which.
- **Poly Aftertouch** and **SysEx** events cannot be deleted. **SysEx** cannot be created,
  copied or edited, only moved.
- Pitch Bend values and Aftertouch or Program values are written when you release a drag. LUNA
  does not follow them live during the drag.
- A note without a note-off can only have its velocity changed.
- Reinstalling or updating the Add On resets its remembered settings: LUNA gives each install
  fresh storage.
- Tested on macOS. Not yet tested on Windows.

Found a bug or a limit not listed here? Open an
[issue](https://github.com/denisb3142/midi-list-editor/issues).

## Installation

**From the LUNA Showcase**: open LUNA's Add Ons showcase, find MIDI List Editor and click
Install.

**From GitHub**: in LUNA's Add Ons showcase, import `https://github.com/denisb3142/midi-list-editor`:
LUNA installs the `.lunaaddon` file of the latest release. You can also download that file
from the [releases](https://github.com/denisb3142/midi-list-editor/releases) page and open it with LUNA.

Then open it from LUNA's **Add Ons** menu, under **Browsers**. You can also open it as a
window.

## Development

The Add On is plain HTML and JavaScript with no build step. It is made of `manifest.json`,
`index.html`, `logic.js` (logic, no DOM) and `main.js` (the page). It uses the LUNA Builder
SDK through its bundled script, `vendor/luna.global.js`.

```sh
npm install
npm test        # runs against the SDK's simulated engine; LUNA is not needed
```

To try changes in LUNA, link or copy this folder into LUNA's Add Ons folder:
`/Library/Application Support/Universal Audio/LUNA/Add Ons` on macOS. With the LUNA Builder
SDK, run `ua-builder install`.

## License

MIT, see [LICENSE](LICENSE). `vendor/luna.global.js` is the LUNA Builder SDK by Universal
Audio, Inc., under the Apache License 2.0 (see `vendor/`).

Logic Pro is a trademark of Apple Inc. LUNA is a trademark of Universal Audio, Inc. This
project is not affiliated with either company.

---

## Français

Un Add On pour LUNA qui affiche et modifie les événements MIDI de la région sélectionnée, à la
manière de l'Event List de Logic Pro 9. Il liste les notes, Control (CC), Pitch Bend,
Aftertouch, Poly Aftertouch et Program, triés par position et modifiables sur place. Chaque
modification, d'une ligne ou de plusieurs, fait une seule entrée d'annulation dans LUNA
(Cmd+Z).

Nécessite LUNA 3.1.2 ou plus récent. S'ouvre dans le panneau à côté de la Timeline, ou dans
sa propre fenêtre.

## Fonctions

- **La liste suit LUNA.** Cliquez une région MIDI dans la Timeline et ses événements
  s'affichent. Les modifications faites dans LUNA apparaissent aussitôt.
- **Modification sur place.** Double-cliquez ou appuyez sur Entrée pour taper une valeur. Vous
  pouvez aussi glisser une valeur vers le haut ou le bas, ou utiliser les flèches ↑/↓. Shift
  fait des pas plus grands, Option des pas plus fins. Avec plusieurs lignes sélectionnées, la
  modification s'applique à toutes.
- **Colonnes**
  - Position.
  - Status.
  - Ch.
  - Num : la note, ou le CC sous son nom standard (Modulation, Volume, Sustain…).
  - Val : vélocité ou valeur. Le Pitch Bend s'affiche en une seule valeur de -8192 à +8191,
    0 étant le centre.
  - Length, ou End (la position de fin de la note, comme dans Logic).
- **Affichage** : « Bar Beat 1/16 Tick » (`2 1 2 228`) ou « Bar Beat Tick » (`2 1 468`).
- **Division et Snap**
  - Le pas des flèches et des glissements reprend exactement les valeurs du GRID de LUNA
    (Bar, Beat, 1/2 … 1/64), avec Dotted et Triplet.
  - « Follow LUNA » suit le GRID et le SNAP de LUNA.
  - Snap off déplace les valeurs tick par tick.
- **Création d'événements** avec le bouton **+**, à la position du playhead :
  - **Note** : C3, vélocité 100, durée 1/16.
  - **Control** : choix du CC dans un sous-menu (ceux de la région en tête), ou numéro
    libre. Sustain, Sostenuto et Soft Pedal démarrent à 127, Pan à 64, Volume à 100, tous
    les autres CC à 0.
  - **Pitch Bend** : 0.
  - **Aftertouch** : 64.
  - **Program** : 0.
- **Copier, coller, dupliquer** : Cmd+C, Cmd+V (colle à la position du playhead en gardant
  les écarts entre lignes), Cmd+D (duplique juste après la sélection).
- **Filtres**
  - Un bouton par type d'événement.
  - **More filters** : numéro de CC, canal MIDI, plage de notes, plage de valeurs Val, et
    « Locators only ». Les filtres se combinent.
  - « Select filtered » sélectionne toutes les lignes affichées. « Reset » efface More
    filters.
- **Sélection synchronisée avec le piano roll de LUNA**, dans les deux sens (désactivable).
- **Ligne du playhead** entre les lignes. **Catch** fait défiler la liste pour garder la
  ligne visible. Un défilement ou une modification le met en pause jusqu'à ce que vous
  cliquiez de nouveau sur Catch.
- Une **barre de vélocité** discrète derrière la vélocité de chaque note.
- **Colonnes** redimensionnables par le bord de leur en-tête ; un double-clic sur le bord
  ajuste la largeur au contenu.
- Vos choix (affichage, filtres, largeurs…) sont mémorisés.
- **Économe en mémoire** : fermer le panneau ou la fenêtre décharge complètement l'Add On,
  qui libère alors toute sa mémoire. Tant que sa page est cachée sans être fermée, il se met
  en pause : il se déconnecte de LUNA et reprend avec la même sélection quand il réapparaît.

## Clavier et souris

| Touche | Action |
|---|---|
| Clic · Shift+clic · Cmd+clic | Sélectionner une ligne · une plage · ajouter ou retirer une ligne |
| Cmd+A | Sélectionner toutes les lignes affichées |
| Double-clic, Entrée | Modifier la cellule (toutes les lignes sélectionnées) |
| Tab · Shift+Tab | Pendant la saisie : valider et passer à la valeur suivante · précédente |
| Échap | Annuler la saisie · vider la sélection |
| ↑ ↓ | Changer la valeur (Shift : pas plus grand, Option : un tick ou une unité) |
| ← → | Colonne précédente · suivante |
| Page Up · Page Down | Ligne précédente · suivante (Shift étend la sélection) |
| Glisser une valeur vers le haut ou le bas | La changer (Shift : plus vite, Option : plus fin) |
| Cmd+C · Cmd+V · Cmd+D | Copier · coller au playhead · dupliquer |
| Suppr, Retour arrière | Supprimer les lignes sélectionnées |
| Cmd+Z · Cmd+Shift+Z | Annuler · rétablir dans LUNA |

## Limites connues

Elles viennent de ce que LUNA et son SDK permettent à un Add On (LUNA 3.1.2, SDK 3.1.2) :

- **Le numéro et le canal d'un CC, et le canal des autres événements, ne sont pas modifiables
  après création.** Pour les événements, seules la Position et la valeur Val sont
  modifiables. Pour changer le numéro d'un CC, créez un nouvel événement avec le bon numéro
  et supprimez l'ancien.
- Un **Aftertouch, Program ou Pitch Bend** qui partage exactement sa position avec un autre du
  même type ne peut être ni modifié (sa valeur) ni supprimé. LUNA ne peut en atteindre qu'un
  seul, sans dire lequel.
- Les événements **Poly Aftertouch** et **SysEx** ne peuvent pas être supprimés. Un **SysEx**
  ne peut être ni créé, ni copié, ni modifié, seulement déplacé.
- Les valeurs de Pitch Bend, d'Aftertouch et de Program sont écrites au relâchement d'un
  glissement. LUNA ne les suit pas en direct pendant le glissement.
- Une note sans note-off ne peut changer que de vélocité.
- Réinstaller ou mettre à jour l'Add On remet à zéro ses réglages mémorisés : LUNA donne un
  stockage neuf à chaque installation.
- Testé sur macOS. Pas encore testé sur Windows.

Un bug, ou une limite qui manque ici ? Ouvrez une
[issue](https://github.com/denisb3142/midi-list-editor/issues).

## Installation

**Depuis le Showcase de LUNA** : ouvrez le Showcase des Add Ons dans LUNA, trouvez MIDI List
Editor et cliquez sur Install.

**Depuis GitHub** : dans le Showcase des Add Ons de LUNA, importez
`https://github.com/denisb3142/midi-list-editor` : LUNA installe le fichier `.lunaaddon` de la dernière release. Vous pouvez aussi
télécharger ce fichier depuis la page des [releases](https://github.com/denisb3142/midi-list-editor/releases) et l'ouvrir avec LUNA.

Ouvrez-le ensuite depuis le menu **Add Ons** de LUNA, rubrique **Browsers**. Vous pouvez aussi
l'ouvrir en fenêtre.

## Développement

L'Add On est en HTML et JavaScript simples, sans étape de compilation. Il se compose de
`manifest.json`, `index.html`, `logic.js` (la logique, sans DOM) et `main.js` (la page). Il
utilise le LUNA Builder SDK par son script groupé, `vendor/luna.global.js`.

```sh
npm install
npm test        # tourne sur le moteur simulé du SDK ; LUNA n'est pas nécessaire
```

Pour essayer vos changements dans LUNA, liez ou copiez ce dossier dans le dossier Add Ons de
LUNA : `/Library/Application Support/Universal Audio/LUNA/Add Ons` sur macOS. Avec le LUNA
Builder SDK, lancez `ua-builder install`.

## Licence

MIT, voir [LICENSE](LICENSE). `vendor/luna.global.js` est le LUNA Builder SDK d'Universal
Audio, Inc., sous licence Apache 2.0 (voir `vendor/`).

Logic Pro est une marque d'Apple Inc. LUNA est une marque d'Universal Audio, Inc. Ce projet
n'est affilié à aucune de ces deux sociétés.
