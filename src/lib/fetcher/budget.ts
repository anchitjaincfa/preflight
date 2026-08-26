/**
 * src/lib/fetcher/budget.ts
 *
 * The budget ledger. Implements the foundation `BudgetLedger` shape.
 *
 * The rule that matters: a request token is reserved BEFORE we dial, and a
 * denied reserve must not dial. A ledger that only counts after the fact is
 * decoration - it cannot stop a redirect chain from burning the whole scan
 * budget, and it cannot stop a hostile target from making us do work.
 *
 * JavaScript's single-threaded event loop is what makes `reserve*` atomic:
 * every one of these methods is synchronous from check to commit, with no
 * `await` in between, so two concurrent fetches can never both see the last
 * remaining token.
 */

/** Structurally identical to `BudgetLedger` in `src/contracts/fetcher.ts`. */
export interface BudgetLedgerLike {
  reserveRequest(): boolean;
  reserveBytes(bytes: number): boolean;
  readonly requestsUsed: number;
  readonly decodedBytesUsed: number;
  readonly requestsLimit: number;
  readonly decodedBytesLimit: number;
}

export interface BudgetLimits {
  readonly requests: number;
  readonly decodedBytes: number;
}

export class BudgetLedgerImpl implements BudgetLedgerLike {
  readonly requestsLimit: number;
  readonly decodedBytesLimit: number;

  #requestsUsed = 0;
  #decodedBytesUsed = 0;
  readonly #parent: BudgetLedgerLike | null;

  /**
   * @param limits  this ledger's own ceilings.
   * @param parent  an optional scan-wide ledger. A step ledger must satisfy
   *                BOTH itself and its parent, and a partial reservation is
   *                rolled back so the step never silently consumes scan budget
   *                it was not granted.
   */
  constructor(limits: BudgetLimits, parent: BudgetLedgerLike | null = null) {
    this.requestsLimit = Math.max(0, Math.floor(limits.requests));
    this.decodedBytesLimit = Math.max(0, Math.floor(limits.decodedBytes));
    this.#parent = parent;
  }

  get requestsUsed(): number {
    return this.#requestsUsed;
  }

  get decodedBytesUsed(): number {
    return this.#decodedBytesUsed;
  }

  get requestsRemaining(): number {
    return Math.max(0, this.requestsLimit - this.#requestsUsed);
  }

  get decodedBytesRemaining(): number {
    return Math.max(0, this.decodedBytesLimit - this.#decodedBytesUsed);
  }

  reserveRequest(): boolean {
    if (this.#requestsUsed + 1 > this.requestsLimit) return false;
    if (this.#parent !== null && !this.#parent.reserveRequest()) return false;
    this.#requestsUsed += 1;
    return true;
  }

  reserveBytes(bytes: number): boolean {
    const amount = Math.max(0, Math.floor(bytes));
    if (amount === 0) return true;
    if (this.#decodedBytesUsed + amount > this.decodedBytesLimit) return false;
    if (this.#parent !== null && !this.#parent.reserveBytes(amount)) return false;
    this.#decodedBytesUsed += amount;
    return true;
  }

  /**
   * Give back bytes reserved optimistically but never decoded. Called with the
   * difference between the cap we reserved before reading a body and what the
   * body actually contained. Never returns more than was taken.
   */
  releaseBytes(bytes: number): void {
    const amount = Math.max(0, Math.floor(bytes));
    if (amount === 0) return;
    const returned = Math.min(amount, this.#decodedBytesUsed);
    this.#decodedBytesUsed -= returned;
    if (this.#parent !== null && this.#parent instanceof BudgetLedgerImpl) {
      this.#parent.releaseBytes(returned);
    }
  }

  /**
   * Give back a request token for a dial that never happened - the only
   * legitimate caller is the path where a reservation succeeded and a
   * *subsequent* gate (robots, DNS, classification) refused before any packet
   * left the box. A dial that reached the network is never refunded, even if
   * it failed.
   */
  releaseRequest(): void {
    if (this.#requestsUsed === 0) return;
    this.#requestsUsed -= 1;
    if (this.#parent !== null && this.#parent instanceof BudgetLedgerImpl) {
      this.#parent.releaseRequest();
    }
  }

  /** Largest body this ledger will still allow, clamped by a per-request cap. */
  allowanceFor(requestCap: number): number {
    return Math.max(0, Math.min(requestCap, this.decodedBytesRemaining));
  }
}

/** Convenience for `STEP_GRAPH[n].budget` under a scan-wide ceiling. */
export function createStepLedger(
  limits: BudgetLimits,
  scanLedger: BudgetLedgerLike | null,
): BudgetLedgerImpl {
  return new BudgetLedgerImpl(limits, scanLedger);
}
