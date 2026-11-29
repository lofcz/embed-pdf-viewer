export { i18nPlugin } from './i18n.plugin';
export { i18nState, type I18nState } from './state';
export * from './contract';
export { negotiateLocale } from './negotiate';
// The pure lookup core — exported for tests and for hosts that translate
// outside a kernel (e.g. rendering an email from the same packs).
export { translate } from './translate';
export type { TranslateResult } from './translate';
// Pre-plugin boot copy: same lookup as `t()`, no kernel required.
export { getStaticTranslation, useStaticTranslation } from './static-translation';
