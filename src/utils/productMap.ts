// Convertit les produits bruts de l’API au modèle Product du frontend.
import type { ApiProduct } from '../services/api/catalog';
import type { CategoryId, Product } from '../types/models';
import { absImageUrl } from './imageUrl';

const SLUG_TO_CATEGORY: Record<string, CategoryId> = {
  legume: 'vegetable',
  legumes: 'vegetable',
  fruit: 'vegetable',
  fruits: 'vegetable',
  poisson: 'fish',
  poissons: 'fish',
  cereale: 'grain',
  cereales: 'grain',
  grain: 'grain',
  epice: 'spice',
  epices: 'spice',
  pack: 'pack',
};

// Transforme ou formate les données via mapApiProduct.
export function mapApiProduct(p: ApiProduct): Product {
  const slug = p.categorie?.slug ?? '';
  const available = p.disponible !== false && (p.stock == null || Number(p.stock) > 0);
  return {
    id: String(p.id),
    nom: p.nom,
    origine: p.categorie?.nom ?? '',
    quantite: '',
    prix: Number(p.prix),
    prixMinimum: Number(p.prix_minimum),
    categorie: SLUG_TO_CATEGORY[slug] ?? 'vegetable',
    stock: available ? 'available' : 'out',
    badges: [],
    image: absImageUrl(p.image_url ?? p.img_url) ?? undefined,
    description: p.description,
    ...(p.avis_count !== undefined ? { avisCount: Number(p.avis_count) || 0 } : {}),
    ...(p.note_moyenne !== undefined ? { noteMoyenne: p.note_moyenne != null ? Number(p.note_moyenne) : null } : {}),
  };
}
