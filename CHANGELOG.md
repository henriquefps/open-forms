# Changelog

All notable changes to OpenForms. Versions follow [semantic versioning](https://semver.org/); tags have no `v` prefix, so the CDN URL for a version is `https://cdn.jsdelivr.net/gh/henriquefps/open-forms@<version>/src/...`. The full notes for each version are on the [GitHub releases page](https://github.com/henriquefps/open-forms/releases).

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [1.8.0] - 2026-12-29

### Added
- Renderer, buttons outside the form: `showNavigation: false` hides the Previous/Next/Submit bar; new methods `next()`, `previous()`, `isFirstPage()` and `isLastPage()`; `onNavigationChange({ pageIndex, isFirstPage, isLastPage, reason })` tells the host when to redraw its buttons (`reason`: `render`, `page`, `draft` or `rules`).
- Renderer, messages to the host: with `onMessage(text, type, context)` the renderer shows no toast.
- Renderer, validation while answering: `validateOn: 'submit' | 'blur' | 'change'` (default `'submit'`), and `validate({ page, key, showErrors })` for one page or one field.
- `requiredMessage` on any input field (schema, translations and the builder's field properties): the text of its required error. `errorMessage` stays for the pattern.
- A `captureProvider` can say that the person cancelled: it resolves `null` (or `undefined`), or rejects with an error whose `name` is `"AbortError"`. The question goes back to how it was before, with no error and no event.
- `focusField(key)`, also for a field on another page.
- `onDraftRestored(draft)`.
- The form element has the class `is-readonly` in read-only mode.
- Several files in one question: `multiple: true` and `maxFiles` on `file` fields. The answer is an array of files (`[]` when empty), shown as a list, with `uploadProvider`, `captureProvider` or Base64. The validator checks each entry's shape and `maxFiles` (`itemCount`). Files keep the order they were chosen in, and `setValue()` keeps the uploads in flight or failed. Fields without `multiple` keep their single value.
- `onBeforeFileRemove(file, { field, index })`: return `false`, or a promise of `false`, to keep the file the user is deleting.
- `onFileRemoved` also gets `index`, the file's position in the answer, so an Undo can put it back in the same place.
- `signatureMode: "draw" | "type"` on `signature` fields: which mode opens first.
- `--of-signature-ink`, the ink of signatures on screen (default: the text colour). The stored image always has dark ink, whatever the theme.
- Builder: `multiple`, `maxFiles` and `signatureMode` in the field properties. `validateSchema` codes `invalid-max-files` and `invalid-signature-mode`.
- `--of-color-primary-on-selected` and `--of-color-error-on-selected`: text and error colour on the selected tint.

### Changed
- **Behaviour change:** the selected tint (`--of-color-primary-selected`) is derived from `--of-color-primary`; the host's `--color-primary-selected` is no longer read.
- **Behaviour change:** after a blocked Next or Submit the first wrong field takes the focus, and after a page change the new page's title does.
- **Behaviour change:** a file that failed to upload (or to be captured) blocks Next, Submit and `validate()` while it is still shown, also in a question that is not required and in repeater items: error `type` `uploadFailed`, text `uploadFailedError` ("Not added. Try again or remove it."). A retry that succeeds, or removing the file, clears it. Before, the form was sent without the file. It applies to every host, with no option.
- When `onSubmit` rejects with (or throws) a string, that text is shown. Anything else, an `Error` included, still shows `submitErrorToast`.
- **Behaviour change:** Enter in a text field submits only on the last visible page. Before, on a page with a single text field, it submitted the whole form from any page and jumped to another page's errors. With `showNavigation: false` Enter does nothing.
- **Behaviour change:** a later step (or `goToPage()`) refused because of a page in between opens the first wrong page, marks it and focuses its first wrong field. Before, the form stayed where it was and said nothing about where the problem is.
- **Behaviour change:** the form is not editable while a promise returned by `onSubmit` is pending; answers typed then were not sent and were lost. It is editable again when the promise settles.
- Error toasts stay until the next action, or a click on them, instead of 3.5 seconds.
- Sections, rows and columns hidden by a rule use the `hidden` attribute, and the upload area, file row, signature, repeater rows and read-only numbers are styled by classes instead of inline styles. Load the `openforms.css` of the same version. Every class is listed in the release notes.

### Fixed
- With OutSystems UI 3, where `--color-primary-selected` is a dark blue, text on the selected tint was unreadable (1.35:1): completed step numbers, the "Step 2 of 2" label, the builder's page tab and selected field. Text on the tint now reaches 4.5:1.
- Also with OutSystems UI 3: blue on grey when hovering a secondary button (Previous, Add item...), checkboxes drawn round, and low contrast on the builder's key chips and the upload progress bar.
- A focused checkbox or radio button showed only a faint glow; it now has the focus outline of the other controls.
- Builder: `isDirty()` stayed `true` after undoing every change of a schema without `crossFieldRules`; drawing no longer writes to the schema.
- `restoreDraft()` asked `optionsProvider` for the same options again, for example when the OutSystems block rebuilt the form around what was typed.
- The red mark of a field was cleared by any text, even when its pattern still failed. It now goes away only when the field passes, and returns if it fails again.
- `aria-invalid` stayed on a corrected field until the next Next or Submit; it now follows the red mark.
- A read-only form with an empty required field could not go to the next page; read-only forms no longer validate when changing page.
- The toast container the renderer creates had no style from `openforms.css`; it now has the class `openforms-toast-container`.
- An uploaded photo could not be opened with the keyboard, and the viewer did not take, keep or return the focus, nor close with Escape.
- Steps that can't be opened yet looked and sounded like the ones that can: they have `aria-disabled` and their own look.
- Required checkbox groups, matrices and file fields were not announced as required.
- Signatures were drawn in a fixed dark ink, unreadable on a dark theme.
- The ink on screen follows `--of-signature-ink` live when the theme changes, also in read-only mode.
- A signature was stretched when shown at another width than it was signed at; it keeps its proportions.
- Pressing "Draw" or "Type" when it was already chosen erased the signature, and after a page change or `setLocale()` the chosen mode and the typed name were lost.
- `focusField()` on a radio group goes to the chosen option.
- After a draft was restored, a typed signature showed "Draw" as chosen, and pressing "Type" to correct the name erased it. Drafts keep the mode and the typed name of each signature (`signatures`), also in repeater items. Drafts saved by 1.7.0 still restore, and 1.7.0 ignores the new key.
- A repeater hidden by a rule and shown again still showed its old items, although their answers were gone.
- The photo viewer held an image with an empty address.
- At exactly 768px the phone layout was used instead of the tablet one.
- Uploads in a repeater were all stopped when an item was deleted or `setValue()` changed the list. Now a `multiple` file question keeps its uploads in flight or failed while its item exists, also when `setValue()` changes other answers of the item, and a single-file question stops its upload only when its item goes or its value is replaced. Each upload ends in its own item; when `setValue()` changes the number of items and an item can't be told for certain, its uploads stop.
- After Next or Submit, "Wait for the upload to finish." stayed on a file question when its upload failed or was cancelled.
- A file still uploading is marked wrong only by Next, Submit or `validate({ showErrors: true })`.
- The focus was lost when a chosen file took the place of the drop zone, and again when its upload ended. It now goes to the file and stays on it.
- Matrices and file questions did not point to their error with `aria-describedby`, and a file question had its `aria-invalid` on the hidden picker; both are now on the control that takes the focus.

## [1.7.0] - 2026-12-11

### Added
- `OpenFormValidator` (`src/validator.js`): server-side validation of a submission with the renderer's rules. `OpenFormValidator.validateSubmission(schema, answers, { apiOptions })` returns `{ valid, errors, answers }`: the schema is normalised like the renderer does, hidden fields are cleared to a fixed point, formulas recomputed, and the required, pattern and cross-field checks run, plus server-only checks (`invalidType`, `invalidOption`, `itemCount`, `mask`). Errors are `{ key, type, pageIndex }` (plus `itemIndex`/`subKey`/`rowKey`) with no message, to localise from `type`. `answers` is what `getAnswers()` would return. A missing or broken schema throws a `TypeError`. Disabled fields are not in `getAnswers()`: the host merges its own values for prefilled/disabled fields before validating. Standalone like the other scripts: no DOM, no dependencies, `require()` or a script tag. JSON conformance vectors in `conformance/` for ports to other languages. See "Server-side validation" in the Integration Guide.

### Fixed
- Repeater sub-fields on a page not drawn yet were reported as `required` even when filled (#29).
- Repeater items on a page not drawn yet now get their sub-fields' default values on `render()`, as the items of the first page always did, so `getAnswers()`, rules and validation no longer depend on which page was opened (an empty item gave `{}` instead of `{ "name": "" }`).
- A `header` or `paragraph` inside a repeater no longer adds an `"undefined": ""` entry to each drawn item's answer.

### Changed
- **Behaviour change:** fields hidden by a field or section rule are now reset on every page, not only on the page being shown, and the reset is repeated until nothing changes (formulas included; a hidden calculated field stays `null`). Before, a field hidden on a page not yet opened kept its stale answer and rules elsewhere still read it; for example a required field shown by that stale answer blocked validation. `onFileRemoved` fires with reason `"hidden"` for such fields too. See "Hidden answers are cleared on every page, until stable" in the Schema Reference.

## [1.6.0] - 2026-11-06

### Added
- `capture` on `file` fields: `"picker"` (default), `"camera"` (browser camera through the standard `capture` attribute) or `"host"` (the host app captures the file, for example with a Cordova or Capacitor camera plugin, so it never passes through JavaScript). New renderer option `captureProvider(field, { locale, signal, onProgress })`; it resolves to the same reference as `uploadProvider`. Without a provider a `"host"` field falls back to the file picker.
- Builder: a "Capture" select in the properties of a file field.
- `validateSchema` checks `capture` (`invalid-capture`).

## [1.5.3] - 2026-11-05

### Fixed
- A callback that throws no longer breaks the component: the builder keeps redrawing after an `onSchemaChange` error, and the renderer keeps working after an error in `onFieldChange`, `onPageChange` or `onValidationError`. The error is logged to the console.

## [1.5.2] - 2026-11-04

### Fixed
- Repeater item rows that render nothing no longer leave an empty gap; item rows collapse and keep their columns in place exactly like top-level rows, also in read-only view and `print()`.

## [1.5.1] - 2026-11-04

### Documentation
- Documentation refresh; repository icon and social preview image.
- New README with a quick start, and this changelog.
- Schema Reference: complete renderer options and methods summary; `matrix` is not supported inside a `repeater`; rules on repeater sub-fields are written in the JSON (the builder hides the rules panel for them); `gte` / `lte` aliases.
- OutSystems guide: save with `getSchema()` / `markSaved()`, empty number answers are `null`, full option and method lists.

No change to the component code.

## [1.5.0] - 2026-11-04

### Added
- Page branching: pages accept `conditionalRules` (visibility). Hidden pages are skipped by navigation, step tabs, validation and `print()`. New `getVisiblePages()`; `goToPage()` returns `false` for a hidden page.
- Drafts: `getDraft()`, `restoreDraft()`, `clearDraft()`, `onDraftChange`, built-in `draftStorage` (`'local'`, `'session'` or an adapter), `draftKey` and `resumeDraft: 'ask' | 'auto' | 'never'`.
- 14 more design tokens (59 `--of-*` tokens in total).
- `AI_SCHEMA_PROMPT.md`, a system prompt for drafting schemas with an AI assistant.

### Changed
- Default error colour `#d43838` (was `#db3c3c`) so error text meets WCAG AA on white.

## [1.4.0] - 2026-11-04

### Added
- `uploadProvider(file, { field, locale, signal, onProgress })`: files go to your backend or upload queue and the answer holds only a small reference. Progress, cancel and retry.
- `onFileRemoved(reference, { field, reason })` so you can delete removed files on your server.

## [1.3.0] - 2026-11-04

### Added
- Builder options: `schema`, `fieldTypes`, `readOnly`, `locales`, `confirm`, `prompt`.
- Every built-in text is translatable in both components (English, pt-BR, es-ES).

### Changed
- Repeater sub-fields evaluate their own `conditionalRules` per item.
- Calculated number fields show the locale number format.
- Masks: `a` accepts any Unicode letter, `*` any letter or digit.
- Dropped files are checked against `acceptedTypes`.
- The builder uses its own accessible dialogs instead of `window.confirm` / `window.prompt`.

### Fixed
- pt-BR dictionary when the locale is set in the constructor; signature pad sharpness and performance; masks inside repeaters.

## [1.2.0] - 2026-11-04

### Added
- Renderer API: `validate()`, `submit()`, `getAnswers()`, `setValue()`, `goToPage()`, `onPageChange`, `onValidationError`, `idPrefix`.
- Builder API: `getSchema()`, `isDirty()`, `markSaved()`.
- `schemaVersion` with migrations, and `validateSchema()` on both classes.
- TypeScript declarations (`src/openforms.d.ts`), built-in SVG icons, safe double loading and `require()` support.

### Changed
- `number` answers are numbers, or `null` when empty.
- `onFieldChange(answers, changedKey)` receives a copy; `render()` never modifies your objects.
- Formulas use a dedicated parser instead of `new Function` (works under a strict Content-Security-Policy).
- CSS is scoped to OpenForms and its tokens are namespaced `--of-*`; nothing on the host page is styled.
- No external requests by default: the handwriting font is opt-in through `handwritingFontUrl`.

## [1.1.1] - 2026-11-04

### Documentation
- The OutSystems integration guide is published, with corrected `$actions` usage and file answer shapes.

## [1.1.0] - 2026-11-04

### Added
- `renderer.print({ title })`: client-side print and "Save as PDF".
- `optionsProvider(field, { locale, readOnly })` for options loaded from your API.
- `destroy()` on both classes, and `VERSION` on both classes.

### Changed
- `optionsType: 'api'` no longer shows mock options; `paragraph` is plain text.
- The builder keeps rules consistent when a field is renamed or deleted.

### Security
- HTML escaping of every schema and user string in both components.

## [1.0.7] - 2026-07-04

### Added
- Builder translations for the rules and validation panels; `builder-translations.json` and `renderer-translations.json`.

## [1.0.6] - 2026-07-03

### Added
- Visual editors for static options, cross-field validations and field-to-field rule comparisons; hidden calculated fields (`isVisibleOnForm`).

### Fixed
- Repeater values kept when items are added or removed; date comparisons; listener leaks in the live preview; validation of pages that are not visible.

## [1.0.5] - 2026-06-28

### Added
- `customization.md`, the theming guide.

## [1.0.4] - 2026-06-25

### Changed
- File sizes are formatted in the renderer; long titles no longer overflow in the builder.

## [1.0.3] - 2026-06-15

### Fixed
- Signature and file fields inside repeaters.

### Changed
- The builder hides the rules panel for fields inside a repeater.

## [1.0.2] - 2026-06-14

First published release of the builder and renderer (see the [1.0.0 release](https://github.com/henriquefps/open-forms/releases)).

## [1.0.0] - 2026-06-14

Initial tag.

[1.5.3]: https://github.com/henriquefps/open-forms/releases/tag/1.5.3
[1.5.2]: https://github.com/henriquefps/open-forms/releases/tag/1.5.2
[1.5.1]: https://github.com/henriquefps/open-forms/releases/tag/1.5.1
[1.5.0]: https://github.com/henriquefps/open-forms/releases/tag/1.5.0
[1.4.0]: https://github.com/henriquefps/open-forms/releases/tag/1.4.0
[1.3.0]: https://github.com/henriquefps/open-forms/releases/tag/1.3.0
[1.2.0]: https://github.com/henriquefps/open-forms/releases/tag/1.2.0
[1.1.1]: https://github.com/henriquefps/open-forms/releases/tag/1.1.1
[1.1.0]: https://github.com/henriquefps/open-forms/releases/tag/1.1.0
[1.0.7]: https://github.com/henriquefps/open-forms/releases/tag/1.0.7
[1.0.6]: https://github.com/henriquefps/open-forms/releases/tag/1.0.6
[1.0.5]: https://github.com/henriquefps/open-forms/releases/tag/1.0.5
[1.0.4]: https://github.com/henriquefps/open-forms/releases/tag/1.0.4
[1.0.3]: https://github.com/henriquefps/open-forms/releases/tag/1.0.3
[1.0.2]: https://github.com/henriquefps/open-forms/releases/tag/1.0.2
[1.0.0]: https://github.com/henriquefps/open-forms/tree/1.0.0
