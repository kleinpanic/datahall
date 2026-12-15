/**
 * Invariant tests for the IVF coarse-quantizer scan that drives the
 * `ivf-pq` vector exhibits (lancedb). The static SVG, the probed/scanned/
 * recall stats and the top-k list all render from this one trace, so these
 * tests pin the teaching model: deterministic cluster assignment, a
 * distance-ordered in-cluster scan, and — the regression this file exists
 * for — a payload filter that restricts BOTH the scan candidates and the
 * exact baseline, the same contract the HNSW path in this module already
 * honors (`hnswSearch`/`exactSearch` take the same filter).
 */
import { describe, expect, it } from 'vitest';
import { dist2, exactSearch, ivfSearch, recall, toyVectors } from '../../src/lib/vector-search';

// The exact configuration VectorIndexPlayground.astro uses for the lancedb
// `ivf-pq` exhibit: seed 4242, 24 points, query {0.5, 0.42}, k=4, and the
// four fixed coarse-quantizer centroids. showPayloadFilter=true means the
// component passes FILTER = (id) => id % 2 === 0.
const SEED = 4242;
const POINT_COUNT = 24;
const DEFAULT_K = 4;
const QUERY = { x: 0.5, y: 0.42 };
const CENTROIDS = [
  { x: 0.2, y: 0.2 },
  { x: 0.8, y: 0.2 },
  { x: 0.2, y: 0.8 },
  { x: 0.8, y: 0.8 },
];
const FILTER = (id: number) => id % 2 === 0;
const points = toyVectors(SEED, POINT_COUNT);

describe('ivfSearch (unfiltered)', () => {
  const r = ivfSearch(points, QUERY, DEFAULT_K, { centroids: CENTROIDS });

  it('is deterministic: identical inputs produce an identical result', () => {
    expect(ivfSearch(points, QUERY, DEFAULT_K, { centroids: CENTROIDS })).toEqual(r);
  });

  it('assigns every point to its nearest centroid and probes the centroid nearest the query', () => {
    for (let i = 0; i < points.length; i++) {
      let best = 0;
      let bd = Infinity;
      CENTROIDS.forEach((c, ci) => {
        const d = dist2(points[i], c);
        if (d < bd) {
          bd = d;
          best = ci;
        }
      });
      expect(r.assign[i]).toBe(best);
    }
    // Deterministic first-wins selection; centroid 0 is the probed one here.
    expect(r.probe).toBe(0);
  });

  it('scans the probed cluster by distance and compares against the unfiltered exact baseline', () => {
    expect(r.clusterIds).toEqual([2, 7, 8, 10, 13, 17]);
    expect(r.scanIds).toEqual([10, 17, 13, 2]);
    expect(r.exact.ids).toEqual(exactSearch(points, QUERY, DEFAULT_K).ids);
    expect(r.exact.ids).toEqual([10, 22, 17, 23]);
    expect(r.recall).toBe(recall(r.scanIds, r.exact.ids));
    expect(r.recall).toBe(0.5);
  });
});

describe('ivfSearch (payload filter)', () => {
  const r = ivfSearch(points, QUERY, DEFAULT_K, { centroids: CENTROIDS, filter: FILTER });

  it('restricts the scanned candidates to points matching the filter', () => {
    expect(r.scanIds.length).toBeGreaterThan(0);
    for (const id of r.scanIds) expect(FILTER(id)).toBe(true);
    // The probed cluster keeps all of its members; only candidacy is filtered.
    expect(r.clusterIds).toEqual([2, 7, 8, 10, 13, 17]);
    for (const id of r.scanIds) expect(r.clusterIds).toContain(id);
  });

  it('returns the filtered top-k of the probed cluster, nearest first', () => {
    expect(r.scanIds).toEqual([10, 2, 8]);
    const dists = r.scanIds.map((id) => dist2(points[id], QUERY));
    expect(dists).toEqual([...dists].sort((a, b) => a - b));
  });

  it('computes recall against the filtered exact baseline, not the unfiltered one', () => {
    expect(r.exact.ids).toEqual(exactSearch(points, QUERY, DEFAULT_K, FILTER).ids);
    expect(r.exact.ids).toEqual([10, 22, 16, 6]);
    expect(r.recall).toBe(recall(r.scanIds, r.exact.ids));
    expect(r.recall).toBe(0.25);
  });
});
