// @vitest-environment jsdom
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render } from '@testing-library/react';

vi.mock('../src/context/LanguageContext', () => ({ useLanguage: () => ({ language: 'fr' }) }));
vi.mock('../src/context/ThemeContext', () => ({
  useTheme: () => ({ theme: 'light', resolved: 'light', setTheme: vi.fn() }),
}));
vi.mock('../src/utils/designRuntime', () => ({ useDesignScript: () => undefined }));
vi.mock('../src/components/shared/MIcon', () => ({ default: () => <span aria-hidden="true" /> }));
vi.mock('../src/components/settings/ParametresPanel', () => ({ default: () => <div data-testid="parametres-panel" /> }));
vi.mock('../src/components/layout/admin/AdminLayout', () => ({
  default: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('@tanstack/react-router', () => ({
  Link: ({ to, children, ...rest }: { to: string; children?: ReactNode }) => (
    <a href={to} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock('../src/services/api', () => ({
  adminApi: {
    getZones: vi.fn().mockResolvedValue({ data: [] }),
  },
}));

import AdminParametresPage from '../src/pages/admin/AdminParametresPage';

describe('AdminParametresPage — onglet commissions unifié', () => {
  beforeEach(() => {
    localStorage.setItem('tokpa_lang', 'fr');
  });

  it('réunit les trois catégories de tarifs en une seule catégorie et supprime le forfait fixe quai', () => {
    const { container } = render(<AdminParametresPage />);
    expect(container.querySelector('[data-testid="parametres-panel"]')).toBeNull();
    const tabCommissions = container.querySelector('#tab-commissions');
    expect(tabCommissions).toBeTruthy();

    const text = tabCommissions?.textContent ?? '';
    expect(text).toContain('Commission Ventes TOKPa');
    expect(text).toContain('Commission globale');
    expect(text).toContain('Taux unique');
    expect(text).not.toContain('Maraîchers & Vivriers');
    expect(text).not.toContain('Articles & Textiles Wax');

    expect(text).not.toContain('Forfait fixe de départ quai');
    expect(text).not.toContain('Prise en charge minimale par colis');
    expect(text).toContain('Indemnité kilométrique additionnelle');
    expect(text).toContain('FCFA/km');

    const tabDelivery = container.querySelector('#tab-delivery');
    expect(tabDelivery).toBeTruthy();
    const deliveryText = tabDelivery?.textContent ?? '';
    expect(deliveryText).toContain('Grille Tarifaire par Zone de Livraison');
    expect(deliveryText).not.toContain('Options de Livraison');
    expect(deliveryText).not.toContain('Majorations & Climat Urbain');
    expect(deliveryText).not.toContain('Périmètre Limite & Délai Maximal');

    const tabNotifications = container.querySelector('#tab-notifications');
    expect(tabNotifications).toBeTruthy();
    const notifText = tabNotifications?.textContent ?? '';
    expect(notifText).toContain('Alerte Engorgement');
    expect(notifText).not.toContain('Alerte Engorgement Marché Dantokpa');

    const tabMarket = container.querySelector('#tab-market');
    expect(tabMarket).toBeTruthy();
    const marketText = tabMarket?.textContent ?? '';
    expect(marketText).toContain('Ouverture des Commandes en Ligne');
    expect(marketText).not.toContain('Configuration Territoriale');
    expect(marketText).not.toContain('Devise & Territoire');
  });
});
