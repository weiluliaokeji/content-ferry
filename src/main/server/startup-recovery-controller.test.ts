import { afterEach, describe, expect, it, vi } from "vitest";
import { createStartupRecoveryController } from "./startup-recovery-controller";

describe("startup recovery controller", () => {
  afterEach(() => vi.useRealTimers());

  it("holds deferred recovery until resumed and starts it only once", () => {
    vi.useFakeTimers();
    const startRecovery = vi.fn();
    const resume = createStartupRecoveryController(startRecovery, true);

    vi.runAllTimers();
    expect(startRecovery).not.toHaveBeenCalled();

    resume();
    resume();
    expect(startRecovery).toHaveBeenCalledOnce();
  });

  it("automatically starts recovery for hosts without a deferred prerequisite", () => {
    vi.useFakeTimers();
    const startRecovery = vi.fn();
    const resume = createStartupRecoveryController(startRecovery, false);

    expect(startRecovery).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(startRecovery).toHaveBeenCalledOnce();
    resume();
    expect(startRecovery).toHaveBeenCalledOnce();
  });
});
