// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement, type ReactNode } from 'react';

const mocks = vi.hoisted(() => ({
  listLitiges: vi.fn(),
  getLitige: vi.fn(),
  createLitige: vi.fn(),
  addLivreurDeclaration: vi.fn(),
  startMediation: vi.fn(),
  addItem: vi.fn(),
  decide: vi.fn(),
  downloadItem: vi.fn(),
  getOrders: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock('@tanstack/react-router', () => ({
  Link: ({ children, to }: { children: ReactNode; to?: string }) => createElement('a', { href: to }, children),
  useSearch: () => ({}),
}));
vi.mock('../src/services/api', () => ({
  ordersApi: {
    getOrders: (...args: unknown[]) => mocks.getOrders(...args),
  },
}));
vi.mock('../src/services/api/litiges', async () => {
  const actual = await vi.importActual<typeof import('../src/services/api/litiges')>('../src/services/api/litiges');
  return {
    ...actual,
    litigesApi: {
      list: (...args: unknown[]) => mocks.listLitiges(...args),
      get: (...args: unknown[]) => mocks.getLitige(...args),
      create: (...args: unknown[]) => mocks.createLitige(...args),
      addLivreurDeclaration: (...args: unknown[]) => mocks.addLivreurDeclaration(...args),
      startMediation: (...args: unknown[]) => mocks.startMediation(...args),
      addItem: (...args: unknown[]) => mocks.addItem(...args),
      decide: (...args: unknown[]) => mocks.decide(...args),
      downloadItem: (...args: unknown[]) => mocks.downloadItem(...args),
    },
  };
});
vi.mock('../src/components/layout/manager/ManagerLayout', () => ({
  default: ({ children }: { children: ReactNode }) => createElement('div', null, children),
}));
vi.mock('../src/hooks/useRefresh', () => ({
  useGlobalRefreshTick: () => 0,
  silentRefreshActive: () => false,
}));
vi.mock('../src/services/refresh/refreshBus', () => ({
  isLastRefreshBackground: () => false,
}));
vi.mock('react-hot-toast', () => ({
  default: Object.assign(vi.fn(), { success: mocks.toastSuccess, error: mocks.toastError }),
}));

import { LanguageProvider } from '../src/context/LanguageContext';
import LitigesWorkspace from '../src/components/litiges/LitigesWorkspace';
import ManagerLitigesPage from '../src/pages/manager/ManagerLitigesPage';

const baseSummary = {
  id: 16,
  titre: 'Colis incomplet',
  statut: 'attente_declaration_livreur' as const,
  commande_id: 1042,
  client: { id: 2, prenom: 'Kossi', nom: 'Client', telephone: '+2290190000001' },
  livreur: { id: 3, prenom: 'Boris', nom: 'Livreur', telephone: '+2290190000002' },
  gestionnaire: null,
  created_at: '2026-11-16T09:00:00Z',
  contact_started_at: null,
};

beforeEach(() => {
  localStorage.clear();
  localStorage.setItem('tokpa_lang', 'fr');
  vi.clearAllMocks();
});

afterEach(() => cleanup());

describe('Litiges integration', () => {
  it('allows a client to open a dispute on a delivered order and keeps messaging locked until mediation', async () => {
    mocks.listLitiges.mockResolvedValue({
      data: { data: [baseSummary], current_page: 1, last_page: 1, total: 1 },
    });
    mocks.getLitige.mockResolvedValue({
      ...baseSummary,
      declaration_client: 'Il manque deux articles dans le colis.',
      declaration_livreur: null,
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [],
    });
    mocks.getOrders.mockResolvedValue({
      data: [
        { id: 1042, statut: 'livre', montant_total: 5500, livreur: { id: 3, nom_complet: 'Boris Livreur' } },
      ],
    });
    mocks.createLitige.mockResolvedValue({
      ...baseSummary,
      id: 17,
      declaration_client: 'Le colis est arrivé ouvert et incomplet.',
      declaration_livreur: null,
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [],
    });

    render(
      <LanguageProvider>
        <LitigesWorkspace mode="client" />
      </LanguageProvider>,
    );

    expect(await screen.findByText(/#LIT-16/)).toBeTruthy();
    expect(await screen.findByText(/Messagerie verrouillée avant l’ouverture de la médiation/i)).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Ouvrir un litige/i }));
    await screen.findByRole('option', { name: /#1042/ });
    fireEvent.change(screen.getByPlaceholderText(/Expliquez précisément ce qui s’est passé/i), {
      target: { value: 'Le colis est arrivé ouvert et incomplet.' },
    });
    fireEvent.click(screen.getByRole('button', { name: /Soumettre le litige/i }));

    await waitFor(() =>
      expect(mocks.createLitige).toHaveBeenCalledWith({
        commande_id: 1042,
        titre: undefined,
        declaration: 'Le colis est arrivé ouvert et incomplet.',
        preuves: [],
      }),
    );
  });

  it('allows a livreur to submit their mandatory statement', async () => {
    mocks.listLitiges.mockResolvedValue({
      data: { data: [baseSummary], current_page: 1, last_page: 1, total: 1 },
    });
    mocks.getLitige.mockResolvedValue({
      ...baseSummary,
      declaration_client: 'Il manque deux articles.',
      declaration_livreur: null,
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [],
    });
    mocks.addLivreurDeclaration.mockResolvedValue({
      ...baseSummary,
      declaration_client: 'Il manque deux articles.',
      declaration_livreur: 'Remis scellé en main propre devant le portail.',
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [],
    });

    render(
      <LanguageProvider>
        <LitigesWorkspace mode="livreur" />
      </LanguageProvider>,
    );

    const textarea = await screen.findByPlaceholderText(/Votre version des faits/i);
    fireEvent.change(textarea, { target: { value: 'Remis scellé en main propre devant le portail.' } });
    fireEvent.click(screen.getByRole('button', { name: /Envoyer ma déclaration/i }));

    await waitFor(() =>
      expect(mocks.addLivreurDeclaration).toHaveBeenCalledWith(16, 'Remis scellé en main propre devant le portail.'),
    );
    expect(await screen.findByText('Remis scellé en main propre devant le portail.')).toBeTruthy();
  });

  it('allows ManagerLitigesPage to start mediation after livreur statement and record final decision', async () => {
    mocks.listLitiges.mockResolvedValue({
      data: { data: [baseSummary], current_page: 1, last_page: 1, total: 1 },
    });
    mocks.getLitige.mockResolvedValue({
      ...baseSummary,
      declaration_client: 'Colis abîmé',
      declaration_livreur: 'Livré à temps',
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [],
    });
    mocks.startMediation.mockResolvedValue({
      ...baseSummary,
      statut: 'en_mediation',
      contact_started_at: '2026-11-16T10:00:00Z',
      declaration_client: 'Colis abîmé',
      declaration_livreur: 'Livré à temps',
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [],
    });
    mocks.decide.mockResolvedValue({
      ...baseSummary,
      statut: 'resolu',
      contact_started_at: '2026-11-16T10:00:00Z',
      resolved_at: '2026-11-16T11:00:00Z',
      declaration_client: 'Colis abîmé',
      declaration_livreur: 'Livré à temps',
      decision: 'Remboursement partiel accordé.',
      order_snapshot: null,
      items: [],
    });

    render(
      <LanguageProvider>
        <ManagerLitigesPage />
      </LanguageProvider>,
    );

    const contactBtn = await screen.findByRole('button', { name: /Contacter les parties/i });
    expect((contactBtn as HTMLButtonElement).disabled).toBe(false);
    fireEvent.click(contactBtn);

    await waitFor(() => expect(mocks.startMediation).toHaveBeenCalledWith(16));

    const decisionBox = await screen.findByPlaceholderText(/Motif et décision finale/i);
    fireEvent.change(decisionBox, { target: { value: 'Remboursement partiel accordé.' } });
    fireEvent.click(screen.getByRole('button', { name: /Valider la décision/i }));

    await waitFor(() =>
      expect(mocks.decide).toHaveBeenCalledWith(16, {
        statut: 'resolu',
        decision: 'Remboursement partiel accordé.',
      }),
    );
    expect(await screen.findByText('Remboursement partiel accordé.')).toBeTruthy();
  });

  it('renders multi pre-upload image thumbnails and navigates lightbox gallery', async () => {
    let seq = 0;
    const createObjectURL = vi.fn(() => `blob:mock-preview-${++seq}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true });

    mocks.listLitiges.mockResolvedValue({
      data: { data: [], current_page: 1, last_page: 1, total: 0 },
    });
    mocks.getOrders.mockResolvedValue({
      data: [{ id: 1042, statut: 'livre', montant_total: 5500, livreur: { id: 3, nom_complet: 'Boris Livreur' } }],
    });

    const { container } = render(
      <LanguageProvider>
        <LitigesWorkspace mode="client" />
      </LanguageProvider>,
    );

    fireEvent.click(await screen.findByRole('button', { name: /Ouvrir un litige/i }));
    await screen.findByRole('option', { name: /#1042/ });
    const fileInput = container.querySelector('input[type="file"][multiple]') as HTMLInputElement;
    expect(fileInput).toBeTruthy();

    const imgFile1 = new File(['png-bytes-1'], 'colis-ouvert.png', { type: 'image/png' });
    const imgFile2 = new File(['jpg-bytes-2'], 'colis-etiquette.jpg', { type: 'image/jpeg' });
    fireEvent.change(fileInput, { target: { files: [imgFile1, imgFile2] } });

    const previewImg1 = await screen.findByAltText('colis-ouvert.png');
    const previewImg2 = await screen.findByAltText('colis-etiquette.jpg');
    expect(previewImg1.getAttribute('src')).toBe('blob:mock-preview-1');
    expect(previewImg2.getAttribute('src')).toBe('blob:mock-preview-2');
    expect(screen.getByText(/Multi-aperçu \(2\)/i)).toBeTruthy();

    fireEvent.click(previewImg1.closest('button')!);
    expect(await screen.findByRole('dialog', { name: 'colis-ouvert.png' })).toBeTruthy();
    expect(screen.getByText('1 / 2')).toBeTruthy();

    // Navigate to second proof in multi-preview lightbox
    fireEvent.click(screen.getByRole('button', { name: /Preuve suivante/i }));
    expect(await screen.findByRole('dialog', { name: 'colis-etiquette.jpg' })).toBeTruthy();
    expect(screen.getByText('2 / 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Fermer l’aperçu/i }));
    expect(screen.queryByRole('dialog')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Supprimer colis-ouvert\.png/i }));
    expect(screen.queryByAltText('colis-ouvert.png')).toBeNull();
    expect(screen.getByAltText('colis-etiquette.jpg')).toBeTruthy();
  });

  it('renders multi-proof gallery and timeline authenticated previews with lightbox navigation', async () => {
    let seq = 0;
    const createObjectURL = vi.fn(() => `blob:mock-uploaded-${++seq}`);
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true });

    mocks.listLitiges.mockResolvedValue({
      data: { data: [baseSummary], current_page: 1, last_page: 1, total: 1 },
    });
    mocks.getLitige.mockResolvedValue({
      ...baseSummary,
      declaration_client: 'Photos du colis abîmé.',
      declaration_livreur: null,
      decision: null,
      resolved_at: null,
      order_snapshot: null,
      items: [
        {
          id: 88,
          type: 'preuve',
          auteur: { id: 2, nom: 'Client', prenom: 'Kossi' },
          auteur_role: 'client',
          contenu: 'Photo de la boîte écrasée',
          fichier: {
            nom: 'preuve-colis.jpg',
            mime: 'image/jpeg',
            taille: 20480,
            url: '/api/litige-items/88/download',
          },
          created_at: '2026-11-16T09:05:00Z',
        },
        {
          id: 89,
          type: 'preuve',
          auteur: { id: 2, nom: 'Client', prenom: 'Kossi' },
          auteur_role: 'client',
          contenu: 'Ticket de réception',
          fichier: {
            nom: 'preuve-ticket.png',
            mime: 'image/png',
            taille: 10240,
            url: '/api/litige-items/89/download',
          },
          created_at: '2026-11-16T09:06:00Z',
        },
      ],
    });
    mocks.downloadItem.mockResolvedValue(new Blob(['img-data'], { type: 'image/jpeg' }));

    render(
      <LanguageProvider>
        <LitigesWorkspace mode="client" />
      </LanguageProvider>,
    );

    const imgs1 = await screen.findAllByAltText('preuve-colis.jpg');
    const imgs2 = await screen.findAllByAltText('preuve-ticket.png');
    expect(imgs1.length).toBeGreaterThanOrEqual(1);
    expect(imgs2.length).toBeGreaterThanOrEqual(1);
    // Shared blob hook downloads each image proof once
    expect(mocks.downloadItem).toHaveBeenCalledTimes(2);
    expect(mocks.downloadItem).toHaveBeenCalledWith(88);
    expect(mocks.downloadItem).toHaveBeenCalledWith(89);

    fireEvent.click(imgs1[0].closest('button')!);
    expect(await screen.findByRole('dialog', { name: 'preuve-colis.jpg' })).toBeTruthy();
    expect(screen.getByText('1 / 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Preuve suivante/i }));
    expect(await screen.findByRole('dialog', { name: 'preuve-ticket.png' })).toBeTruthy();
    expect(screen.getByText('2 / 2')).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Fermer l’aperçu/i }));

    // Multi-file selection in the item composer
    const itemFileInput = screen.getByTestId('item-proof-file-input') as HTMLInputElement;
    const extra1 = new File(['webp-bytes'], 'ticket-caisse.webp', { type: 'image/webp' });
    const extra2 = new File(['png-bytes'], 'angle-colis.png', { type: 'image/png' });
    fireEvent.change(itemFileInput, { target: { files: [extra1, extra2] } });
    expect(await screen.findByAltText('ticket-caisse.webp')).toBeTruthy();
    expect(await screen.findByAltText('angle-colis.png')).toBeTruthy();
    expect(screen.getByText(/Multi-aperçu \(2\)/i)).toBeTruthy();
  });
});
