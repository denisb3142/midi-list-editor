# MIDI List Editor

**English** · [Français](#français) · [github.com/denisb3142/midi-list-editor](https://github.com/denisb3142/midi-list-editor)

A LUNA Add On that lists and edits the MIDI events of the selected region, in the style of
the Event List in Logic Pro 9: notes, Control (CC), Pitch Bend, Aftertouch, Poly Aftertouch
and Program changes, sorted by position, edited in place. Every edit, of one row or many, is
one undo step in LUNA (Cmd+Z).

Requires LUNA 3.1.3 or later (version 1.0.2 runs on LUNA 3.1.2). Opens in the browser panel
beside the Timeline, or in its own window.

![MIDI List Editor 1.1.0: the compact filter bar with the CC shortcuts, Mod and Expr on, over notes, Modulation and Expression events; at the top right, the loudspeaker turns note audition on or off and the "?" shows the help](screenshot.png)

## What's new in 1.1.1

- **Fixed: editing could stall and leave duplicate notes.** When two notes of the same pitch
  overlapped, changing one (pitch, position, length or channel, by typing, dragging or Step Input)
  stopped for 4 seconds with "LUNA refused the edit", could add a copy of the note instead of
  replacing it, and deleting it could fail. Each note is now changed or deleted correctly.

## What's new in 1.1.0

**Note audition**

- Selecting a note in the list plays it through the track's instrument (short preview), handy
  to find the right drum sample.
- Changing a note's pitch or velocity plays it right away with the new value.
- A small speaker button turns audition on or off; your choice is remembered.
- No audition during playback or recording; nothing is written to the region.
- Velocity bars are now colored by value, from blue (soft) to red (loud).
- The Advance option is now called Step Input.
- Fixed in Step Input: when you played quickly, a note could replace the one you had just corrected,
  or be skipped. Now every note you play goes to the next note in the list, in order.
- Includes the 1.0.7 changes: help text hidden by default, "?" button to show it.

## What's new in 1.0.7

- **More room for the list.** The help on clicks and shortcuts below the list is now hidden.
  The small **?** at the right of the title bar shows or hides it, and your choice is
  remembered.
- The version number is now next to the **?**.
- Built on LUNA Builder SDK 3.1.4. LUNA 3.1.3 is still enough.

## What's new in 1.0.6

- **Illustrated Tips** in this README: thirteen short tips (your own CC shortcuts, column
  widths, ghost notes, one drum sound, MIDI In with Step Input, Learn CC, Locators only…), two
  of them with a picture. See [Tips](#tips). The Add On itself is unchanged.

## What's new in 1.0.5

- **The CC list of More filters now shows what you see.** With "All", every box is ticked.
  Untick a CC to show every CC but that one (untick 64 to hide Sustain and keep the rest).
  "None" unticks every box and shows no CC. The closed menu tells how many CCs are shown
  ("CC (127)"), or just "CC" when all of them are.
- The CC shortcuts work as before: a click shows that CC alone (only its box stays ticked in
  the list), a second click brings back All. With All they stay off; they light up only when
  the list is filtered.
- Next to the shortcuts, "−2" means two CCs without a button are hidden from the list.
- The Channel list works the same way, and in both lists the All or None button is lit while
  it holds.

## What's new in 1.0.4

- **Compact filters.** The event type buttons are small, with short names (Notes, Ctrl, AT, Poly,
  Bend, Prog, SysEx), and fit with the CC shortcuts on one or two lines, depending on the
  panel's width.
- **CC shortcuts**: Mod (1), Breath (2), Vol (7), Pan (10), Expr (11) and Sust (64), several at
  once if you like. They are always in step with the CC list of More filters: click Mod and
  CC 1 is ticked in the list, and the other way round.
- **Your own shortcuts.** Right-click a shortcut to put another CC there. Your choice is
  remembered, across updates too.
- **Buttons easier to read when off**: lighter grey, a visible border and near-white text. A
  yellow outline means the type is shown but the region has none.
- In the CC list, "All" now leaves the boxes empty: tick a CC to show it alone.
- In a narrow panel, the MIDI In controls now wrap instead of running off the edge.

## What's new in 1.0.3

- **Settings survive updates.** Columns, filters, Display, Division, Quantize and MIDI In
  settings are now also kept in LUNA's preferences on this computer, so the next update keeps
  them. (The step from 1.0.2 to 1.0.3 still starts from the defaults: 1.0.2 kept them only in
  the install's own storage.)
- **Quantize uses LUNA's own grid lines.** Same results in 4/4; in odd meters (7/8 at 1/4) a
  note just before the bar line now goes to the bar line, as in LUNA.
- **Follow LUNA** understands LUNA 3.1.3's grids: Ruler is treated like Adaptive (1/64), Swing
  like Triplet.
- Built on LUNA Builder SDK 3.1.3, which no longer streams meters to the page: about a quarter
  of the messages at rest.

## What's new in 1.0.2

- **MIDI In**, as in Logic's Event List: play a note on your MIDI keyboard to give the note
  under the cursor its pitch and velocity (a selected chord moves as one), or turn a learned
  encoder to edit the value under the cursor. **Step Input** corrects a melody note by note.
- **Quantize** menu and **Q** button (or the Q key): snap the selected notes to 1/4 … 1/64 or
  triplets, keeping their lengths. One undo step.
- **M column**: click to mute or unmute a note.
- **Length/Info**: a CC shows its number in Num and its name (Sustain…) in Length/Info, as in
  Logic. The columns shrink to fit a narrow panel.
- **Filters**: the type buttons as a grid, with **SysEx**; the CC and channel filters take
  several values at once (Modulation + Sustain), with All and None.
- **Positions with dots** (`2. 1. 2. 228`) as a display option.
- **Fold the header** to give a narrow panel's height to the list.
- Built on LUNA Builder SDK 3.1.2 Update 2.

## Features

- **The list follows LUNA.** Click a MIDI region in the Timeline and its events appear. Edits
  made in LUNA show up at once.
- **Edit in place.** Double-click or press Enter to type a value. Or drag a value up or down,
  or use the ↑/↓ arrows. Shift moves in larger steps, Option in finer ones. With several rows
  selected, the edit applies to all of them.
- **Columns**, as in Logic's Event List
  - M: click to mute or unmute a note (every selected note when it is part of the
    selection), one undo step. Only notes can be muted from the list.
  - Position.
  - Status.
  - Ch.
  - Num: the note, or the CC number (64).
  - Val: velocity or value. Pitch Bend shows as one value from -8192 to +8191, 0 being the
    centre.
  - Length/Info: a note's length, or its End (its end position, as in Logic); a CC's name
    (Sustain, Modulation…).
  - The columns shrink to fit a narrow panel, so none is cut off.
- **Display**: "Bar Beat 1/16 Tick" (`2 1 2 228`), "Bar Beat Tick" (`2 1 468`), or the same
  with dots (`2. 1. 2. 228`, `2. 1. 468`). Typed positions take either form.
- **Quantize**: choose a value (1/4 to 1/64, or 1/4 to 1/32 triplets) and press **Q** (or the
  Q key) to snap the selected notes' starts to that grid, keeping their lengths. One undo
  step. The grid is LUNA's own: it starts again at each bar, and a bar line is always a grid
  line; other events are not quantized.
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
  - One button per event type, on one line when it fits: Notes, Ctrl (Control), AT (Aftertouch), Poly (Poly
    AT), Bend (Pitch Bend), Prog (Program), SysEx. Click a button to hide its type, click again
    to show it; this choice is remembered.
    - **yellow**: the type is shown, and the region has some;
    - **yellow outline**: the type is shown, but the region has none;
    - **grey**: the type is hidden by its button.
    Hover a button to read its full name and state.
  - **CC shortcuts**: Mod (1), Breath (2), Vol (7), Pan (10), Expr (11), Sust (64). Click one to
    show only that CC, then others to add them; "All" shows every CC again. They are the same
    filter as the CC list of More filters, so each follows the other; "+2" means two more CCs
    are chosen in that list, "−2" that two CCs without a button are hidden there. Other event
    types are not affected.
    Right-click a shortcut to put another CC there; your choice is remembered.
  - **More filters**: CC numbers, MIDI channels, note range, Val range, and "Locators only".
    The CC and channel menus take several values at once (for example Modulation + Sustain),
    with All and None. A ticked box is a value shown: All ticks them all, and unticking one
    hides that value alone. The closed menu shows how many are shown ("CC (2)"). The filters
    combine.
  - "Select filtered" selects every row shown. "Reset" clears More filters.
- **Selection synced with LUNA's piano roll**, both ways (it can be turned off).
- **MIDI In**, as in Logic's Event List. Turn it on with its button (the MIDI socket icon,
  lit when on) and play your MIDI keyboard:
  - a played note gives the note under the cursor its pitch and velocity. With several notes
    selected, the others move by the same interval (a chord keeps its shape) and all take the
    played velocity. A chord played counts as its lowest note;
  - **Learn CC**, then turn an encoder: that encoder alone edits the value under the cursor.
    Val and Num take the encoder's value; Position, Length and Ch move one step per encoder
    step. Each turn is one undo step;
  - **Step Input** (off by default, remembered) lets you correct a melody note by note from
    your keyboard: with MIDI In on and Step Input ticked, after each note you play, the
    selection moves on to the next note. Exactly:
    - only notes are visited, in the list's order (by position; notes at the same position
      from low to high). Control, Pitch Bend, Aftertouch, Poly AT, Program and SysEx rows are
      skipped, and so are notes hidden by the filters. It stays in the region shown;
    - the next note is chosen before the edit, so a note that moves elsewhere in the list
      because its pitch changed does not make it skip one;
    - with several notes selected (a chord), the whole chord moves by the interval you play
      and takes its velocity, then the selection goes back to a single note: the first one
      after the note under the cursor that was not part of the chord;
    - at the last note, the note changes, the cursor stays on it, and a message says it was
      the last one (play again and it changes that note again);
    - when nothing can change (the cursor is not on a note, a chord would go past G9, or LUNA
      refuses the edit), the cursor does not move;
  - choose the keyboard, or All keyboards (control surfaces such as a Mackie Control are left
    out, since they already drive LUNA);
  - MIDI In pauses by itself while LUNA records. It is off each time the Add On opens.
- **Fold the header**: the arrow next to the title hides the settings and filters, so a
  narrow panel keeps its height for the list (only the title and the column headers stay).
  Remembered. A "MIDI In" badge shows while MIDI In is on.
- **Note audition**: the loudspeaker at the right of the title bar. When it is on, a note you select
  (click, Page Up, Page Down) is played by its track's instrument, with its velocity and for
  its length (0.5 s at most). Changing a note's Num plays the new pitch at once: handy to
  browse the sounds of a drum kit. Changing its velocity plays it at the new velocity (while
  dragging, about every 150 ms, then the final value on release); with several notes selected,
  only the first is heard. Listening writes nothing to the region and adds no undo
  step. Silent while LUNA plays or records. Remembered.
- **Help**: the **?** at the right of the title bar shows or hides a reminder of the clicks and
  shortcuts below the list. Hidden at first; remembered.
- **Playhead line** between the rows. **Catch** scrolls the list to keep the line in view.
  Scrolling or editing pauses it until you click Catch again.
- A see-through **velocity bar** behind each note's velocity, colored by value: blue when soft,
  then green, yellow, orange, and red for the loudest.
- **Columns** can be resized from the header edge; double-click the edge to fit.
- Your choices (display, filters, column widths…) are remembered.
- **Light on memory**: closing the panel or the window unloads the Add On completely, so it
  frees all its memory. While its page is hidden without being closed, it pauses: it
  disconnects from LUNA and comes back with the same selection when shown again.

## Tips

**Put your own CCs on the shortcuts.** Right-click a shortcut and choose a CC in the menu, or
type its number and press Set. Many orchestral libraries use CC 1 for dynamics, CC 11 for
expression and CC 21 for vibrato: keep Mod and Expr, and put 21 on Breath. The numbers differ
from one library to another, so check its documentation.

![The menu opened by a right-click on the Mod shortcut: a field for any CC number, then the common CCs and the other named CCs, and Restore default shortcuts](docs/tip-cc-shortcut-menu.png)

**Hide a CC that gets in the way.** Sustain pedal events can crowd the list. Open More
filters, then the CC menu, and untick "64 Sustain": every other CC stays shown.

**Fit the columns.** Drag the line at the right edge of a column header to resize the column,
or double-click it to fit the column to its contents. The line lights up in yellow when the
pointer is over it.

![The line between two column headers, lit under the pointer, with its tooltip "Drag to resize; double-click to fit"](docs/tip-column-resize.png)

**Find ghost notes.** In More filters, set Val from 1 to 30, and hide Ctrl and the other types
with their buttons, since the Val range also lets other events through. Select filtered then
selects every quiet note, ready to raise or delete.

**Isolate one drum sound.** In More filters, type the same note in both Notes fields, for
example 36 (C2) for a General MIDI kick. The other notes disappear, but not the other event
types: hide those with their buttons to keep that note alone.

**Change several notes at once.** Select them (Shift+click for a range, Cmd+click to add one),
then double-click a value or press Enter and type the new one. It applies to every selected
row, as one undo step.

**Correct a melody note by note.** Turn MIDI In on, tick Step Input and click the first note to
fix. Each note you play gives it its pitch and velocity, then the selection moves on to the
next note.

**Set a value with a real knob.** Click Learn CC and turn an encoder on your controller. From
then on that encoder edits the value under the cursor, each turn being one undo step.

**Listen without deleting.** Click a note's M to mute it, and again to hear it. Click the M of
a selected note and every selected note follows; nothing is deleted.

**Work on one section.** Set LUNA's locators (the loop range) around the section and tick
Locators only in More filters. The list then shows only the events between them.

**Quick keys.** While typing a value, Tab confirms it and goes on to the next one. The ↑ and ↓
arrows change a value (Shift: larger steps, Option: finer), Cmd+D duplicates the selection
just after it, and Cmd+V pastes at the playhead.

**Spot sound changes.** Hide every type but Prog with the type buttons. Only the Program
changes remain, so you see where the sound changes.

**Undo without fear.** Every edit, of one row or of many, is one undo step in LUNA. Cmd+Z
brings it back, Cmd+Shift+Z redoes it.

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
| Q | Quantize the selected notes |
| Cmd+Z · Cmd+Shift+Z | Undo · redo in LUNA |

## Known limits

These come from what LUNA and its SDK let an Add On do (LUNA 3.1.3, SDK 3.1.3):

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
- Only notes can be muted from the M column: LUNA's SDK cannot mute other events.
- Moving, quantizing or changing the pitch, length or channel of a **muted** note takes two
  undo steps: LUNA rewrites the note, then it is muted again.
- With MIDI In, LUNA also plays the notes (and the encoder's CC) on the selected instrument
  track, as Logic does: you hear what you play, and nothing is recorded unless LUNA records.
- Settings are kept in LUNA's preferences, on this computer only. Removing the Add On leaves
  them there; reinstalling it finds them again.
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

Nécessite LUNA 3.1.3 ou plus récent (la version 1.0.2 fonctionne sur LUNA 3.1.2). S'ouvre
dans le panneau à côté de la Timeline, ou dans sa propre fenêtre.

## Nouveautés de la 1.1.1

- **Corrigé : une modification pouvait se bloquer et laisser des notes en double.** Quand deux
  notes de même hauteur se chevauchaient, en modifier une (hauteur, position, longueur ou canal,
  au clavier, à la souris ou avec Step Input) bloquait 4 secondes avec « LUNA refused the edit »,
  pouvait ajouter une copie de la note au lieu de la remplacer, et la supprimer pouvait échouer.
  Chaque note est maintenant modifiée ou supprimée correctement.

## Nouveautés de la 1.1.0

**Écoute des notes**

- Sélectionner une note dans la liste la joue avec l'instrument de la piste (écoute courte),
  pratique pour trouver le bon sample de batterie.
- Changer la hauteur ou la vélocité d'une note la joue aussitôt avec la nouvelle valeur.
- Un petit bouton haut-parleur active ou désactive l'écoute ; ton choix est retenu.
- Pas d'écoute pendant la lecture ou l'enregistrement ; rien n'est écrit dans la région.
- Les barres de vélocité sont maintenant colorées selon la valeur, du bleu (doux) au rouge
  (fort).
- L'option Advance s'appelle maintenant Step Input.
- Corrigé dans Step Input : en jouant vite, une note pouvait remplacer celle que tu venais de
  corriger, ou être ignorée. Maintenant, chaque note jouée va à la note suivante de la liste,
  dans l'ordre.
- Comprend les nouveautés de la 1.0.7 : aide masquée par défaut, bouton « ? » pour l'afficher.

## Nouveautés de la 1.0.7

- **Plus de place pour la liste.** L'aide sur les clics et les raccourcis, sous la liste, est
  maintenant masquée. Le petit **?** à droite de la barre du haut l'affiche ou la masque, et
  ce choix est mémorisé.
- Le numéro de version est maintenant à côté du **?**.
- Construit sur le LUNA Builder SDK 3.1.4. LUNA 3.1.3 suffit toujours.

## Nouveautés de la 1.0.6

- **Une section Astuces illustrée** dans ce README : treize astuces courtes (vos propres
  raccourcis CC, la largeur des colonnes, les notes fantômes, un élément de batterie, MIDI In
  avec Step Input, Learn CC, Locators only…), dont deux avec une image. Voir
  [Astuces](#astuces). L'Add On lui-même ne change pas.

## Nouveautés de la 1.0.5

- **La liste CC de More filters montre maintenant ce qui est affiché.** Avec « All », toutes
  les cases sont cochées. Décocher un CC affiche tous les CC sauf celui-là (décochez 64 pour
  masquer le Sustain et garder le reste). « None » décoche tout et n'affiche aucun CC. Le
  menu fermé indique le nombre de CC affichés (« CC (127) »), ou simplement « CC » quand ils
  le sont tous.
- Les raccourcis CC ne changent pas : un clic n'affiche que ce CC (seule sa case reste cochée
  dans la liste), un second clic revient à All. En mode All ils restent éteints ; ils ne
  s'allument que quand la liste est filtrée.
- À côté des raccourcis, « −2 » signale deux CC sans bouton masqués dans la liste.
- La liste Channel fonctionne de la même façon, et dans les deux listes le bouton All ou None
  est allumé quand il est actif.

## Nouveautés de la 1.0.4

- **Filtres compacts.** Les boutons des types d'événements sont petits, avec des noms courts
  (Notes, Ctrl, AT, Poly, Bend, Prog, SysEx), et tiennent avec les raccourcis CC sur une ou
  deux lignes selon la largeur du panneau.
- **Raccourcis CC** : Mod (1), Breath (2), Vol (7), Pan (10), Expr (11) et Sust (64), plusieurs
  à la fois si besoin. Ils sont toujours synchronisés avec la liste CC de More filters :
  cliquer sur Mod coche le CC 1 dans la liste, et inversement.
- **Vos propres raccourcis.** Clic droit sur un raccourci pour y mettre un autre CC. Votre
  choix est mémorisé, y compris après une mise à jour.
- **Boutons inactifs plus lisibles** : gris plus clair, bordure visible et texte presque blanc.
  Un contour jaune signale un type affiché mais absent de la région.
- Dans la liste CC, « All » laisse maintenant les cases vides : cochez un CC pour n'afficher
  que lui.
- Dans un panneau étroit, les réglages MIDI In passent à la ligne au lieu de dépasser du bord.

## Nouveautés de la 1.0.3

- **Les réglages survivent aux mises à jour.** Colonnes, filtres, Display, Division, Quantize
  et réglages MIDI In sont aussi gardés dans les préférences de LUNA sur cet ordinateur : la
  prochaine mise à jour les conserve. (Le passage de 1.0.2 à 1.0.3 repart quand même des
  valeurs par défaut : la 1.0.2 ne les gardait que dans le stockage de son installation.)
- **Quantize utilise les lignes de la grille de LUNA.** Mêmes résultats en 4/4 ; dans les
  mesures impaires (7/8 à la noire), une note juste avant la barre de mesure va maintenant sur
  la barre, comme dans LUNA.
- **Follow LUNA** comprend les grilles de LUNA 3.1.3 : Ruler est traité comme Adaptive (1/64),
  Swing comme Triplet.
- Basé sur le LUNA Builder SDK 3.1.3, qui n'envoie plus les vumètres à la page : environ quatre
  fois moins de messages au repos.

## Nouveautés de la 1.0.2

- **MIDI In**, comme dans l'Event List de Logic : jouez une note sur votre clavier MIDI pour
  donner sa hauteur et sa vélocité à la note sous le curseur (un accord sélectionné est
  transposé d'un bloc), ou tournez un encodeur appris pour modifier la valeur sous le
  curseur. **Step Input** permet de corriger une mélodie note par note.
- Menu **Quantize** et bouton **Q** (ou touche Q) : cale les notes sélectionnées sur 1/4 … 1/64
  ou en triolets, en gardant leur durée. Une seule étape d'annulation.
- **Colonne M** : un clic mute ou démute une note.
- **Length/Info** : un CC affiche son numéro dans Num et son nom (Sustain…) dans Length/Info,
  comme dans Logic. Les colonnes rétrécissent pour tenir dans un panneau étroit.
- **Filtres** : les boutons de type en grille, avec **SysEx** ; les filtres CC et Canal
  acceptent plusieurs valeurs à la fois (Modulation + Sustain), avec All et None.
- **Positions avec des points** (`2. 1. 2. 228`) en option d'affichage.
- **Repli de l'en-tête** pour laisser la hauteur d'un panneau étroit à la liste.
- Basé sur le LUNA Builder SDK 3.1.2 Update 2.

## Fonctions

- **La liste suit LUNA.** Cliquez une région MIDI dans la Timeline et ses événements
  s'affichent. Les modifications faites dans LUNA apparaissent aussitôt.
- **Modification sur place.** Double-cliquez ou appuyez sur Entrée pour taper une valeur. Vous
  pouvez aussi glisser une valeur vers le haut ou le bas, ou utiliser les flèches ↑/↓. Shift
  fait des pas plus grands, Option des pas plus fins. Avec plusieurs lignes sélectionnées, la
  modification s'applique à toutes.
- **Colonnes**, comme dans l'Event List de Logic
  - M : un clic mute ou démute une note (toutes les notes sélectionnées si elle en fait
    partie), en une seule étape d'annulation. Seules les notes peuvent être mutées depuis la
    liste.
  - Position.
  - Status.
  - Ch.
  - Num : la note, ou le numéro du CC (64).
  - Val : vélocité ou valeur. Le Pitch Bend s'affiche en une seule valeur de -8192 à +8191,
    0 étant le centre.
  - Length/Info : la durée d'une note, ou son End (sa position de fin, comme dans Logic) ;
    le nom d'un CC (Sustain, Modulation…).
  - Les colonnes rétrécissent pour tenir dans un panneau étroit : aucune n'est coupée.
- **Affichage** : « Bar Beat 1/16 Tick » (`2 1 2 228`), « Bar Beat Tick » (`2 1 468`), ou les
  mêmes avec des points (`2. 1. 2. 228`, `2. 1. 468`). La saisie accepte les deux formes.
- **Quantize** : choisissez une valeur (1/4 à 1/64, ou triolets de 1/4 à 1/32) et appuyez sur
  **Q** (ou la touche Q) pour caler le début des notes sélectionnées sur cette grille, en
  gardant leur durée. Une seule étape d'annulation. C'est la grille de LUNA : elle repart à
  chaque mesure, et une barre de mesure est toujours une ligne de la grille ; les autres
  événements ne sont pas quantifiés.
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
  - Un bouton par type d'événement, sur une ligne si la place le permet : Notes, Ctrl (Control), AT (Aftertouch),
    Poly (Poly AT), Bend (Pitch Bend), Prog (Program), SysEx. Un clic sur un bouton masque son
    type, un second clic le réaffiche ; ce choix est mémorisé.
    - **jaune** : le type est affiché et présent dans la région ;
    - **contour jaune** : le type est affiché, mais absent de la région ;
    - **gris** : le type est masqué par son bouton.
    Survolez un bouton pour lire son nom complet et son état.
  - **Raccourcis CC** : Mod (1), Breath (2), Vol (7), Pan (10), Expr (11), Sust (64). Un clic
    affiche ce seul CC, d'autres clics en ajoutent ; « All » réaffiche tous les CC. C'est le
    même filtre que la liste CC de More filters : chacun suit l'autre ; « +2 » signale deux
    autres CC choisis dans cette liste, « −2 » deux CC sans bouton masqués dans celle-ci. Les
    autres types d'événements ne sont pas touchés.
    Clic droit sur un raccourci pour y mettre un autre CC ; ce choix est mémorisé.
  - **More filters** : numéros de CC, canaux MIDI, plage de notes, plage de valeurs Val, et
    « Locators only ». Les menus CC et Canal acceptent plusieurs valeurs à la fois (par exemple
    Modulation + Sustain), avec All et None. Une case cochée est une valeur affichée : All
    les coche toutes, et décocher une case masque cette seule valeur. Le menu fermé affiche le
    nombre de valeurs affichées (« CC (2) »). Les filtres se combinent.
  - « Select filtered » sélectionne toutes les lignes affichées. « Reset » efface More
    filters.
- **Sélection synchronisée avec le piano roll de LUNA**, dans les deux sens (désactivable).
- **MIDI In**, comme dans l'Event List de Logic. Activez-le avec son bouton (l'icône de prise
  MIDI, allumée quand il est actif) et jouez sur votre clavier MIDI :
  - une note jouée donne sa hauteur et sa vélocité à la note sous le curseur. Avec plusieurs
    notes sélectionnées, les autres sont transposées du même intervalle (l'accord est conservé)
    et toutes prennent la vélocité jouée. Un accord joué compte pour sa note la plus grave ;
  - **Learn CC**, puis tournez un encodeur : cet encodeur seul modifie la valeur sous le
    curseur. Val et Num prennent la valeur de l'encodeur ; Position, Length et Ch avancent d'un
    pas par cran. Chaque mouvement d'encodeur est une seule étape d'annulation ;
  - **Step Input** (désactivé par défaut, mémorisé) permet de corriger une mélodie note par
    note en jouant au clavier : avec MIDI In actif et Step Input coché, après chaque note jouée,
    la sélection passe à la note suivante. Précisément :
    - seules les notes sont parcourues, dans l'ordre de la liste (par position ; à position
      égale, de la plus grave à la plus aiguë). Les lignes Control, Pitch Bend, Aftertouch,
      Poly AT, Program et SysEx sont sautées, ainsi que les notes masquées par les filtres.
      Step Input reste dans la région affichée ;
    - la note suivante est choisie avant la modification : une note qui change de place dans
      la liste parce que sa hauteur a changé ne fait pas sauter une note ;
    - avec plusieurs notes sélectionnées (un accord), tout l'accord est transposé de
      l'intervalle joué et prend sa vélocité, puis la sélection revient à une seule note : la
      première après la note sous le curseur qui ne faisait pas partie de l'accord ;
    - à la dernière note, la note change, le curseur reste dessus et un message indique que
      c'était la dernière (rejouer modifie de nouveau cette note) ;
    - quand rien ne peut changer (le curseur n'est pas sur une note, un accord dépasserait G9,
      ou LUNA refuse la modification), le curseur ne bouge pas ;
  - choisissez le clavier, ou All keyboards (les surfaces de contrôle comme une Mackie Control
    sont écartées, car elles pilotent déjà LUNA) ;
  - MIDI In se met en pause tout seul pendant un enregistrement. Il est éteint à chaque
    ouverture de l'Add On.
- **Replier l'en-tête** : la flèche à côté du titre masque les réglages et les filtres, pour
  qu'un panneau étroit garde sa hauteur pour la liste (seuls le titre et l'en-tête des
  colonnes restent). L'état est mémorisé. Un badge « MIDI In » s'affiche tant que MIDI In est
  actif.
- **Écoute** : le haut-parleur à droite de la barre du haut. Allumé, il fait jouer la note que
  vous sélectionnez (clic, Page Up, Page Down) par l'instrument de sa piste, avec sa vélocité
  et pendant sa longueur (0,5 s au plus). Changer le Num d'une note joue aussitôt la nouvelle
  hauteur : pratique pour parcourir les sons d'une batterie. Changer sa vélocité la joue avec
  la nouvelle valeur (en glissant, toutes les 150 ms environ, puis la valeur finale au
  relâchement) ; si plusieurs notes sont sélectionnées, seule la première est jouée. L'écoute
  n'écrit rien dans la région et n'ajoute rien à annuler. Silencieux pendant la lecture et
  l'enregistrement. Choix retenu.
- **Aide** : le **?** à droite de la barre du haut affiche ou masque un rappel des clics et des
  raccourcis sous la liste. Masquée au départ ; ce choix est mémorisé.
- **Ligne du playhead** entre les lignes. **Catch** fait défiler la liste pour garder la
  ligne visible. Un défilement ou une modification le met en pause jusqu'à ce que vous
  cliquiez de nouveau sur Catch.
- Une **barre de vélocité** semi-transparente derrière la vélocité de chaque note, colorée selon
  la valeur : bleu pour les plus faibles, puis vert, jaune, orange, et rouge pour les plus fortes.
- **Colonnes** redimensionnables par le bord de leur en-tête ; un double-clic sur le bord
  ajuste la largeur au contenu.
- Vos choix (affichage, filtres, largeurs…) sont mémorisés.
- **Économe en mémoire** : fermer le panneau ou la fenêtre décharge complètement l'Add On,
  qui libère alors toute sa mémoire. Tant que sa page est cachée sans être fermée, il se met
  en pause : il se déconnecte de LUNA et reprend avec la même sélection quand il réapparaît.

## Astuces

**Mettre vos propres CC sur les raccourcis.** Faites un clic droit sur un raccourci et
choisissez un CC dans le menu, ou tapez son numéro puis Set. Beaucoup de bibliothèques
orchestrales utilisent le CC 1 pour la dynamique, le CC 11 pour l'expression et le CC 21 pour
le vibrato : gardez Mod et Expr, et mettez 21 sur Breath. Les numéros varient d'une
bibliothèque à l'autre, vérifiez donc sa documentation.

![Le menu ouvert par un clic droit sur le raccourci Mod : un champ pour n'importe quel numéro de CC, puis les CC courants et les autres CC nommés, et Restore default shortcuts](docs/tip-cc-shortcut-menu.png)

**Masquer un CC encombrant.** Les événements de la pédale de sustain peuvent encombrer la
liste. Ouvrez More filters, puis le menu CC, et décochez « 64 Sustain » : tous les autres CC
restent affichés.

**Ajuster les colonnes.** Glissez la ligne au bord droit d'un en-tête de colonne pour la
redimensionner, ou double-cliquez dessus pour l'ajuster à son contenu. La ligne s'allume en
jaune quand le pointeur la survole.

![La ligne entre deux en-têtes de colonnes, allumée sous le pointeur, avec son info-bulle « Drag to resize; double-click to fit »](docs/tip-column-resize.png)

**Retrouver les notes fantômes.** Dans More filters, réglez Val de 1 à 30, et masquez Ctrl et
les autres types avec leurs boutons, car la plage Val laisse aussi passer d'autres événements.
Select filtered sélectionne alors toutes les notes faibles, prêtes à être renforcées ou
supprimées.

**Isoler un élément d'une batterie.** Dans More filters, tapez la même note dans les deux
champs Notes, par exemple 36 (C2) pour une grosse caisse General MIDI. Les autres notes
disparaissent, mais pas les autres types d'événements : masquez-les avec leurs boutons pour ne
garder que cette note.

**Modifier plusieurs notes d'un coup.** Sélectionnez-les (Maj+clic pour une plage, Cmd+clic
pour en ajouter une), puis double-cliquez sur une valeur ou appuyez sur Entrée et tapez la
nouvelle. Elle s'applique à toutes les lignes sélectionnées, en une seule étape d'annulation.

**Corriger une mélodie note par note.** Activez MIDI In, cochez Step Input et cliquez sur la
première note à corriger. Chaque note jouée lui donne sa hauteur et sa vélocité, puis la
sélection passe à la note suivante.

**Régler une valeur avec un vrai bouton.** Cliquez sur Learn CC et tournez un encodeur de
votre contrôleur. Cet encodeur modifie ensuite la valeur sous le curseur, chaque mouvement
faisant une étape d'annulation.

**Écouter sans supprimer.** Cliquez sur le M d'une note pour la couper, et de nouveau pour
l'entendre. Cliquez sur le M d'une note sélectionnée et toutes les notes sélectionnées
suivent ; rien n'est supprimé.

**Travailler sur une section.** Placez les locators de LUNA (la zone de boucle) autour de la
section et cochez Locators only dans More filters. La liste n'affiche alors que les événements
compris entre eux.

**Les gestes rapides au clavier.** Pendant la saisie d'une valeur, Tab la valide et passe à la
suivante. Les flèches ↑ et ↓ changent une valeur (Maj : par grands pas, Option : plus fin),
Cmd+D duplique la sélection juste après elle, et Cmd+V colle à la position de lecture.

**Repérer les changements de son.** Masquez tous les types sauf Prog avec les boutons de
type. Seuls les changements de Program restent, et vous voyez où le son change.

**Annuler sans crainte.** Chaque modification, d'une ligne ou de plusieurs, fait une seule
étape d'annulation dans LUNA. Cmd+Z la défait, Cmd+Maj+Z la refait.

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
| Q | Quantifier les notes sélectionnées |
| Cmd+Z · Cmd+Shift+Z | Annuler · rétablir dans LUNA |

## Limites connues

Elles viennent de ce que LUNA et son SDK permettent à un Add On (LUNA 3.1.3, SDK 3.1.3) :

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
- Seules les notes peuvent être mutées depuis la colonne M : le SDK de LUNA ne sait pas muter
  les autres événements.
- Déplacer, quantifier, ou changer la hauteur, la durée ou le canal d'une note **mutée**
  demande deux étapes d'annulation : LUNA réécrit la note, puis elle est mutée à nouveau.
- Avec MIDI In, LUNA joue aussi les notes (et le CC de l'encodeur) sur la piste d'instrument
  sélectionnée, comme Logic : vous entendez ce que vous jouez, et rien n'est enregistré tant
  que LUNA n'enregistre pas.
- Les réglages sont gardés dans les préférences de LUNA, sur cet ordinateur seulement.
  Supprimer l'Add On les y laisse ; le réinstaller les retrouve.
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
