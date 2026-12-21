import { I18nService, normalizeLanguage } from './i18n.service';

describe('normalizeLanguage', () => {
  it('maps supported variants and falls back to English', () => {
    expect(normalizeLanguage('es-MX')).toBe('es');
    expect(normalizeLanguage('ES')).toBe('es');
    expect(normalizeLanguage('fr')).toBe('en');
    expect(normalizeLanguage(undefined)).toBe('en');
  });
});

describe('I18nService', () => {
  const service = new I18nService();

  it('exposes the current language normalized', () => {
    expect(service.getCurrentLanguage('es-AR')).toBe('es');
    expect(service.getCurrentLanguage('de')).toBe('en');
  });

  it('translates known keys in both languages', () => {
    expect(service.translate('en', 'common.yes')).toBe('Yes');
    expect(service.translate('es', 'common.yes')).toBe('Sí');
  });

  it('returns the key when the translation does not exist', () => {
    expect(service.translate('en', 'does.not.exist')).toBe('does.not.exist');
  });

  it('interpolates parameters into the template', () => {
    const message = service.translate('en', 'common.pageOf', { page: 2, totalPages: 5 });

    expect(message).toContain('2');
    expect(message).toContain('5');
  });

  it('exposes the full dictionary for a language', () => {
    expect(service.getTranslations('en')).toEqual(expect.objectContaining({ 'common.yes': 'Yes' }));
  });
});
