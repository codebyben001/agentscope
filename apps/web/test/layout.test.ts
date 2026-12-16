import { describe, expect, it } from "vitest";
import { barBox, formatCost, spanDepths } from "../src/layout";

describe("waterfall layout", () => {
  it("places a span inside the trace window", () => {
    const box = barBox(150, 350, 100, 400);
    expect(box.left).toBe("12.5%");
    expect(box.width).toBe("50%");
  });

  it("stops parent cycles from recursing", () => {
    const depths = spanDepths([
      { id: "a", parentSpanId: "b" },
      { id: "b", parentSpanId: "a" },
    ]);
    expect(depths.get("a")).toBeLessThanOrEqual(12);
    expect(depths.get("b")).toBeLessThanOrEqual(12);
  });

  it("labels partial cost estimates", () => {
    expect(formatCost(192, true)).toBe("$0.000192");
    expect(formatCost(-75, true)).toBe("-$0.000075");
    expect(formatCost(192, false)).toBe("$0.000192 partial");
    expect(formatCost(null, false)).toBe("unpriced");
  });
});
