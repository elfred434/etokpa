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

  it('renders pre-upload image thumbnails and opens lightbox zoom when clicked', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-preview-1');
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

    const imgFile = new File(['png-bytes'], 'colis-ouvert.png', { type: 'image/png' });
    fireEvent.change(fileInput, { target: { files: [imgFile] } });

    const previewImg = await screen.findByAltText('colis-ouvert.png');
    expect(previewImg.getAttribute('src')).toBe('blob:mock-preview-1');
    expect(createObjectURL).toHaveBeenCalledWith(imgFile);

    fireEvent.click(previewImg.closest('button')!);
    expect(await screen.findByRole('dialog', { name: 'colis-ouvert.png' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Fermer l’aperçu/i }));
    expect(screen.queryByRole('dialog', { name: 'colis-ouvert.png' })).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /Supprimer colis-ouvert\.png/i }));
    expect(screen.queryByAltText('colis-ouvert.png')).toBeNull();
  });

  it('renders inline authenticated image previews for uploaded timeline proofs and supports zoom', async () => {
    const createObjectURL = vi.fn(() => 'blob:mock-uploaded-88');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', { value: createObjectURL, configurable: true, writable: true });
    Object.defineProperty(URL, 'revokeObjectURL', { value: revokeObjectURL, configurable: true, writable: true });

    mocks.listLitiges.mockResolvedValue({
      data: { data: [baseSummary], current_page: 1, last_page: 1, total: 1 },
    });
    mocks.getLitige.mockResolvedValue({
      ...baseSummary,
      declaration_client: 'Photo du colis abîmé.',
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
      ],
    });
    mocks.downloadItem.mockResolvedValue(new Blob(['jpeg-data'], { type: 'image/jpeg' }));

    const { container } = render(
      <LanguageProvider>
        <LitigesWorkspace mode="client" />
      </LanguageProvider>,
    );

    const timelineImg = await screen.findByAltText('preuve-colis.jpg');
    expect(mocks.downloadItem).toHaveBeenCalledWith(88);
    expect(timelineImg.getAttribute('src')).toBe('blob:mock-uploaded-88');

    fireEvent.click(timelineImg.closest('button')!);
    expect(await screen.findByRole('dialog', { name: 'preuve-colis.jpg' })).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: /Fermer l’aperçu/i }));

    // Also test pre-upload preview in the item composer
    const itemFileInput = container.querySelector('input[type="file"]:not([multiple])') as HTMLInputElement;
    expect(itemFileInput).toBeTruthy();
    const extraProof = new File(['webp-bytes'], 'ticket-caisse.webp', { type: 'image/webp' });
    fireEvent.change(itemFileInput, { target: { files: [extraProof] } });
    expect(await screen.findByAltText('ticket-caisse.webp')).toBeTruthy();
  });
});
