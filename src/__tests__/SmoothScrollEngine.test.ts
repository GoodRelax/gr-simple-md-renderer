import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import SmoothScrollEngine, { frameStepMs, nextVelocity, isMotionContinued } from "../js/classes/SmoothScrollEngine.ts";

describe("AT-SSE SmoothScrollEngine (FS-05)", () => {
  const mockConfig = {
    maxSpeed: 0.5,
    acceleration: 0.001,
    friction: 0.5,
    reducedMotionStepPx: 40,
  };

  let rafCallback: FrameRequestCallback;
  let rafIdCounter: number;

  beforeEach(() => {
    rafIdCounter = 0;
    rafCallback = null as unknown as FrameRequestCallback;

    // Why: requestAnimationFrame is mocked to capture the callback.
    vi.stubGlobal("requestAnimationFrame", vi.fn((cb) => {
      rafCallback = cb;
      return ++rafIdCounter;
    }));

    vi.stubGlobal("cancelAnimationFrame", vi.fn());

    // Why: window.scrollBy is mocked for the use of _loop.
    vi.stubGlobal("scrollBy", vi.fn());
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  describe("AT-SSE-01 constructor", () => {
    it("should keep the config reference", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(engine._cfg).toBe(mockConfig);
    });

    it("should start with a velocity of 0", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(engine._velocity).toBe(0);
    });

    it("should start with a direction of 0", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(engine._direction).toBe(0);
    });

    it("should start with _keyHeld false", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(engine._keyHeld).toBe(false);
    });

    it("should start with a _rafId of null", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(engine._rafId).toBeNull();
    });

    it("should start with a _lastTs of null", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(engine._lastTs).toBeNull();
    });
  });

  describe("AT-SSE-02 startScroll(direction)", () => {
    it("should set the direction to +1 for scrolling down", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(+1);
      expect(engine._direction).toBe(1);
    });

    it("should set the direction to -1 for scrolling up", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(-1);
      expect(engine._direction).toBe(-1);
    });

    it("should set _keyHeld to true", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      expect(engine._keyHeld).toBe(true);
    });

    it("should call requestAnimationFrame to start the loop", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      expect(requestAnimationFrame).toHaveBeenCalledOnce();
      expect(engine._rafId).toBe(1);
    });

    it("should not call requestAnimationFrame again when already running", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      engine.startScroll(-1);
      // Why: There is only one RAF call; the direction is updated but no second RAF is requested.
      expect(requestAnimationFrame).toHaveBeenCalledOnce();
      expect(engine._direction).toBe(-1);
    });

    it("should reset _lastTs to null when starting fresh", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine._lastTs = 999;
      engine._rafId = null; // Why: This ensures that no loop is active.
      engine.startScroll(1);
      expect(engine._lastTs).toBeNull();
    });
  });

  describe("AT-SSE-03 stopScroll()", () => {
    it("should set _keyHeld to false", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      expect(engine._keyHeld).toBe(true);
      engine.stopScroll();
      expect(engine._keyHeld).toBe(false);
    });
  });

  describe("AT-SSE-04 destroy()", () => {
    it("should call cancelAnimationFrame when a RAF is active", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      const savedId = engine._rafId;
      engine.destroy();
      expect(cancelAnimationFrame).toHaveBeenCalledWith(savedId);
    });

    it("should set _rafId to null", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      engine.destroy();
      expect(engine._rafId).toBeNull();
    });

    it("should reset _velocity to 0", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine._velocity = 5;
      engine.destroy();
      expect(engine._velocity).toBe(0);
    });

    it("should reset _lastTs to null", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine._lastTs = 100;
      engine.destroy();
      expect(engine._lastTs).toBeNull();
    });

    it("should not call cancelAnimationFrame when no RAF is active", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.destroy();
      expect(cancelAnimationFrame).not.toHaveBeenCalled();
    });
  });

  describe("AT-SSE-05 scrolling class (INV-18b)", () => {
    it("should add the .scrolling class to scrollTarget on startScroll", () => {
      const target = document.createElement("div");
      const engine = new SmoothScrollEngine(mockConfig, target);
      engine.startScroll(1);
      expect(target.classList.contains("scrolling")).toBe(true);
    });

    it("should remove the .scrolling class on destroy", () => {
      const target = document.createElement("div");
      const engine = new SmoothScrollEngine(mockConfig, target);
      engine.startScroll(1);
      engine.destroy();
      expect(target.classList.contains("scrolling")).toBe(false);
    });

    it("should remove the .scrolling class when the velocity drops to zero", () => {
      const target = document.createElement("div");
      target.scrollBy = vi.fn();
      const engine = new SmoothScrollEngine(mockConfig, target);
      engine.startScroll(1);

      rafCallback(0);
      // Why: The second frame gives a tiny velocity.
      rafCallback(1);
      engine.stopScroll();

      // Why: These frames bleed the velocity to zero.
      let ts = 1;
      for (let i = 0; i < 100; i++) {
        ts += 16;
        if (!rafCallback) break;
        rafCallback(ts);
      }

      expect(target.classList.contains("scrolling")).toBe(false);
    });

    it("should not throw when scrollTarget is null", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      expect(() => engine.startScroll(1)).not.toThrow();
      expect(() => engine.destroy()).not.toThrow();
    });
  });

  describe("AT-SSE-06 _loop(ts)", () => {
    it("should store ts and schedule the next frame on the first call", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      vi.mocked(requestAnimationFrame).mockClear();

      rafCallback(100);

      expect(engine._lastTs).toBe(100);
      expect(requestAnimationFrame).toHaveBeenCalledOnce();
    });

    it("should increase the velocity and scroll on the second call with keyHeld", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);

      // Why: The first frame only records the timestamp.
      rafCallback(100);
      vi.mocked(requestAnimationFrame).mockClear();

      // Why: The second frame has dt = 16 ms and accelerates.
      rafCallback(116);

      expect(engine._velocity).toBeGreaterThan(0);
      expect(scrollBy).toHaveBeenCalled();
    });

    it.each([1, 4, 5])("should go on to scroll for a held key whose first frame gap is %i ms (a fast display, Firefox)", (gap) => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);
      rafCallback(100);
      rafCallback(100 + gap);
      expect(engine._rafId).not.toBeNull();
      rafCallback(116);
      expect(scrollBy).toHaveBeenCalled();
      expect(engine._velocity).toBeGreaterThan(0.005);
    });

    it("should apply friction when the key is released", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);

      rafCallback(0);
      // Why: The second frame builds up velocity.
      rafCallback(16);
      const velAfterAccel = engine._velocity;

      engine.stopScroll();
      // Why: The third frame applies friction.
      rafCallback(32);

      expect(engine._velocity).toBeLessThan(velAfterAccel);
    });

    it("should stop the loop when the velocity drops below the threshold", () => {
      const engine = new SmoothScrollEngine(mockConfig);
      engine.startScroll(1);

      rafCallback(0);
      // Why: The second frame gives a tiny velocity.
      rafCallback(1); // Why: dt = 1 ms gives a very small acceleration.
      engine.stopScroll();

      vi.mocked(requestAnimationFrame).mockClear();

      // Why: Many frames with friction bleed the velocity.
      let ts = 1;
      for (let i = 0; i < 100 && engine._rafId !== null; i++) {
        ts += 16;
        rafCallback(ts);
      }

      // Why: At the end _rafId is null, as the loop has stopped.
      expect(engine._rafId).toBeNull();
      expect(engine._velocity).toBe(0);
    });
  });

  // Spec: INV-119.
  describe("AT-SSE-07 the reader asks for less motion (INV-119)", () => {
    const target = () => {
      const el = document.createElement("div");
      el.scrollBy = vi.fn();
      return el;
    };
    const steps = (el: HTMLElement) => vi.mocked(el.scrollBy as (x: number, y: number) => void).mock.calls;

    it("should move one step at once, with no frame after it, on each keydown, a held key's repeats too", () => {
      const el = target();
      const engine = new SmoothScrollEngine(mockConfig, el, () => true);
      engine.startScroll(+1);
      expect(steps(el)).toEqual([[0, 40]]);
      engine.startScroll(+1);
      engine.startScroll(-1);
      expect(steps(el)).toEqual([[0, 40], [0, 40], [0, -40]]);
      engine.stopScroll();
      expect(steps(el)).toHaveLength(3);
      expect(requestAnimationFrame).not.toHaveBeenCalled();
    });

    it("should not light the code line under the mouse while the key is held, and light it again after (INV-18b)", () => {
      const el = target();
      const engine = new SmoothScrollEngine(mockConfig, el, () => true);
      engine.startScroll(+1);
      expect(el.classList.contains("scrolling")).toBe(true);
      engine.stopScroll();
      expect(el.classList.contains("scrolling")).toBe(false);
    });

    it("should end the motion at the next frame and take the next key as a step when turned on while the view is moving", () => {
      const el = target();
      let isReduced = false;
      const engine = new SmoothScrollEngine(mockConfig, el, () => isReduced);
      engine.startScroll(+1);
      rafCallback(0);
      rafCallback(16);
      expect(steps(el)).toHaveLength(1);
      vi.mocked(requestAnimationFrame).mockClear();
      isReduced = true;
      rafCallback(32);
      expect(steps(el)).toHaveLength(1);
      expect(requestAnimationFrame).not.toHaveBeenCalled();
      expect(el.classList.contains("scrolling")).toBe(false);
      engine.startScroll(+1);
      expect(steps(el)[1]).toEqual([0, 40]);
    });

    it("should make the next key smooth again when turned off while the page is open", () => {
      const el = target();
      let isReduced = true;
      const engine = new SmoothScrollEngine(mockConfig, el, () => isReduced);
      engine.startScroll(+1);
      isReduced = false;
      engine.startScroll(+1);
      expect(steps(el)).toHaveLength(1);
      expect(requestAnimationFrame).toHaveBeenCalledOnce();
    });
  });
});

describe("AT-SSE-08 the motion rules are pure functions (FS-05, R7 functional core)", () => {
  const config = { acceleration: 0.001, maxSpeed: 0.5, friction: 0.5, reducedMotionStepPx: 40 };

  it("should cap a frame step at 50 ms", () => {
    expect(frameStepMs(116, 100)).toBe(16);
    expect(frameStepMs(1000, 100)).toBe(50);
  });

  it("should speed up to the limit while the key is held, and slow by friction after it", () => {
    expect(nextVelocity(0.1, 16, true, config)).toBeCloseTo(0.116);
    expect(nextVelocity(0.49, 50, true, config)).toBe(0.5);
    expect(nextVelocity(0.4, 16.67, false, config)).toBeCloseTo(0.2);
    expect(nextVelocity(0.4, 33.34, false, { ...config, friction: 0.1 })).toBeCloseTo(0.004, 5);
  });

  it("should go on while the key is held or the speed is over the stop speed", () => {
    expect(isMotionContinued(0, true)).toBe(true);
    expect(isMotionContinued(0.006, false)).toBe(true);
    expect(isMotionContinued(0.005, false)).toBe(false);
  });
});
