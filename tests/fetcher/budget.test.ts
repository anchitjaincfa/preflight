/**
 * tests/fetcher/budget.test.ts
 */
import { describe, expect, it } from "vitest";
import { BudgetLedgerImpl, createStepLedger } from "../../src/lib/fetcher/budget";

describe("request tokens", () => {
  it("hands out exactly the limit and then refuses", () => {
    const ledger = new BudgetLedgerImpl({ requests: 3, decodedBytes: 1000 });
    expect(ledger.reserveRequest()).toBe(true);
    expect(ledger.reserveRequest()).toBe(true);
    expect(ledger.reserveRequest()).toBe(true);
    expect(ledger.reserveRequest()).toBe(false);
    expect(ledger.requestsUsed).toBe(3);
    expect(ledger.requestsRemaining).toBe(0);
  });

  it("does not consume anything on a denied reserve", () => {
    const ledger = new BudgetLedgerImpl({ requests: 1, decodedBytes: 10 });
    ledger.reserveRequest();
    ledger.reserveRequest();
    ledger.reserveRequest();
    expect(ledger.requestsUsed).toBe(1);
  });

  it("refuses everything at a zero limit", () => {
    const ledger = new BudgetLedgerImpl({ requests: 0, decodedBytes: 0 });
    expect(ledger.reserveRequest()).toBe(false);
  });

  it("gives a token back only for a dial that never happened", () => {
    const ledger = new BudgetLedgerImpl({ requests: 1, decodedBytes: 10 });
    expect(ledger.reserveRequest()).toBe(true);
    ledger.releaseRequest();
    expect(ledger.requestsUsed).toBe(0);
    expect(ledger.reserveRequest()).toBe(true);
  });

  it("never returns more than was taken", () => {
    const ledger = new BudgetLedgerImpl({ requests: 2, decodedBytes: 10 });
    ledger.releaseRequest();
    ledger.releaseRequest();
    expect(ledger.requestsUsed).toBe(0);
  });
});

describe("byte reservations", () => {
  it("tracks and caps decoded bytes", () => {
    const ledger = new BudgetLedgerImpl({ requests: 10, decodedBytes: 1000 });
    expect(ledger.reserveBytes(600)).toBe(true);
    expect(ledger.reserveBytes(400)).toBe(true);
    expect(ledger.reserveBytes(1)).toBe(false);
    expect(ledger.decodedBytesUsed).toBe(1000);
  });

  it("returns the unused part of an optimistic reservation", () => {
    const ledger = new BudgetLedgerImpl({ requests: 10, decodedBytes: 1000 });
    ledger.reserveBytes(1000);
    ledger.releaseBytes(900);
    expect(ledger.decodedBytesUsed).toBe(100);
    expect(ledger.reserveBytes(900)).toBe(true);
  });

  it("clamps an allowance to what is left", () => {
    const ledger = new BudgetLedgerImpl({ requests: 10, decodedBytes: 1000 });
    ledger.reserveBytes(800);
    expect(ledger.allowanceFor(500)).toBe(200);
    expect(ledger.allowanceFor(100)).toBe(100);
  });
});

describe("a step ledger under a scan ledger", () => {
  it("satisfies both ceilings", () => {
    const scan = new BudgetLedgerImpl({ requests: 4, decodedBytes: 4000 });
    const step = createStepLedger({ requests: 6, decodedBytes: 8000 }, scan);
    expect(step.reserveRequest()).toBe(true);
    expect(step.reserveRequest()).toBe(true);
    expect(step.reserveRequest()).toBe(true);
    expect(step.reserveRequest()).toBe(true);
    // The step still has headroom; the scan does not.
    expect(step.reserveRequest()).toBe(false);
    expect(scan.requestsUsed).toBe(4);
  });

  it("rolls the child back when the parent refuses", () => {
    const scan = new BudgetLedgerImpl({ requests: 1, decodedBytes: 100 });
    const step = createStepLedger({ requests: 5, decodedBytes: 5000 }, scan);
    expect(step.reserveRequest()).toBe(true);
    expect(step.reserveRequest()).toBe(false);
    // The failed attempt must not have silently charged the step.
    expect(step.requestsUsed).toBe(1);
    expect(scan.requestsUsed).toBe(1);
  });

  it("propagates a release up to the scan ledger", () => {
    const scan = new BudgetLedgerImpl({ requests: 2, decodedBytes: 1000 });
    const step = createStepLedger({ requests: 2, decodedBytes: 1000 }, scan);
    step.reserveBytes(500);
    step.releaseBytes(500);
    expect(step.decodedBytesUsed).toBe(0);
    expect(scan.decodedBytesUsed).toBe(0);
  });

  it("stops the step at its own smaller ceiling", () => {
    const scan = new BudgetLedgerImpl({ requests: 40, decodedBytes: 8 * 1024 * 1024 });
    const step = createStepLedger({ requests: 2, decodedBytes: 256 * 1024 }, scan);
    expect(step.reserveRequest()).toBe(true);
    expect(step.reserveRequest()).toBe(true);
    expect(step.reserveRequest()).toBe(false);
    expect(scan.requestsUsed).toBe(2);
  });
});
