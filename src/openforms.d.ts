/**
 * Type declarations for OpenForms (OpenFormBuilder / OpenFormRenderer / OpenFormValidator).
 *
 * Load with a plain <script> tag (the classes become globals) or `require()` / `import` them
 * from a bundler. Reference this file from TypeScript with, for example:
 *
 *   /// <reference types="./openforms" />          (local copy next to your sources)
 *   /// <reference path="https://cdn.jsdelivr.net/gh/henriquefps/open-forms@1.8.0/src/openforms.d.ts" />
 *
 * Hand-written to match src/builder.js, src/renderer.js and src/validator.js; SCHEMA_REFERENCE.md is the
 * prose reference for the schema.
 */

// ---------------------------------------------------------------------------
// Schema
// ---------------------------------------------------------------------------

export type FieldType =
  | 'header' | 'paragraph' | 'text' | 'textarea' | 'number' | 'date' | 'boolean'
  | 'dropdown' | 'radio' | 'checkbox' | 'signature' | 'file' | 'repeater' | 'matrix';

export type ConditionOperator =
  | 'equals' | 'notEquals' | 'contains' | 'notContains'
  | 'greaterThan' | 'greaterThanOrEquals' | 'gte'
  | 'lessThan' | 'lessThanOrEquals' | 'lte';

export interface Condition {
  /** The field whose current answer is checked. */
  dependentFieldKey: string;
  operator: ConditionOperator;
  /** `"value"` (default) compares against `equalsValue`; `"field"` against `compareToFieldKey`. */
  compareMode?: 'value' | 'field';
  equalsValue?: unknown;
  compareToFieldKey?: string;
}

/** Satisfied when ANY of its conditions is satisfied (OR). */
export interface AndGroup {
  conditions: Condition[];
}

/** Satisfied when EVERY group is satisfied (AND between groups). */
export interface ConditionalRule {
  /** Sections only use `"visibility"`. */
  targetProperty: 'visibility' | 'required' | 'disabled';
  andGroups: AndGroup[];
}

export interface CrossFieldRule {
  ruleId: string;
  /** Keys of the fields marked invalid when the rule fires. */
  targetFields: string[];
  /** The rule blocks submission when every group is satisfied. An empty array is inert. */
  andGroups?: AndGroup[];
  /** Legacy free-text rule such as `"{endDate} >= {startDate}"`. */
  expression?: string;
  errorMessage?: string;
}

export interface FieldOption {
  label: string;
  value: string;
}

export interface MatrixRow {
  key: string;
  label: string;
}

export interface Field {
  id?: string;
  /** Answer key. Absent on `header` / `paragraph`. */
  key?: string;
  type: FieldType;
  label?: string;
  required?: boolean;
  disabled?: boolean;
  conditionalRules?: ConditionalRule[];
  placeholder?: string;
  /** header: optional subtitle. */
  subtitle?: string;
  /** text/number: `9` = digit, `a` = letter, `*` = alphanumeric. */
  mask?: string;
  maskCleanValue?: boolean;
  validationRegex?: string;
  /** text: shown when `validationRegex` does not match. */
  errorMessage?: string;
  /** Any input field: shown when it is required and empty, instead of the built-in text. */
  requiredMessage?: string;
  /** boolean */
  defaultValue?: boolean;
  /** number */
  isCalculated?: boolean;
  formulaExpression?: string;
  isVisibleOnForm?: boolean;
  /** dropdown / radio / checkbox / matrix */
  optionsType?: 'static' | 'api';
  options?: FieldOption[];
  /** Identifier handed to `optionsProvider` when `optionsType` is `"api"`. */
  optionsUrl?: string;
  /** matrix */
  matrixRows?: MatrixRow[];
  /** repeater */
  minItems?: number;
  maxItems?: number;
  addButtonLabel?: string;
  rows?: Row[];
  /** file */
  acceptedTypes?: string;
  useNativeCamera?: boolean;
  /**
   * How the file is obtained: `"picker"` (default, the file picker), `"camera"` (browser camera,
   * `capture="environment"` on the input) or `"host"` (the host app captures it through the
   * renderer's `captureProvider`; without one the picker is used).
   */
  capture?: FileCaptureMode;
  nativeCameraSource?: 'camera' | 'photos' | 'prompt';
  maxFileSizeMB?: number;
  fileRequirementsText?: string;
  /** file: several files in one question. The answer is then an array of files (`[]` when empty). */
  multiple?: boolean;
  /** file with `multiple`: most files it takes (integer, 1 or more). Absent: no limit. */
  maxFiles?: number;
  /** signature: which mode opens first, drawing (default) or typing the name. */
  signatureMode?: 'draw' | 'type';
}

export interface Column {
  /** Grid span out of 12 (integer 1-12). */
  width: number;
  field?: Field;
}

export interface Row {
  rowId?: string;
  columns: Column[];
}

export interface Section {
  sectionId?: string;
  title?: string;
  conditionalRules?: ConditionalRule[];
  rows: Row[];
}

export interface Page {
  pageId?: string;
  title?: string;
  /**
   * Page branching: only `targetProperty: 'visibility'` rules apply to a page. A hidden page is
   * skipped by Next/Previous, has no step tab, is not validated and adds nothing to `getAnswers()`.
   * Rules should depend on fields of earlier pages.
   */
  conditionalRules?: ConditionalRule[];
  sections: Section[];
}

/** Per-locale display text. Structural properties (keys, types, operators) are not translatable. */
export interface LocaleTranslations {
  form?: { formTitle?: string; formDescription?: string };
  pages?: Record<string, { title?: string }>;
  sections?: Record<string, { title?: string }>;
  fields?: Record<string, {
    label?: string;
    placeholder?: string;
    subtitle?: string;
    errorMessage?: string;
    requiredMessage?: string;
    options?: Record<string, string>;
    [property: string]: unknown;
  }>;
  crossFieldRules?: Record<string, { errorMessage?: string }>;
}

export interface FormSchema {
  /** Format version (currently 2). Written by the builder; absent means version 1. */
  schemaVersion?: number;
  /** Optional stable identifier of the form, set by the host. Used only for the default draft storage key and stored in drafts. */
  formId?: string;
  formTitle?: string;
  formDescription?: string;
  pages?: Page[];
  crossFieldRules?: CrossFieldRule[];
  translations?: Record<string, LocaleTranslations>;
}

/** Submitted values, keyed by field `key`. */
export type FormAnswers = Record<string, any>;

export interface FileAnswer {
  name: string;
  size: number;
  type: string;
  /** base64 data URL */
  content: string;
}

/** The `capture` option of a `file` field. */
export type FileCaptureMode = 'picker' | 'camera' | 'host';

/**
 * What a file field holds when the renderer has an `uploadProvider`: the reference the host
 * returned, never the file's content. Extra host-defined keys are kept as they are.
 */
export interface FileReference {
  name: string;
  size: number;
  type: string;
  /** Where the file can be previewed/downloaded. Only `https:`, `http:`, `blob:` and `data:` URLs are used. */
  url?: string;
  /** Host-side identifier (record id, storage key, local queue id, ...). */
  id?: string | number;
  [extra: string]: unknown;
}

// ---------------------------------------------------------------------------
// Validation results
// ---------------------------------------------------------------------------

export interface SchemaIssue {
  path: string;
  code: string;
  message: string;
}

export interface SchemaValidationResult {
  valid: boolean;
  errors: SchemaIssue[];
  warnings: SchemaIssue[];
}

export interface ValidationError {
  key: string;
  message: string;
  pageIndex: number;
  /** `"required"`, `"pattern"`, `"crossField"`, `"uploadPending"` (a file is still uploading), `"uploadFailed"` (a file that failed is still in the question) or `"itemCount"` (more files than `maxFiles`). */
  type: string;
  /** Set for errors inside a repeater item. */
  itemIndex?: number;
  subKey?: string;
}

export interface ValidationResult {
  valid: boolean;
  errors: ValidationError[];
}

export interface SubmitResult {
  submitted: boolean;
  answers?: FormAnswers;
  errors: ValidationError[];
  /** Set when `onSubmit` threw or its promise rejected. */
  error?: unknown;
}

// ---------------------------------------------------------------------------
// Renderer
// ---------------------------------------------------------------------------

export interface OptionsProviderContext {
  locale: string;
  readOnly: boolean;
}

export type OptionsProvider = (
  field: Field,
  context: OptionsProviderContext
) => Promise<FieldOption[]> | FieldOption[];

/**
 * Why a reference left the form: `removed` (the user deleted it), `replaced` (a new upload took its
 * place), `hidden` (a rule hid the field and its answer was reset), `itemRemoved` (its repeater item
 * was deleted) or `discarded` (an upload resolved after it was aborted; it was never an answer).
 */
export type FileRemovedReason = 'removed' | 'replaced' | 'hidden' | 'itemRemoved' | 'discarded';

export interface FileRemovedContext {
  /** The schema field (for a repeater sub-field: its own key, plus `repeater: { key, itemIndex }`). */
  field: Field & { repeater?: { key: string; itemIndex: number } };
  reason: FileRemovedReason;
  /** Position of the file in the answer it left (`0` for a field without `multiple`). Absent with `reason: 'discarded'`: that file was never in the answer. */
  index?: number;
}

export interface BeforeFileRemoveContext {
  /** The schema field (for a repeater sub-field: its own key, plus `repeater: { key, itemIndex }`). */
  field: Field & { repeater?: { key: string; itemIndex: number } };
  /** Position of the file in the answer (`0` for a field without `multiple`). */
  index: number;
}

export interface UploadProviderContext {
  /** The schema field (for a repeater sub-field: its own key, plus `repeater: { key, itemIndex }`). */
  field: Field & { repeater?: { key: string; itemIndex: number } };
  locale: string;
  /** Aborted when the user cancels, the form is re-rendered or `destroy()` runs. */
  signal: AbortSignal;
  /** Optional: report progress as a fraction between 0 and 1. */
  onProgress: (fraction: number) => void;
}

/** Uploads one file outside the form's memory; resolves to the reference to store as the answer. */
export type UploadProvider = (file: File | Blob, context: UploadProviderContext) => Promise<FileReference>;

/** Context handed to `captureProvider`: same as the upload context, minus the file (the host obtains it). */
export type CaptureProviderContext = UploadProviderContext;

/**
 * Lets the host app capture the file of a `capture: "host"` field (e.g. with a Cordova/Capacitor
 * camera plugin) and resolve to its reference; the content never passes through JavaScript.
 * Resolve to `null` (or `undefined`), or reject with an error whose `name` is `"AbortError"`, when the
 * person cancelled: the field stays as it was. Any other rejection is a failed file, which blocks the form.
 */
export type CaptureProvider = (field: UploadProviderContext['field'], context: CaptureProviderContext) => Promise<FileReference | null | undefined>;

/** Where the form is, for a host that draws its own Back/Next/Send. */
export interface NavigationState {
  /** Absolute page index (position in `pages`). */
  pageIndex: number;
  /** First / last among the visible pages (pages hidden by a rule do not count). */
  isFirstPage: boolean;
  isLastPage: boolean;
  /** `render()`, a page change, a restored draft, or an answer whose rules changed `isFirstPage` / `isLastPage`. */
  reason: 'render' | 'page' | 'draft' | 'rules';
}

/** What an `onMessage` text is about. */
export interface MessageContext {
  reason?: 'validation' | 'submitted' | 'submitFailed' | 'fileType' | 'fileSize' | 'maxFiles';
  /** `validation`: the errors that blocked the action on the page being shown. */
  errors?: ValidationError[];
  /** `submitFailed`: what `onSubmit` threw or rejected with. */
  error?: unknown;
  /** `fileType` / `fileSize` / `maxFiles`: the field's key. */
  key?: string;
}

export interface OpenFormRendererOptions {
  containerEl: HTMLElement;
  /**
   * Fired on a successful validated submit. May return a promise: the form stays in its sending
   * state until it settles, and a rejection with a string shows that text
   * (anything else, an `Error` included, shows the translated `submitErrorToast`).
   */
  onSubmit?: (answers: FormAnswers) => void | Promise<unknown>;
  /** Fired on every answer change. `changedKey` is the public field key. */
  onFieldChange?: (answers: FormAnswers, changedKey: string) => void;
  /** Fired after the visible page changes. `index` is the absolute page index (position in `pages`). */
  onPageChange?: (index: number, page: Page) => void;
  /** Fired when validation blocks an action. */
  onValidationError?: (errors: ValidationError[]) => void;
  /** Overrides the built-in UI string dictionary (not form content). */
  translations?: Record<string, string>;
  /** Initial locale, default `"default"`. */
  locale?: string;
  optionsProvider?: OptionsProvider;
  /**
   * Uploads `file` fields' files through the host instead of reading them into Base64 in memory.
   * The answer then holds only the resolved `FileReference`.
   */
  uploadProvider?: UploadProvider;
  /**
   * Captures the file of `file` fields with `capture: "host"`. Resolves to the same reference an
   * `uploadProvider` returns (`name` falls back to the field label). Without it those fields use the picker.
   */
  captureProvider?: CaptureProvider;
  /**
   * Fired when an uploaded file leaves the form, so the host can delete it server-side. Errors are logged.
   * Never fired for Base64 (no `uploadProvider`) answers.
   */
  onFileRemoved?: (reference: FileReference, context: FileRemovedContext) => void | Promise<unknown>;
  /**
   * Asked before the user's delete button removes a file, Base64 or reference. Return `false`, or a
   * promise that resolves `false`, to keep it. A throw or rejection also keeps it (logged).
   */
  onBeforeFileRemove?: (file: FileAnswer | FileReference, context: BeforeFileRemoveContext) => boolean | void | Promise<boolean | void>;
  /** Prefix for every generated DOM id (default: unique `ofr<N>-`). */
  idPrefix?: string;
  /** Stylesheet URL for the handwriting font used by typed signatures (e.g. Caveat). */
  handwritingFontUrl?: string;
  /** Fired (debounced by `draftDebounceMs`) after a real change: answer edit, page change, upload completed/removed. Never by `render()` / `restoreDraft()`. */
  onDraftChange?: (draft: FormDraft) => void;
  /** Debounce for `onDraftChange` and `draftStorage` saves, in ms. Default `800`. */
  draftDebounceMs?: number;
  /** Built-in persistence of the draft: `'local'`, `'session'` or your own adapter. */
  draftStorage?: 'local' | 'session' | DraftStorageAdapter;
  /** Storage key. Default derived from the schema's `formId` (or `formTitle`) and `schemaVersion`. */
  draftKey?: string;
  /** What `render()` does with a stored draft: ask (default), restore silently, or ignore it. */
  resumeDraft?: 'ask' | 'auto' | 'never';
  /** Fired with the draft after it was restored (silently, from the prompt or through `restoreDraft()`). */
  onDraftRestored?: (draft: FormDraft) => void;
  /** `false` hides the Previous/Next/Submit bar; use `next()`, `previous()` and `submit()`. Enter in a text field then does nothing. Default `true`. */
  showNavigation?: boolean;
  /** Fired after every `render()`, page change and restored draft, and when an answer makes the page in view become, or stop being, the first or last visible one. */
  onNavigationChange?: (navigation: NavigationState) => void;
  /** When fields are marked wrong: on Next/Submit (default), also when a field is left, or also on every change. */
  validateOn?: 'submit' | 'blur' | 'change';
  /** Receives every message; the renderer then shows no toast of its own. */
  onMessage?: (text: string, type: 'error' | 'success', context: MessageContext) => void;
}

/** A form in progress, as returned by `getDraft()` and accepted by `restoreDraft()`. */
export interface FormDraft {
  version: 1;
  schemaVersion: number;
  formId?: string;
  /** Every field's answer, including fields currently hidden or disabled. */
  answers: FormAnswers;
  /** Mode and typed name of the signatures the person used; `itemIndex` and `subKey` inside a repeater item. */
  signatures?: Array<{ key: string; itemIndex?: number; subKey?: string; mode: 'draw' | 'type'; name: string }>;
  pageIndex: number;
  /** ISO 8601 timestamp. */
  savedAt: string;
  complete: false;
}

/** Storage for drafts. Each method may return a promise. `value` is the draft as a JSON string; `get` may return that string or the draft object. */
export interface DraftStorageAdapter {
  get(key: string): string | FormDraft | null | undefined | Promise<string | FormDraft | null | undefined>;
  set(key: string, value: string): unknown;
  remove(key: string): unknown;
}

export interface PrintOptions {
  /** Document title while the print dialog is open. Defaults to the form title. */
  title?: string;
}

export class OpenFormRenderer {
  static readonly VERSION: string;
  static readonly SCHEMA_VERSION: number;
  static readonly FIELD_TYPES: FieldType[];
  static readonly CONDITION_OPERATORS: ConditionOperator[];
  static readonly HANDWRITING_FONT_STACK: string;

  constructor(options: OpenFormRendererOptions);

  /** Live internal answers object (prefer `getAnswers()`). */
  answers: FormAnswers;
  locale: string;

  static escapeHtml(value: unknown): string;
  static validateSchema(schema: unknown): SchemaValidationResult;

  /** Renders (or re-renders in place). Schema and answers are copied, never modified. */
  render(schema: FormSchema | null, answers?: FormAnswers | null, readOnly?: boolean): void;
  /** Without toasts, callbacks or focus changes (`showErrors` marks the wrong fields; default false). The whole form, one page (absolute index) or one top-level field. `{ valid: false, errors: [] }` when there is no such page or field. */
  validate(options?: { page?: number; key?: string; showErrors?: boolean }): ValidationResult;
  submit(): Promise<SubmitResult>;
  getAnswers(): FormAnswers;
  /** Returns false when no answerable field has that key. A `multiple` file field keeps its uploads in flight or failed. */
  setValue(key: string, value: unknown): boolean;
  /** Returns true if the page was shown. False for an out-of-range index, a page hidden by its rules, or when forward validation blocks the move (the first wrong page on the way is then shown instead). */
  goToPage(index: number): boolean;
  /** Same as the Next button. False when validation blocks it (never in read-only mode) or on the last page. */
  next(): boolean;
  /** Same as the Previous button. False on the first page. */
  previous(): boolean;
  /** Whether the current page is the first visible one. */
  isFirstPage(): boolean;
  /** Whether the current page is the last visible one. */
  isLastPage(): boolean;
  /** Focuses a top-level field, opening its page (without validation). False when it is not shown or does not exist. */
  focusField(key: string): boolean;
  /** Absolute indices of the pages not hidden by a page rule, in order. Empty before `render()` / after `destroy()`. */
  getVisiblePages(): number[];
  /** The in-progress record (null before `render()` / after `destroy()`). Never includes uploads in flight. */
  getDraft(): FormDraft | null;
  /** Restores answers and the saved page (no validation; only `onDraftRestored` fires). Returns false for an unusable draft. */
  restoreDraft(draft: FormDraft | string): boolean;
  /** Deletes the stored draft (when `draftStorage` is set) and cancels a pending save. */
  clearDraft(): Promise<void>;
  setLocale(locale: string): void;
  print(options?: PrintOptions): void;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Builder
// ---------------------------------------------------------------------------

export interface OpenFormBuilderOptions {
  containerEl: HTMLElement;
  /** Fired on every schema mutation with a copy of the schema. */
  onSchemaChange?: (schema: FormSchema) => void;
  /**
   * Overrides the built-in UI string dictionary (every key is listed in docs/builder-translations.json).
   * `{name}` placeholders are filled by the builder; `*One` / `*Other` keys are the singular/plural pair.
   */
  translations?: Record<string, string>;
  /** Schema to start from (cloned). Same as `loadSchema()` right after construction, without undo history. */
  schema?: FormSchema;
  /** Allow-list of field types offered in the palette. Default: all of `OpenFormBuilder.FIELD_TYPES`. Unknown types are ignored. */
  fieldTypes?: FieldType[];
  /** View-only: no palette, no drag, no editing, read-only Properties panel, no undo/redo shortcuts. Default `false`. */
  readOnly?: boolean;
  /** Languages offered in the "Editing Language" switcher (the base language is always first). Replaces the built-in list (pt-BR, en-US, es-ES). */
  locales?: BuilderLocale[];
  /** Replaces the built-in confirm dialog. Resolve `true` to proceed; anything else (or a throw) counts as "no". */
  confirm?: (message: string) => boolean | Promise<boolean>;
  /** Replaces the built-in prompt dialog. Resolve the typed text, or `null` to cancel. */
  prompt?: (message: string, defaultValue: string) => string | null | Promise<string | null>;
}

export interface BuilderLocale {
  /** BCP 47-style code stored as the key under `schema.translations`. */
  code: string;
  /** Text shown in the switcher (defaults to `code`). */
  label?: string;
}

export class OpenFormBuilder {
  static readonly VERSION: string;
  static readonly SCHEMA_VERSION: number;
  static readonly FIELD_TYPES: FieldType[];
  static readonly CONDITION_OPERATORS: ConditionOperator[];

  constructor(options: OpenFormBuilderOptions);

  /** Current schema (read anytime; prefer `getSchema()` for a safe copy). */
  schema: FormSchema;
  /** Whether this builder was created with `readOnly: true`. */
  readOnly: boolean;
  /** The `fieldTypes` allow-list, or `null` when every type is allowed. */
  allowedFieldTypes: FieldType[] | null;
  /** The locales offered in the switcher (without the base language). */
  locales: BuilderLocale[];

  static escapeHtml(value: unknown): string;
  static validateSchema(schema: unknown): SchemaValidationResult;

  /** Pass `null` / `{}` for a blank canvas. */
  loadSchema(schema: FormSchema | null): void;
  /** Deep copy of the current schema. */
  getSchema(): FormSchema;
  /** True when the schema differs from the last `loadSchema()` / `markSaved()`. */
  isDirty(): boolean;
  markSaved(): void;
  undo(): void;
  redo(): void;
  /** Asks for confirmation through the `confirm` hook or the built-in dialog. */
  confirm(message: string): Promise<boolean>;
  /** Asks for text through the `prompt` hook or the built-in dialog; `null` when cancelled. */
  prompt(message: string, defaultValue?: string): Promise<string | null>;
  /** True when the palette offers `type` (always false in read-only mode). */
  isFieldTypeAllowed(type: FieldType): boolean;
  destroy(): void;
}

// ---------------------------------------------------------------------------
// Server-side validator (src/validator.js)
// ---------------------------------------------------------------------------

/**
 * Error types of `OpenFormValidator.validateSubmission`: the renderer's `required`, `pattern` and
 * `crossField`, plus the server-only `invalidType` (value shape), `invalidOption` (not one of the
 * field's options), `itemCount` (repeater length outside minItems..maxItems, or more files than maxFiles) and `mask` (not what
 * the renderer stores for the field's mask).
 */
export type SubmissionErrorType = 'required' | 'pattern' | 'crossField' | 'invalidType' | 'invalidOption' | 'itemCount' | 'mask';

/** One problem in a submission. No message: localise from `type`. */
export interface SubmissionError {
  /** Field key (the repeater's key for an error inside an item). */
  key: string;
  type: SubmissionErrorType;
  /** Absolute index of the page holding the field. */
  pageIndex: number;
  /** Repeater item, for errors inside an item. */
  itemIndex?: number;
  /** Sub-field key inside the item (absent when the item itself is not an object). */
  subKey?: string;
  /** Matrix row, for a row whose value is of the wrong type or not an option. */
  rowKey?: string;
}

export interface SubmissionValidationResult {
  valid: boolean;
  errors: SubmissionError[];
  /** What the renderer's getAnswers() returns for the settled answers (visible, enabled fields only). */
  answers: FormAnswers;
}

export interface ValidateSubmissionOptions {
  /** Options already resolved by the host for `optionsType: 'api'` fields, by field key (sub-field key inside a repeater). */
  apiOptions?: Record<string, Array<{ value: unknown; label?: string }>>;
}

/** Re-checks a submission on the server with the renderer's rules. Pure and synchronous, no DOM. */
export class OpenFormValidator {
  static readonly VERSION: string;
  static readonly SCHEMA_VERSION: number;
  static readonly MAX_RULE_PASSES: number;
  static readonly FIELD_TYPES: FieldType[];
  static readonly ERROR_TYPES: SubmissionErrorType[];

  /**
   * `answers` is untrusted: anything but a plain object counts as `{}`. Inputs are not modified.
   * Merge your own values for prefilled/disabled fields over `answers` first (they are not in getAnswers()).
   * @throws TypeError when `schema` is not an object with a non-empty `pages` array (or legacy `rows`).
   */
  static validateSubmission(schema: FormSchema | null, answers: unknown, options?: ValidateSubmissionOptions): SubmissionValidationResult;
  /** A normalised deep copy, exactly as the renderer normalises (migrations, defaults). */
  static normalizeSchema(schema: unknown): FormSchema;
  /** The CSP-safe evaluator used for formulas and legacy expression rules. Throws on invalid syntax. */
  static evaluateExpression(source: string): unknown;
  /** The value the renderer stores when `value` is typed into a masked text/number field. */
  static maskedValue(field: Field, value: unknown): unknown;
  static applyMask(value: string, mask: string): string;
  static getCleanValue(value: string, mask: string): string;
  /** A `number` answer as the renderer stores it (number, or null when empty). */
  static toNumberAnswer(value: unknown): number | null | unknown;
  /** `multiple`: the value of a field with `multiple`, an array. */
  static hasFileAnswer(value: unknown, multiple?: boolean): boolean;
  static hasSignatureAnswer(value: unknown): boolean;
  static deepClone<T>(value: T): T;
}

declare global {
  interface Window {
    OpenFormRenderer?: typeof OpenFormRenderer;
    OpenFormBuilder?: typeof OpenFormBuilder;
    OpenFormValidator?: typeof OpenFormValidator;
  }
}
