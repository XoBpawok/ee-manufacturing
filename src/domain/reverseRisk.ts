// Reverse engineering succeeds with probability p per attempt. The calculator prices the
// expected number of attempts (runs / p); these give the pessimistic side: how many attempts
// suffice with a given confidence (negative binomial distribution).

/** Confidence for the pessimistic estimate shown next to the expected one. */
export const PESSIMISTIC_CONFIDENCE = 0.9;

/**
 * Fewest attempts n such that `runs` successes happen within n attempts with probability
 * ≥ `confidence` (each attempt succeeds with probability `passRate`).
 */
export function attemptsForConfidence(runs: number, passRate: number, confidence = PESSIMISTIC_CONFIDENCE): number {
  if (runs <= 0) return 0;
  if (passRate >= 1) return runs;
  if (passRate <= 0) return Infinity;
  // P(the r-th success is attempt k) = C(k−1, r−1) p^r (1−p)^(k−r); summed in logs (p^r underflows).
  const logQ = Math.log(1 - passRate);
  let logTerm = runs * Math.log(passRate); // k = r
  let cdf = Math.exp(logTerm);
  let k = runs;
  // Hard stop far past the mean, in case of float trouble.
  const limit = Math.ceil((runs / passRate) * 20) + 1000;
  while (cdf < confidence && k < limit) {
    k++;
    logTerm += Math.log((k - 1) / (k - runs)) + logQ;
    cdf += Math.exp(logTerm);
  }
  return k;
}

/**
 * Largest M such that at least M of `attempts` attempts succeed with probability ≥ `confidence`
 * (binomial distribution; `attempts` is floored) — the pessimistic yield of a fixed number of attempts.
 */
export function successesAtConfidence(attempts: number, passRate: number, confidence = PESSIMISTIC_CONFIDENCE): number {
  const n = Math.floor(attempts);
  if (n <= 0 || passRate <= 0) return 0;
  if (passRate >= 1) return n;
  // P(X = k) in logs, summed from k = n down: the tail P(X ≥ k) grows until it reaches `confidence`.
  const logP = Math.log(passRate);
  const logQ = Math.log(1 - passRate);
  let logC = 0; // log C(n, k), starting at k = n
  let tail = 0;
  for (let k = n; k >= 0; k--) {
    tail += Math.exp(logC + k * logP + (n - k) * logQ);
    if (tail >= confidence - 1e-12) return k;
    logC += Math.log(k) - Math.log(n - k + 1); // C(n, k−1) = C(n, k) · k / (n − k + 1)
  }
  return 0;
}
