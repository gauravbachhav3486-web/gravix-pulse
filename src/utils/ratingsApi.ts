import type { RatingRoleTag, RatingsSummary } from '../types/copilot';

export const DEFAULT_RATINGS_SUMMARY: RatingsSummary = {
  averageRating: 4.7,
  totalCount: 3,
  reviews: [
    {
      id: 'seed-sde-1',
      stars: 5,
      roleTag: 'SDE',
      comment: 'Ctrl+V paste + Teleprompter mode saved me during a live DSA coding round.',
      createdAt: '2026-12-10T10:15:00.000Z',
    },
    {
      id: 'seed-da-2',
      stars: 5,
      roleTag: 'Data Analyst',
      comment: 'Nail-sharp SQL window functions and Excel XLOOKUP formulas in real time.',
      createdAt: '2026-12-12T14:30:00.000Z',
    },
    {
      id: 'seed-fs-3',
      stars: 4,
      roleTag: 'Full-Stack',
      comment: 'Desktop system audio loopback and Hinglish support work smoothly on Google Meet.',
      createdAt: '2026-12-14T09:45:00.000Z',
    },
  ],
};

export async function fetchRatings(): Promise<RatingsSummary> {
  const res = await fetch('/api/ratings', { method: 'GET' });
  const data = (await res.json().catch(() => ({}))) as Partial<RatingsSummary> & {
    ok?: boolean;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Could not load community ratings.');
  }
  return {
    averageRating: typeof data.averageRating === 'number' ? data.averageRating : 4.7,
    totalCount: typeof data.totalCount === 'number' ? data.totalCount : 3,
    reviews: Array.isArray(data.reviews) ? data.reviews : DEFAULT_RATINGS_SUMMARY.reviews,
  };
}

export async function submitRating(payload: {
  stars: number;
  roleTag: RatingRoleTag;
  comment: string;
}): Promise<RatingsSummary> {
  const res = await fetch('/api/ratings', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = (await res.json().catch(() => ({}))) as Partial<RatingsSummary> & {
    ok?: boolean;
    error?: string;
  };
  if (!res.ok) {
    throw new Error(data.error || 'Could not submit rating.');
  }
  return {
    averageRating: typeof data.averageRating === 'number' ? data.averageRating : payload.stars,
    totalCount: typeof data.totalCount === 'number' ? data.totalCount : 1,
    reviews: Array.isArray(data.reviews) ? data.reviews : [],
  };
}
